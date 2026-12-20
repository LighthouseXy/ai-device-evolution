"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { StudioDevice, StudioRow, StudioSection } from "@/lib/studio-compare";
import { Dot, Figure } from "./CompareVisuals";
import Icon from "./Icon";

function Row({ row, devices, open }: { row: StudioRow; devices: StudioDevice[]; open: () => void }) {
  const pair = devices.length === 2;
  const time = row.key === "video" || row.key === "stream";
  const info = ["quotes","used","video"].includes(row.key);
  const clickable = info || !!row.evidence?.some(Boolean);
  const label = <span className="label">{row.label}{info && <Icon name="info" size={14} stroke={1.8}/>}</span>;
  const values = row.values.map((value, index) => {
    const faded = ["无","暂无有效报价","待补充","暂无记录"].includes(value);
    return <span key={devices[index].id} className={"val" + (time ? " meterCell" : "") + (faded ? " faded" : "") +
      (row.key === "launch" && value.length < 15 ? " price" : "")}>
      <span className="sr">{devices[index].model} </span>
      <span>{value}</span>
      {time && <span className="meter"><i style={{ width: Math.min(parseFloat(value)/36*100, 100) + "%", backgroundColor: devices[index].tone }}/></span>}
    </span>;
  });
  const body = pair ? <>{values[0]}{label}{values[1]}</> : <>{label}{values}</>;
  const cls = (pair ? "line pair" : "triline") + (time ? " time" : "") + (row.values.some(item => item.length > 36) ? " long-value" : "");
  return clickable ? <button type="button" className={cls} onClick={open} title={info && row.key !== "video" ? "查看报价记录" : "查看" + row.label + "来源"}>{body}</button>
    : <div className={cls}>{body}</div>;
}

export default function CompareRows({ devices, sections, diff, multi, changeDiff, menu, swap, inspect, advise, list }: {
  devices: StudioDevice[]; sections: StudioSection[]; diff: boolean; multi: boolean;
  changeDiff: (value: boolean) => void; menu: (device: StudioDevice) => void; swap: () => void;
  inspect: (row: StudioRow) => void; advise: () => void; list: () => void;
}) {
  const sensor = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  const [folded, setFolded] = useState<string[]>([]);
  const [active,setActive] = useState("");
  const shown = useMemo(() => sections.map(section => ({ ...section,
    rows: section.rows.filter(row => !diff || row.values.some(item => item !== row.values[0])),
  })).filter(section => section.rows.length), [sections, diff]);
  const count = shown.reduce((total,section) => total + section.rows.length, 0);
  const pair = devices.length === 2;
  const illustrated = pair && devices.every(item => ["iphone-air","iphone-17-pro","iphone-17"].includes(item.id) && item.dimensions);
  const current = shown.find(section => section.id === active)?.id ?? shown[0]?.id;
  const keys = shown.map(section => section.id).join(" ");
  useEffect(() => {
    const marker = sensor.current;
    const rail = marker?.nextElementSibling;
    if (!marker || !rail) return;
    const groups = keys.split(" ").map(key => document.getElementById(key)).filter((el): el is HTMLElement => !!el);
    let offsets: number[] = [], start = 0;
    let sticky: boolean | undefined, currentId: string | undefined;
    // 滚动时只读滚动位置。分区展开、切换机型或尺寸变化时重新测量。
    const update = () => {
      const top = window.scrollY;
      const next = top >= start;
      let section = groups[0]?.id;
      for (let i = 1; i < offsets.length && offsets[i] < top + 178; i++) section = groups[i].id;
      if (next !== sticky) { setStuck(next); sticky = next; }
      if (section !== currentId) { setActive(section ?? ""); currentId = section; }
    };
    const measure = () => {
      const top = window.scrollY;
      start = top + marker.getBoundingClientRect().bottom - parseFloat(getComputedStyle(rail).top);
      offsets = groups.map(group => top + group.getBoundingClientRect().top);
      update();
    };
    const observer = new ResizeObserver(measure);
    if (marker.parentElement) observer.observe(marker.parentElement);
    observer.observe(rail);
    groups.forEach(group => observer.observe(group));
    measure();
    window.addEventListener("scroll",update,{ passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll",update);
    };
  },[keys, folded]);
  useEffect(() => {
    const button = document.querySelector<HTMLElement>(".studio-compare .anch.sel");
    const strip = button?.parentElement;
    if (!button || !strip) return;
    const position = button.getBoundingClientRect(), frame = strip.getBoundingClientRect();
    if (position.right > frame.right || position.left < frame.left) strip.scrollLeft += position.left-frame.left-(frame.width-position.width)/2;
  },[current]);
  function navigate(id: string) {
    setFolded(value => value.filter(key => key !== id));
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: "start" }));
  }
  const mini = (item: StudioDevice) => <button key={item.id} className="flex desc" onClick={() => menu(item)}>
    <Dot tone={item.tone}/><span>{item.model}</span><Icon name="down" size={16}/>
  </button>;
  const handleDiff = () => {
    changeDiff(!diff);
    if (stuck && current) requestAnimationFrame(() => {
      const selected = document.getElementById(current) ?? document.querySelector<HTMLElement>(".studio-compare .part");
      (selected ?? sensor.current)?.scrollIntoView({ block: "start", behavior: "instant" });
    });
  };
  // 吸顶与当前分区变化只更新工具栏，复用下方参数内容。
  const fields = useMemo(() => shown.map(section => {
    const hidden = folded.includes(section.id);
    return <section key={section.id} id={section.id} className={"part " + section.id + (hidden ? " folded" : "")}>
      <h2><button className="flex subhead" aria-expanded={!hidden} aria-controls={"fields-" + section.id}
        onClick={() => setFolded(previous => hidden ? previous.filter(item => item !== section.id) : [...previous,section.id])}>
        {section.title}<Icon name="down" size={21}/></button></h2>
      <div id={"fields-" + section.id} hidden={hidden}>
        {!diff && illustrated && section.id === "cam" && <Figure camera devices={devices}/>}
        {section.rows.map(row => {
          if (illustrated && !diff && row.key === "width") return null;
          if (illustrated && !diff && row.key === "height") return <Figure key="dimensions" devices={devices}/>;
          return <Row key={row.key} row={row} devices={devices} open={() => inspect(row)}/>;
        })}
        {section.note && <p className="hintnote">{section.note}</p>}
      </div>
    </section>;
  }), [shown, folded, devices, diff, illustrated, inspect]);
  return <>
    <div className="rail-sensor" ref={sensor}/>
    <div className={"rail" + (stuck ? " is-stuck" : "") + (diff ? " differs" : "")}>
      {stuck && <div className={"miniNames " + (pair ? "pair" : "triline")}>
        {pair ? <>{mini(devices[0])}<button className="flex switcher" aria-label={multi ? "对比清单" : "交换左右位置"}
          onClick={multi ? list : swap}><Icon name={multi ? "mini" : "change"} size={19}/></button>{mini(devices[1])}</>
          : <><button className="plainlink" onClick={list}>对比清单</button>{devices.map(mini)}</>}
      </div>}
      <div className="flex rbar">
        <div className="flex anchors" role="group" aria-label="参数分区">
          {shown.map(group => <button key={group.id} className={"anch" + (group.id === current ? " sel" : "")}
            aria-current={group.id === current ? "location" : undefined} onClick={() => navigate(group.id)}>{group.short}</button>)}
        </div>
        <div className="flex railtools">
          {diff && <span className="diff-count" role="status">{count} 项差异</span>}
          <button role="switch" aria-checked={diff} className={"flex diff" + (diff ? " on" : "")} onClick={handleDiff}>
            <span className="toggle"><i/></span>只看不同</button>
          <button className="flex aiBtn" onClick={advise}><Icon name="spark" size={19} stroke={1.8}/>按需分析</button>
        </div>
      </div>
    </div>
    <div className="sheet">
      {!shown.length && <div className="no-differences">当前记录的参数相同。<button className="plainlink" onClick={handleDiff}>查看全部参数</button></div>}
      {fields}
    </div>
  </>;
}
