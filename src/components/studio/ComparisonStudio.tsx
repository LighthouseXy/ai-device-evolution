"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore, useTransition } from "react";
import { MAX_COMPARISON_DEVICES } from "@/lib/comparison-selection";
import { compareHref, seriesHref, type ComparisonItem, type ComparisonView, type StudioChoice, type StudioDevice, type StudioRow } from "@/lib/studio-compare";
import DecisionComparisonSummary from "@/components/DecisionComparisonSummary";
import { useComparisonList } from "@/lib/use-comparison-list";
import Icon from "./Icon";
import Dialog from "./Dialog";
import { ModelPhoto } from "./StudioImage";
import { FeaturePoster, ModelCards, SeriesDialog, StartComparison } from "./CompareHeader";
import { DeviceRow } from "./CompareVisuals";
import CompareRows from "./CompareRows";
import { AdviceDialog, Configuration, EvidenceDialog, ManageDevice, Picker, ShareComparison } from "./CompareDialogs";

type Panel =
  | { kind: "pick"; replacing?: StudioDevice; slot?: number }
  | { kind: "manage" | "config"; device: StudioDevice }
  | { kind: "source"; row: StudioRow }
  | { kind: "mode" | "series" | "list" | "share" | "buy" | "upgrade" | "summary" };

const compact = () => window.matchMedia("(max-width: 640px)").matches;
function subscribe(listener: () => void) {
  const screen = window.matchMedia("(max-width: 640px)");
  screen.addEventListener("change", listener);
  return () => screen.removeEventListener("change", listener);
}

export default function ComparisonStudio({ view }: { view: ComparisonView }) {
  const { category, devices, series, secondOnly } = view;
  const tray = useComparisonList(category);
  const mobile = useSyncExternalStore(subscribe, compact, () => false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [diff,setDiff] = useState(view.diff);
  const [right,setRight] = useState(view.right);
  const [pending,startTransition] = useTransition();
  const router = useRouter();
  const empty = devices.length === 0, multi = devices.length > 2;
  const example = empty && ["iphone-air","iphone-17-pro"].every(id => view.suggestions.some(item => item.id === id));
  const last = Math.max(devices.length-1,1);
  const index = Math.min(last, right);
  const indices = !multi ? devices.map((_,i) => i) : mobile ? [0,index]
    : [0,Math.max(1,index-1),Math.max(2,index)];
  const visible = indices.map(i => devices[i]);
  const sections = view.sections.map(group => ({ ...group, rows: group.rows.map(row => ({
    ...row, values: indices.map(i => row.values[i]), evidence: row.evidence && indices.map(i => row.evidence![i]),
  })) }));
  const poster = devices.length === 2 && devices.some(item => item.id === "iphone-air" && item.color === "天蓝色")
    && devices.some(item => item.id === "iphone-17-pro" && item.color === "星宇橙色");
  const close = () => setPanel(null);
  const add = () => setPanel({ kind: "pick", slot: secondOnly ? 0 : devices.length });
  const menu = (device: StudioDevice) => setPanel({ kind: "manage", device });
  const configure = (device: StudioDevice) => device.colors.length || device.capacities.length ? setPanel({ kind:"config",device }) : menu(device);
  const list = () => setPanel({ kind:"list" });
  const hrefFor = (flag = diff, rightIndex = index) => series ? seriesHref(series, view.range, flag, rightIndex) : compareHref(devices, category, flag, rightIndex, secondOnly);
  function go(href: string, scroll = false) {
    close();
    startTransition(() => router.push(href, { scroll }));
  }
  function edit(items: ComparisonItem[], nextIndex = index) {
    if (!series) tray.syncEdits(category, devices, items.map(item => ({
      ...item, model: devices.find(device => device.id === item.id)?.model ?? item.id,
    })));
    go(compareHref(items,category,items.length > 1 && diff,Math.min(nextIndex, items.length-1), secondOnly));
  }
  function pickRight(next: number) {
    setRight(next);
    window.history.replaceState(null,"",hrefFor(diff,next));
    close();
  }
  function changeDiff(value: boolean) {
    setDiff(value);
    window.history.replaceState(null,"",hrefFor(value));
  }
  function choose(choice: StudioChoice, replacing?: StudioDevice, slot?: number) {
    const item = { id: choice.id, model: choice.model };
    const next = replacing ? devices.map(device => device === replacing ? item : device)
      : secondOnly ? [item,...devices] : [...devices,item];
    if (!series && choice.category === category) tray.syncEdits(category, devices, next);
    go(compareHref(next, choice.category, diff, replacing ? index : next.length - 1, replacing ? secondOnly : slot === 1));
  }
  function exchange(device: StudioDevice) {
    const target = device === devices[0] ? index : devices.indexOf(device);
    const next = [...devices];
    [next[0],next[target]] = [next[target],next[0]];
    edit(next, target);
  }
  function selectMode(useSeries: boolean) {
    if (useSeries) {
      if (series) { setPanel({kind:"series"}); return; }
      const suggested = view.options.find(option => option.key === devices[0]?.series)
        ?? view.options.find(option => option.key === "apple.phone.iphone.pro" && option.category === category)
        ?? view.options.find(option => option.category === category);
      if (suggested) go(seriesHref(suggested, "recent3"));
      else setPanel({kind:"series"});
    } else go(compareHref([],category));
  }
  const modes = <>
    <button className={!series ? "chosen" : ""} aria-pressed={!series} onClick={() => selectMode(false)}>自选机型</button>
    <button className={series ? "chosen" : ""} aria-pressed={!!series} onClick={() => selectMode(true)}>同系列历代</button>
  </>;
  return <main className="site-main studio studio-compare" aria-busy={pending}>
    <div className={"bound" + (series ? " seriesMode" : empty ? " firstpick" : devices.length === 1 ? " emptyMode" : multi ? " anotherView" : "")}>
      <div className="flex titlerow">
        <h1>产品对比</h1>
        <div className="flex modes" role="group" aria-label="对比方式">{modes}</div>
        <button className="flex mobile phoneMode" onClick={() => setPanel({kind:"mode"})}>{series ? "同系列历代" : "自选机型"}<Icon name="down" size={15}/></button>
        <div className="flex tools">
          {!series && <button className="flex addmodel" aria-label="添加机型" disabled={devices.length >= MAX_COMPARISON_DEVICES} onClick={add}>
            <Icon name="plus" size={19} stroke={1.8}/><span>添加<span className="desktop">机型</span></span></button>}
          <button className="flex export" aria-label="分享对比" onClick={() => setPanel({kind:"share"})}><Icon name="export" size={19}/><span className="desktop">分享</span></button>
        </div>
      </div>
      {pending && <div className="transition-line" role="status"><span className="sr">正在更新对比</span></div>}
      {view.notice && <p className="notice" role="status">{view.notice}</p>}
      {series && <div className="flex srTools">
        <button className="flex sLabel" onClick={() => setPanel({kind:"series"})}>{series.label}<Icon name="down" size={16}/></button>
        <button className="flex selectYears" onClick={() => setPanel({kind:"series"})}>
          {devices.at(-1)?.year} – {devices[0]?.year}<Icon name="down" size={16}/></button>
        <Link className="flex trendLink" href={"/trends?" + new URLSearchParams({ brand:series.brand, category, series:series.key })}>
          <Icon name="chart" size={19}/>查看趋势</Link>
      </div>}
      {empty ? <StartComparison example={example} start={slot => setPanel({kind:"pick",slot})}/>
        : poster ? <FeaturePoster devices={devices} menu={menu} configure={configure}/>
        : <ModelCards devices={devices} visible={visible} menu={menu} configure={configure} add={add} list={list} pickRight={pickRight} series={series} secondOnly={secondOnly}/>}
      {(devices.length === 1 || empty && !example) && <section className="suggestions">
        <div className="flex recommendHead"><h2>添加到对比</h2><button className="flex plainlink" onClick={add}>搜索机型<Icon name="find" size={16}/></button></div>
        {view.suggestions.map(device => <DeviceRow key={device.id} device={device} onChoose={() => choose(device)}/>)}
      </section>}
      {devices.length >= 2 && <>
        <CompareRows devices={visible} sections={sections} diff={diff} changeDiff={changeDiff} multi={multi} menu={menu}
          list={list} swap={() => exchange(devices[0])} inspect={row => setPanel({kind:"source",row})} advise={() => setPanel({kind:"buy"})}/>
        <div className="flex richfooter">
          <div className="flex advleft">
            <Icon name="spark" size={27}/>
            <div className="reference"><h2>按需求分析</h2><span className="subtext">{devices.length === 2 ? devices.map(item => item.model).join(" 与 ") : "已选择 " + devices.length + " 台设备"}</span></div>
          </div>
          <div className="flex advbuttons">
            <button className="flex upgrade" onClick={() => setPanel({kind:"upgrade"})}><Icon name="swap" size={18}/>评估换机</button>
            <button className="flex action-primary" onClick={() => setPanel({kind:"buy"})}>选购建议<Icon name="go" size={18}/></button>
          </div>
        </div>
        <button className="flex summary-link" onClick={() => setPanel({ kind:"summary" })}>查看参数摘要与依据<Icon name="chev" size={15}/></button>
      </>}
    </div>
    {panel?.kind === "pick" && <Picker selected={devices} category={category} replacing={panel.replacing} close={close} slot={panel.slot}
      onChoose={item => choose(item, panel.replacing, panel.slot)}/>}
    {panel?.kind === "config" && <Configuration device={panel.device} close={close}
      apply={item => edit(devices.map(device => device === panel.device ? item : device))}/>}
    {panel?.kind === "manage" && <ManageDevice device={panel.device} close={close} configure={() => configure(panel.device)}
      replace={() => setPanel({kind:"pick",replacing:panel.device})}
      swap={devices.length < 2 || multi && devices[0] === panel.device ? undefined : () => exchange(panel.device)}
      pin={multi} remove={() => edit(devices.filter(device => device !== panel.device))}/>}
    {panel?.kind === "source" && <EvidenceDialog row={panel.row} devices={visible} close={close}/>}
    {panel?.kind === "share" && <ShareComparison devices={devices} href={hrefFor()} close={close}/>}
    {(panel?.kind === "buy" || panel?.kind === "upgrade") && <AdviceDialog devices={devices} initial={panel.kind} close={close}/>}
    {panel?.kind === "mode" && <Dialog title="对比方式" className="choose-mode" onClose={close}>{modes}</Dialog>}
    {panel?.kind === "series" && <SeriesDialog view={view} close={close} go={go}/>}
    {panel?.kind === "summary" && <Dialog title="参数摘要与依据" className="decision-pop" onClose={close}>
      <DecisionComparisonSummary deviceIds={visible.map(item => item.id)} category={category}/>
    </Dialog>}
    {panel?.kind === "list" && <Dialog title="对比清单" onClose={close}>
      <div className="triprefs">{devices.map((device,i) => <div className="flex tripref" key={device.id}>
        <button className="flex list-item" onClick={() => menu(device)}>
          <span className="swatch"><ModelPhoto device={device} color={device.color}/></span>
          <span>{device.model}<span className="fine">{[device.color,device.storage].filter(Boolean).join(" · ") || device.year + " 年"}</span></span>
        </button>
        {i === 0 ? <span className="flex pinlabel"><Icon name="lock" size={15}/>固定左侧</span>
          : <button className="flex jumpRow" aria-label={"显示 " + device.model} onClick={() => pickRight(i)}>
            {i === index ? <Icon name="check" size={18}/> : <>查看<Icon name="chev" size={15}/></>}</button>}
      </div>)}</div>
      <div className="flex modalSubmit"><button className="flex action-primary" onClick={close}>完成</button></div>
    </Dialog>}
  </main>;
}
