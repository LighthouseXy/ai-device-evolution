"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { brandLabels } from "@/lib/catalog-order";
import { deviceCategories, categoryLabels, type DeviceCategory } from "@/lib/device-categories";
import { MAX_COMPARISON_DEVICES } from "@/lib/comparison-selection";
import { prepareAdvisorHandoff } from "@/lib/advisor-handoff";
import { capacityLabel, colorTone, type StudioChoice, type StudioDevice, type StudioRow, type ComparisonItem } from "@/lib/studio-compare";
import { ConfigLine, DeviceRow, Dot } from "./CompareVisuals";
import { ModelPhoto } from "./StudioImage";
import Dialog from "./Dialog";
import PriceCheck from "./PriceCheck";
import Icon from "./Icon";

type Close = { close: () => void };
type ChoiceResponse = { choices: StudioChoice[]; total: number; brands: string[] };

export function Picker({ selected, category, replacing, current, slot = selected.length, onChoose, close }: Close & {
  selected: StudioDevice[]; category: DeviceCategory; replacing?: StudioDevice; current?: boolean; slot?: number;
  onChoose: (device: StudioChoice) => void;
}) {
  const [group, setGroup] = useState(category);
  const [brand, setBrand] = useState("");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [retry, setRetry] = useState(0);
  const [response, setResponse] = useState<ChoiceResponse & { key: string }>();
  const [problem, setProblem] = useState("");
  const canChooseCategory = !selected.length && !current;
  const key = new URLSearchParams({ category: group, brand, q: query.trim() }).toString();
  const loading = response?.key !== key || offset > 0 && response.choices.length <= offset;
  useEffect(() => {
    const controller = new AbortController();
    const handle = window.setTimeout(async () => {
      try {
        const res = await fetch("/api/compare-choices?" + key + "&offset=" + offset, { signal: controller.signal });
        if (!res.ok) throw new Error();
        const reply: ChoiceResponse = await res.json();
        if (!controller.signal.aborted) setResponse(previous => ({
          ...reply, key, choices: offset && previous?.key === key ? [...previous.choices.slice(0,offset), ...reply.choices] : reply.choices,
        }));
      } catch {
        if (!controller.signal.aborted) setProblem("未能加载机型列表。");
      }
    }, 120);
    return () => { window.clearTimeout(handle); controller.abort(); };
  }, [key, offset, retry]);
  const reset = () => { setOffset(0); setProblem(""); };
  const title = current ? "选择当前设备" : replacing ? "更换机型" : slot === 0 ? "选择第一台" : slot === 1 ? "选择第二台" : "添加机型";
  return <Dialog title={title} className="picker" onClose={close}>
    {replacing ? <div className="flex old"><Dot tone={replacing.tone}/>{replacing.model}<Icon name="go" size={16}/>更换为</div> :
      !current && selected.length > 0 && <div className="flex tray">
        {selected.map(device => <span className="flex model-tag" key={device.id}><Dot tone={device.tone}/>{device.model}</span>)}
        <span className="num">{selected.length} / {MAX_COMPARISON_DEVICES}</span>
      </div>}
    <div className="flex inputbox">
      <Icon name="find" size={21}/><input type="search" data-focus maxLength={100} aria-label="搜索机型" placeholder="搜索型号、品牌或系列"
        value={query} onChange={event => { setQuery(event.target.value); reset(); }}/>
      {query && <button aria-label="清空搜索" onClick={() => { setQuery(""); reset(); }}><Icon name="close" size={16}/></button>}
    </div>
    <div className="choice-filters">
      {canChooseCategory && <select aria-label="设备类别" value={group} onChange={event => { setGroup(event.target.value as DeviceCategory); setBrand(""); reset(); }}>
        {deviceCategories.map(value => <option key={value} value={value}>{categoryLabels[value]}</option>)}
      </select>}
      <select aria-label="品牌" value={brand} onChange={event => { setBrand(event.target.value); reset(); }}>
        <option value="">全部品牌</option>
        {response?.brands.map(value => <option value={value} key={value}>{brandLabels[value] ?? value}</option>)}
      </select>
      <span className="fine" role="status">{loading ? "正在查找…" : response.total + " 款"}</span>
    </div>
    <div className="listresults">
      {response?.key === key && response.choices.map(device => <DeviceRow device={device} key={device.id}
        already={!current && selected.some(item => item.id === device.id)} onChoose={() => onChoose(device)}/>)}
      {problem ? <p role="alert">{problem} <button className="plainlink" onClick={() => { setProblem(""); setRetry(value => value+1); }}>重试</button></p>
        : !loading && (response.total === 0 ? <p className="fine">没有找到匹配的{categoryLabels[group]}，请更换关键词或品牌。</p>
          : response.choices.length < response.total && <button className="load-next" onClick={() => setOffset(response.choices.length)}>加载更多</button>)}
    </div>
  </Dialog>;
}

export function Configuration({ device, apply, close }: Close & { device: StudioDevice; apply: (next: ComparisonItem) => void }) {
  const [color,setColor] = useState(device.color);
  const [storage,setStorage] = useState(device.storage);
  return <Dialog title="更改配置" className="config" onClose={close}>
    <div className="flex configtop">
      <span className="swatch"><ModelPhoto device={device} color={device.color}/></span>
      <div><h3>{device.model}</h3><div className="fine">{device.market}</div></div>
    </div>
    {!!device.colors.length && <>
      <h3 className="setLabel">外观</h3>
      <div className="flex colorpick">{device.colors.map(tone => <button key={tone} aria-pressed={tone === color}
        className={"flex selection" + (color === tone ? " marked" : "")} onClick={() => setColor(tone)}>
        <Dot tone={colorTone(tone)}/>{tone}
      </button>)}</div>
    </>}
    {!!device.capacities.length && <>
      <h3 className="setLabel">存储容量</h3>
      <div className="flex colorpick">{device.capacities.map(size => <button key={size} aria-pressed={size === storage}
        className={"flex selection" + (size === storage ? " marked" : "")} onClick={() => setStorage(size)}>{capacityLabel(size)}</button>)}</div>
    </>}
    {!device.capacities.length && !device.colors.length && <p className="fine">这款设备暂未收录可选配置。</p>}
    <div className="flex modalSubmit"><button className="link" onClick={close}>取消</button>
      <button className="flex action-primary" onClick={() => apply({ id: device.id, color, storage })}>完成</button>
    </div>
  </Dialog>;
}

export function ManageDevice({ device, close, configure, replace, swap, remove, pin }: Close & {
  device: StudioDevice; configure: () => void; replace: () => void; swap?: () => void; remove: () => void; pin?: boolean;
}) {
  return <Dialog title={device.model} className="devmenu" onClose={close}>
    <div className="flex modelinfo">
      <span className="swatch"><ModelPhoto device={device} color={device.color}/></span>
      <div><div className="flex colorline"><ConfigLine device={device}/></div><div className="fine">{device.market}</div></div>
      {(device.colors.length > 0 || device.capacities.length > 0) && <button className="plainlink" onClick={configure}>更改配置</button>}
    </div>
    <div className="actions">
      <button className="flex actionrow" onClick={replace}><Icon name="swap"/>更换机型</button>
      {swap && <button className="flex actionrow" onClick={swap}><Icon name="change"/>{pin ? "固定在左侧" : "交换左右位置"}</button>}
      <Link className="flex actionrow" href={"/devices/" + device.id} onClick={close}><Icon name="box"/>查看设备详情<Icon name="cUp" size={17}/></Link>
      <button className="flex actionrow" onClick={remove}><Icon name="remove"/>移出对比</button>
    </div>
  </Dialog>;
}

export function ShareComparison({ devices, href, close }: Close & { devices: StudioDevice[]; href: string }) {
  const [status, setStatus] = useState<"copied" | "manual">();
  const url = new URL(href, window.location.origin).href;
  async function copy() {
    try { await navigator.clipboard.writeText(url); setStatus("copied"); }
    catch { setStatus("manual"); }
  }
  return <Dialog title="分享对比" className="copybox" onClose={close}>
    <div className="flex shareModel">{devices.map((device,index) => <span className="flex" key={device.id}>
      {index > 0 && <span className="vs">/</span>}<Dot tone={device.tone}/>{device.model}</span>)}</div>
    <p className="fine">链接包含机型、配置和对比顺序。</p>
    {status === "manual" && <label className="fine">可手动复制链接<input readOnly onFocus={event => event.target.select()} value={url}/></label>}
    <div className="flex modalSubmit"><button className="flex action-primary" aria-live="polite" onClick={copy}>
      <Icon name={status === "copied" ? "check" : "clipboard"} size={17}/>{status === "copied" ? "已复制" : "复制链接"}
    </button></div>
  </Dialog>;
}

function PriceRows({ quotes }: { quotes: StudioDevice["quotes"] }) {
  const common = quotes.length > 1 && quotes.every(q => q.terms === quotes[0].terms) ? quotes[0].terms : undefined;
  return <>
    {quotes.map((quote, i) => <div key={i} className="quote-entry">
      <div className="flex evLink"><strong>{quote.amount}</strong>
        <span className="srcDate">{quote.observed?.slice(0,10).replaceAll("-",".")} 采集</span></div>
      <p className="fine">{quote.configuration} · {quote.stale ? "历史价" : "近期标价"}{!quote.matches && " · 其他配置"}</p>
      {!common && <p className="fine">{quote.terms}</p>}
      {quote.source && /^https?:\/\//i.test(quote.source) && <a className="srcUrl" href={quote.source} rel="noreferrer" target="_blank">查看来源<Icon name="cUp" size={14}/></a>}
    </div>)}
    {common && <p className="fine">{common}</p>}
  </>;
}

export function EvidenceDialog({ devices, row, close }: Close & { devices: StudioDevice[]; row: StudioRow }) {
  const video = row.key === "video";
  const prices = row.key === "quotes" || row.key === "used";
  const [kind, setKind] = useState<"current" | "used">(row.key === "used" ? "used" : "current");
  return <Dialog title={prices ? "报价记录" : video ? "视频播放时长" : row.label} className="evidence" onClose={close}>
    {prices && <div className="flex pathTabs">
      {(["current","used"] as const).map(key => <button key={key} aria-pressed={kind === key} className={kind === key ? "selected" : ""}
        onClick={() => setKind(key)}>{key === "current" ? "新机" : "二手"}</button>)}
    </div>}
    {video && <p className="fine">Apple 官方标称上限</p>}
    <div className="evList">{devices.map((device, index) => {
      const source = row.evidence?.[index];
      const quotes = device.quotes.filter(quote => quote.kind === kind);
      const current = quotes.filter(quote => !quote.stale);
      const history = quotes.filter(quote => quote.stale);
      return <div className="evitem" key={device.id}>
        <div className="flex evTitle"><Dot tone={device.tone}/>{device.model}
          {!prices && row.values[index].length < 20 && <span className="hours">{row.values[index]}</span>}
        </div>
        {prices ? <>
          {!quotes.length && <p className="fine">暂无对应报价记录</p>}
          <PriceRows quotes={current.length ? current : history}/>
          {!!current.length && !!history.length && <details className="past-prices" key={kind + "-history"}>
            <summary>历史报价（{history.length}）</summary>
            <PriceRows quotes={history}/>
          </details>}
          <PriceCheck key={kind} model={device.model}/>
        </> : <>
          {row.values[index].length >= 20 && <p className="fine">{row.values[index]}</p>}
          {row.key === "launch" && device.launchDetails !== row.values[index] && <p className="fine">{device.launchDetails}</p>}
          {!video && source?.detail && source.detail !== row.values[index] && row.key !== "magsafe" && <p className="fine">{source.detail}</p>}
          <div className="flex evLink">
            {source ? <a href={source.url} className="srcUrl" target="_blank" rel="noreferrer">
              {source.official ? (device.brand === "Apple" && row.key !== "launch" ? "Apple 技术规格" : "官方资料") : "参考资料"}<Icon name="cUp" size={15}/></a>
              : <Link className="srcUrl" href={"/devices/" + device.id}>查看详情<Icon name="cUp" size={15}/></Link>}
            {source?.date && <span className="srcDate">{source.date.slice(0,10).replaceAll("-",".")} 核对</span>}
          </div>
        </>}
      </div>;
    })}</div>
    {video && <div className="condition">均为中国大陆版，使用内置电池播放本地视频。流媒体播放时长另列。</div>}
    {prices && <div className="condition">记录按采集日期和具体配置列出。过期、缺货和其他配置的记录不计入当前报价。购买前请核实库存及到手费用。</div>}
  </Dialog>;
}

export function AdviceDialog({ devices, initial, close }: Close & { devices: StudioDevice[]; initial: "buy" | "upgrade" }) {
  const router = useRouter();
  const [intent, setIntent] = useState(initial);
  const [picking, setPicking] = useState(false);
  const [owned, setOwned] = useState<StudioChoice>();
  const [onlySelected, setOnlySelected] = useState(true);
  const [query, setQuery] = useState("");
  const [warning, setWarning] = useState("");
  const category = devices[0].category;
  const upgrade = intent === "upgrade";
  const targets = devices.filter(device => !upgrade || device.id !== owned?.id);
  if (picking) return <Picker selected={devices} current category={category} close={() => setPicking(false)} onChoose={choice => {
    setOwned(choice); setWarning(""); setPicking(false);
  }}/>;
  function start() {
    if (upgrade && !owned) { setPicking(true); return; }
    if (!targets.length) { setWarning("请选择一台不同的目标设备。"); return; }
    const items = targets.map(({id,storage,color}) => ({ id,storage,color }));
    const href = prepareAdvisorHandoff({ intent, category, items, currentId: upgrade ? owned?.id : undefined, query: query.trim(), onlySelected });
    close();
    router.push(href);
  }
  return <Dialog title={<span className="flex advIcon"><Icon name="spark" size={23}/>按需求分析</span>} className="advisor" onClose={close}>
    <div className="flex pathTabs">
      {(["buy","upgrade"] as const).map(action => <button key={action} aria-pressed={intent === action}
        className={intent === action ? "selected" : ""} onClick={() => setIntent(action)}>{action === "buy" ? "选购建议" : "评估换机"}</button>)}
    </div>
    {upgrade && <>
      <h3 className="setLabel">当前设备</h3>
      <button className="flex owned" onClick={() => setPicking(true)}>
        {owned ? <><span className="swatch"><ModelPhoto device={owned}/></span>{owned.model}<span className="plainlink">更换</span></>
          : <><Icon name="plus" size={17}/>选择当前设备</>}
      </button>
    </>}
    <h3 className="setLabel">对比机型</h3>
    <div className="flex picks">{targets.map(device => <div className="flex pick" key={device.id}>
      <span className="swatch"><ModelPhoto device={device} color={device.color}/></span>
      <div className="innerName"><h3>{device.model}</h3><div className="fine">{capacityLabel(device.storage) || device.market}</div></div>
    </div>)}</div>
    <label><span className="setLabel">{upgrade ? "换机需求" : "使用需求"}</span>
      <textarea className="composer" maxLength={1000} value={query} onChange={event => setQuery(event.target.value)}
        placeholder={upgrade ? "现在的设备有哪些不便？" : "预算、常用场景或在意的功能"}/>
    </label>
    {warning && <p role="alert">{warning}</p>}
    <div className="flex modalSubmit">
      <label className="flex justPair"><input type="checkbox" checked={onlySelected} onChange={event => setOnlySelected(event.target.checked)}/>
        {targets.length === 2 ? "仅分析这两款" : "仅分析已选机型"}</label>
      <button className="flex action-primary" onClick={start}>开始分析<Icon name="go" size={17}/></button>
    </div>
  </Dialog>;
}
