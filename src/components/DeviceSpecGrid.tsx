"use client";

import { useEffect, useRef, type ReactNode } from "react";

type SpecGridPosition = { column: number; row: number; span: number };

export function getSpecGridPositions(rows: number[], columnCount: number, previous?: SpecGridPosition[]) {
  const heights = Array<number>(columnCount).fill(0);
  const measured = rows.map((span, index) => ({ span, index }));
  // 保持价格与性能靠前，其余分类优先填入较短的一列。
  const ordered = previous
    ? [...measured].sort((a, b) => previous[a.index].row - previous[b.index].row)
    : columnCount > 1
    ? [...measured.slice(0, 2), ...measured.slice(2).sort((a, b) => b.span - a.span)]
    : measured;
  const positions = Array<SpecGridPosition>(rows.length);
  for (const { span, index } of ordered) {
    const column = previous ? previous[index].column - 1 : heights.indexOf(Math.min(...heights));
    positions[index] = { column: column + 1, row: heights[column] + 1, span };
    heights[column] += span;
  }
  return positions;
}

export default function DeviceSpecGrid({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  // 客户端路由通过 pushState 切换页面，浏览器有时不会更新 :target。
  useEffect(() => {
    const panel = ref.current;
    if (!panel) return;
    let selected: HTMLElement | null = null;
    let frame = 0;
    function align() {
      if (!selected) return;
      const rect = selected.getBoundingClientRect();
      if (rect.top < 50 || rect.top > innerHeight * 0.5 || rect.bottom > innerHeight) {
        selected.scrollIntoView({ block: "start", behavior: "instant" });
      }
    }
    function mark() {
      selected?.removeAttribute("data-search-result");
      const id = window.location.hash.slice(1);
      selected = /^(?:spec|price)-/.test(id) ? document.getElementById(id) : null;
      cancelAnimationFrame(frame);
      if (selected && panel?.contains(selected)) {
        selected.dataset.searchResult = "";
        // 等待双栏测量和浏览器的初次锚点定位完成，避免目标行落在视口下沿。
        frame = requestAnimationFrame(() => { frame = requestAnimationFrame(align); });
      }
    }
    mark();
    window.addEventListener("hashchange", mark);
    window.addEventListener("popstate", mark);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", mark);
      window.removeEventListener("popstate", mark);
      selected?.removeAttribute("data-search-result");
    };
  }, [children]);

  useEffect(() => {
    const panel = ref.current;
    if (!panel || typeof ResizeObserver === "undefined") return;
    const cards = Array.from(panel.children) as HTMLElement[];
    const wide = window.matchMedia("(min-width: 1024px)");
    let positions: SpecGridPosition[] | undefined;
    const layout = () => {
      if (!wide.matches) return;
      const next = getSpecGridPositions(cards.map(card => Math.ceil(card.getBoundingClientRect().height) + 16), 2, positions);
      cards.forEach((card, index) => {
        const { column, row, span } = next[index];
        if (positions?.[index]?.column !== column) card.style.gridColumn = String(column);
        if (positions?.[index]?.row !== row || positions[index].span !== span) card.style.gridRow = row + " / span " + span;
      });
      positions = next;
      panel.classList.add("is-balanced");
    };
    const observer = new ResizeObserver(layout);
    const update = () => {
      observer.disconnect();
      if (wide.matches) {
        cards.forEach(card => observer.observe(card));
        return;
      }
      if (positions) {
        panel.classList.remove("is-balanced");
        cards.forEach(card => { card.style.gridColumn = ""; card.style.gridRow = ""; });
        positions = undefined;
      }
    };
    update();
    wide.addEventListener("change", update);
    return () => { observer.disconnect(); wide.removeEventListener("change", update); };
  }, [children]);

  return <div className="device-spec-panel" ref={ref}>{children}</div>;
}
