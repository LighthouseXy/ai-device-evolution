"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { brandLabels } from "@/lib/catalog-order";
import { categoryLabels, deviceCategories } from "@/lib/device-categories";
import { compareHref, seriesHref, type ComparisonView, type SeriesItem, type StudioDevice } from "@/lib/studio-compare";
import Dialog from "./Dialog";
import Icon, { type IconName } from "./Icon";
import { ConfigLine, Dot } from "./CompareVisuals";
import { DuoPhoto, ModelPhoto } from "./StudioImage";

const compactName = (device: StudioDevice) => device.model.replace(/^iPhone /, "");

export function moveTo(id: string) {
  const section = document.getElementById(id);
  if (!section) return;
  section.querySelector<HTMLButtonElement>("button[aria-expanded=false]")?.click();
  requestAnimationFrame(() => section.scrollIntoView({ block: "start" }));
}

export function FeaturePoster({ devices, menu, configure }: {
  devices: StudioDevice[]; menu: (device: StudioDevice) => void; configure: (device: StudioDevice) => void;
}) {
  const air = devices.find(item => item.id === "iphone-air")!;
  const pro = devices.find(item => item.id === "iphone-17-pro")!;
  const reversed = devices[0] === pro;
  function fact(icon: IconName, label: ReactNode, text: ReactNode, section: string) {
    return <button className="flex fact" onClick={() => moveTo(section)}>
      <span className="flex ficon"><Icon name={icon} size={27} stroke={1.6}/></span>
      <span><span className="fintro">{label}</span><span className="fdesc">{text}</span></span>
    </button>;
  }
  return <section className="poster" aria-label="机型与关键差异">
    <div className="hero">
      <div className={"heroPhoto" + (reversed ? " flipped" : "")}><DuoPhoto eager/></div>
      {devices.map((device,index) => <div className={"heroSide s" + index} key={device.id}>
        <button className="flex heroName" onClick={() => menu(device)}>{device.model}<Icon name="down" size={21} stroke={2.1}/></button>
        <button className="flex colorline" onClick={() => configure(device)} aria-label={"更改 " + device.model + " 配置"}><ConfigLine device={device}/></button>
        <button className="flex launch" onClick={() => moveTo("money")}><span className="sm">首发价</span>{device.launch}{device.starting && " 起"}</button>
      </div>)}
    </div>
    <div className="facts">
      {fact("feather","机身重量",<>Air 轻 <b>{(pro.weight ?? 0)-(air.weight ?? 0)}</b> g</>,"case")}
      {fact("cam",<><span className="desktop">后置相机</span><span className="mobile">长焦镜头</span></>,
        <>17 Pro<span className="desktop"> 配备 </span> <b>{pro.zoom}×</b><span className="desktop"> 长焦</span></>,"cam")}
      {fact("bat","视频播放",<>17 Pro 多 <b>{(pro.video ?? 0)-(air.video ?? 0)}</b><span className="desktop"> 小时</span><span className="mobile"> h</span></>,"battery")}
    </div>
  </section>;
}

export function StartComparison({ start, example }: { start: (slot: number) => void; example: boolean }) {
  return <>
    <div className="twoslots">
      {[0,1].map(index => <button key={index} className="flex slot" onClick={() => start(index)}>
        <span className="flex hollow"><Icon name="plus" size={24}/></span>
        <span className="slotword">{index ? "选择第二台" : "选择第一台"}</span>
        <span className="flex slotquery"><Icon name="find"/>搜索型号、品牌或系列</span>
      </button>)}
    </div>
    {example && <>
      <div className="flex recommendHead"><h2>精选对比</h2></div>
      <Link className="examples" href={compareHref([{id:"iphone-air"},{id:"iphone-17-pro"}],"phone")}>
        <div className="exShot"><DuoPhoto/></div>
        <div className="excopy">
          <h3>iPhone Air<span className="twovs">vs</span>iPhone 17 Pro</h3>
          <p className="fine">机身重量　165 g / 204 g</p>
          <div className="flex exgo">查看对比<Icon name="go" size={17}/></div>
        </div>
      </Link>
    </>}
  </>;
}

export function ModelCards({ devices, visible, menu, configure, add, list, pickRight, series, secondOnly }: {
  devices: StudioDevice[]; visible: StudioDevice[]; menu: (device: StudioDevice) => void; configure: (device: StudioDevice) => void;
  add: () => void; list: () => void; pickRight: (index: number) => void; series?: SeriesItem; secondOnly: boolean;
}) {
  const current = visible[visible.length-1];
  const emptySlot = <button className="flex blankdev" onClick={add}>
    <span className="flex hollow"><Icon name="plus" size={25}/></span>{secondOnly ? "选择第一台" : "选择第二台"}
  </button>;
  return <>
    <section className={"modelsPanel" + (visible.length <= 2 ? " twocols" : "")} aria-label="已选机型">
      {visible.length > 2 && <div className="keycell">
        <span className="plainLabel">{series ? series.label : "已选择 " + devices.length + " 台"}</span>
        <button className="flex selectkey" onClick={list}>对比清单<Icon name="down" size={17}/></button>
        <div className="fine">{categoryLabels[devices[0].category]}</div>
      </div>}
      {secondOnly && emptySlot}
      {visible.map(device => <div className="flex modelHero" key={device.id}>
        <button className="flex bigsize" aria-label={"管理 " + device.model} onClick={() => menu(device)}><ModelPhoto device={device} color={device.color}/></button>
        <div className="model-caption">
          <button className="flex under" onClick={() => menu(device)}>{device.model}<Icon name="down" size={17}/></button>
          {series ? <div className="flex specific"><Dot tone={device.tone}/>{device.year} 年</div>
            : <button className="flex specific" onClick={() => configure(device)}><ConfigLine device={device}/></button>}
        </div>
      </div>)}
      {devices.length === 1 && !secondOnly && emptySlot}
    </section>
    {devices.length > visible.length && <div className="flex changeRight">
      <span className="flex fixedA"><Icon name="lock" size={14}/>固定左侧</span>
      <div className="flex choiceB" aria-label="切换对比机型">
        {devices.slice(1).map((device,index) => <button key={device.id} className={visible.includes(device) ? "selected" : ""}
          aria-pressed={visible.includes(device)} onClick={() => pickRight(index+1)}>{compactName(device)}</button>)}
      </div>
      <button className="flex showtable" onClick={list}>全部 {devices.length} 台<Icon name="chev" size={14}/></button>
    </div>}
    <span className="sr" aria-live="polite">{current?.model}</span>
  </>;
}

export function SeriesDialog({ view, close, go }: { view: ComparisonView; close: () => void; go: (href: string) => void }) {
  const initial = view.series ?? view.options.find(item => item.key === view.devices[0]?.series)
    ?? view.options.find(item => item.category === view.category) ?? view.options[0];
  const [chosen, setChosen] = useState(initial);
  const [range, setRange] = useState(view.range);
  const filtered = view.options.filter(item => item.category === chosen.category);
  const brands = [...new Set(filtered.map(item => item.brand))];
  return <Dialog title="同系列历代" className="series-dialog" onClose={close}>
    <label>设备类别<select value={chosen.category} onChange={event => setChosen(view.options.find(item => item.category === event.target.value)!)}>
      {deviceCategories.filter(key => view.options.some(item => item.category === key)).map(key => <option key={key} value={key}>{categoryLabels[key]}</option>)}
    </select></label>
    <label>品牌<select value={chosen.brand} onChange={event => setChosen(filtered.find(item => item.brand === event.target.value)!)}>
      {brands.map(key => <option key={key} value={key}>{brandLabels[key] ?? key}</option>)}
    </select></label>
    <label>产品系列<select value={chosen.key} onChange={event => setChosen(filtered.find(item => item.key === event.target.value)!)}>
      {filtered.filter(item => item.brand === chosen.brand).map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
    </select></label>
    <div className="flex colorpick">
      {(["recent3","recent5","all"] as const).map(value => <button className={"flex selection" + (value === range ? " marked" : "")}
        aria-pressed={value === range} key={value} onClick={() => setRange(value)}>{value === "all" ? "全部" : value === "recent3" ? "近 3 代" : "近 5 代"}</button>)}
    </div>
    <div className="flex modalSubmit"><button className="flex action-primary" onClick={() => go(seriesHref(chosen,range))}>查看对比<Icon name="go" size={17}/></button></div>
  </Dialog>;
}
