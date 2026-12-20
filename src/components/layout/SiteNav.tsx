"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";
import { startTransition, useEffect, useState } from "react";
import { getRememberedPage, rememberCurrentPage } from "@/lib/page-navigation";
import Icon, { Brand } from "@/components/studio/Icon";
import Dialog from "@/components/studio/Dialog";

const links = [
  { href: "/devices", label: "设备库" },
  { href: "/compare", label: "产品对比" },
  { href: "/trends", label: "趋势观察" },
  { href: "/advisor", label: "AI 顾问" },
];

export default function SiteNav() {
  const pathname = usePathname();
  const router = useRouter();
  const [panel, setPanel] = useState<"menu" | "search" | null>(null);
  const close = () => setPanel(null);
  useEffect(() => {
    // 折叠菜单里的链接要等展开才会预取。空闲时准备下一页的默认入口。
    const nextPage = pathname === "/" ? "/devices" : pathname === "/trends" ? "/advisor" : null;
    if (!nextPage || !window.matchMedia("(max-width: 820px)").matches) return;
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (connection?.saveData || (connection?.effectiveType && connection.effectiveType !== "4g")) return;
    const prepare = () => {
      if (document.visibilityState === "visible" && getRememberedPage(nextPage) === nextPage) {
        router.prefetch(nextPage, { kind: PrefetchKind.FULL });
      }
    };
    let cancel: (() => void) | undefined;
    function schedule() {
      if (typeof window.requestIdleCallback === "function") {
        const id = window.requestIdleCallback(prepare);
        cancel = () => window.cancelIdleCallback(id);
      } else {
        const id = window.setTimeout(prepare, 350);
        cancel = () => window.clearTimeout(id);
      }
    }
    if (document.readyState === "complete") schedule();
    else window.addEventListener("load", schedule, { once: true });
    return () => { window.removeEventListener("load", schedule); cancel?.(); };
  }, [pathname, router]);

  useEffect(() => {
    rememberCurrentPage();
    function shortcut(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== "k" || !(event.ctrlKey || event.metaKey) || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      const search = document.querySelector<HTMLInputElement>("#home-search, #catalog-search");
      if (search) { search.focus(); search.select(); }
      else setPanel("search");
    }
    document.addEventListener("keydown", shortcut);
    function leaving(event: MouseEvent) {
      if (event.target instanceof Element && event.target.closest("a[href]")) rememberCurrentPage();
    }
    document.addEventListener("click", leaving, true);
    window.addEventListener("pagehide", rememberCurrentPage);
    return () => {
      document.removeEventListener("keydown", shortcut);
      document.removeEventListener("click", leaving, true);
      window.removeEventListener("pagehide", rememberCurrentPage);
    };
  }, [pathname]);
  const warm = (href: string) => {
    const target = getRememberedPage(href);
    if (target !== href && window.location.pathname + window.location.search !== target) router.prefetch(target);
  };
  function control(data: FormData) {
    const action = data.get("control");
    if (action === "menu" || action === "search") setPanel(action);
    if (action === "theme") {
      const html = document.documentElement;
      html.dataset.theme = html.dataset.theme === "dark" ? "light" : "dark";
      try { localStorage.setItem("observation-theme", html.dataset.theme); } catch { /* 当前页面仍可切换。 */ }
    }
  }
  const items = links.map(link => {
    const active = pathname === link.href || pathname.startsWith(link.href + "/");
    return <Link prefetch={!active} key={link.href} href={link.href} className={active ? "current" : ""}
      onMouseEnter={() => warm(link.href)} onFocus={() => warm(link.href)} onTouchStart={() => warm(link.href)}
      aria-current={active ? "page" : undefined} onNavigate={event => {
        startTransition(close);
        rememberCurrentPage();
        const href = getRememberedPage(link.href);
        if (window.location.pathname + window.location.search === href) {
          event.preventDefault();
          window.scrollTo({ top: 0 });
        } else if (href === "/advisor" && window.scrollY === 0) {
          // 顶部打开顾问时无需测量新页面的位置。深处跳转仍使用默认滚动和焦点处理。
          event.preventDefault();
          router.push(href, { scroll: false });
        } else if (href !== link.href) {
          event.preventDefault();
          router.push(href);
        }
      }}>{link.label}</Link>;
  });
  return <div className="studio chrome" id="page-top">
    <header><div className="bound">
      <Link href="/" prefetch={pathname !== "/"} aria-label="返回首页"><Brand /></Link>
      <nav aria-label="主导航">{items}</nav>
      <form className="controls" action={control}>
        {pathname !== "/" && pathname !== "/devices" && <button type="submit" name="control" value="search" className="nav-search" aria-label="搜索设备"><Icon name="find" size={21}/></button>}
        <button type="submit" name="control" value="theme" aria-label="切换明暗主题"><Icon name="moon" size={21}/><Icon name="day" size={21}/></button>
        <button type="submit" name="control" value="menu" className="open-menu" aria-label="打开菜单"><Icon name="menu" size={23} stroke={1.8}/></button>
      </form>
    </div></header>
    {panel && <Dialog title={panel === "menu" ? "数码观察站" : "搜索设备"} onClose={close}>
      <form action="/devices" method="get" role="search" onSubmit={event => {
        event.preventDefault();
        const q = String(new FormData(event.currentTarget).get("q") ?? "").trim();
        const href = "/devices" + (q ? "?" + new URLSearchParams({ q }) : "");
        close();
        router.push(href);
      }}>
        <input name="q" type="search" placeholder="搜索型号、品牌或系列" aria-label="搜索设备" data-focus={panel === "search" ? "" : undefined}
          defaultValue={pathname === "/devices" ? new URLSearchParams(window.location.search).get("q") ?? "" : ""} />
        <button type="submit" aria-label="提交搜索"><Icon name="go"/></button>
      </form>
      {panel === "menu" && <div className="menu-list">{items}</div>}
    </Dialog>}
  </div>;
}
