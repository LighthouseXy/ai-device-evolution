"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { prepareAdvisorHandoff } from "@/lib/advisor-handoff";
import { deviceCategories, type DeviceCategory } from "@/lib/device-categories";
import { useSessionState } from "@/lib/use-session-state";
import { useComparisonList } from "@/lib/use-comparison-list";
import Icon from "./Icon";
import { CatalogPhoto, DuoPhoto, ModelPhoto } from "./StudioImage";

export type GalleryItem = {
  id: string; name: string; category: DeviceCategory; style: string; size?: number; weight?: number;
  year: number; url?: string; original?: string;
};
type Feature = { id: string; model: string; weight: number; size: number; thickness: number };

const categoryName = { phone: "手机", tablet: "平板", laptop: "笔记本", watch: "手表", band: "手环" };
const pairs = [[0,1],[2,1],[3,4]];
const indicators = ["sky", "sun", "sage", "sand", "titanium"];

function FeaturedPair({ devices }: { devices: Feature[] }) {
  const [index, setIndex] = useState(0);
  const [a,b] = pairs[index];
  const left = devices[a], right = devices[b];
  const url = "/compare?" + new URLSearchParams({ mode: "cross", device1: left.id, device2: right.id });
  const lighter = left.weight < right.weight ? left : right;
  return <section className="duet" aria-label="精选对比">
    <div className="featuretop"><span>精选对比</span>
      <button className="another" onClick={() => setIndex((index+1) % pairs.length)}><Icon name="swap" size={16}/>换一组</button>
    </div>
    <Link prefetch={index === 0} className={"mainart" + (index ? " other-art" : "")} href={url} aria-label={left.model + " 与 " + right.model + " 完整对比"}>
      {index === 0 ? <DuoPhoto eager/> : <><ModelPhoto device={left}/><ModelPhoto device={right}/></>}
    </Link>
    <div className="detail" aria-live="polite">
      <div className="names row">
        <Link prefetch={false} href={"/devices/" + left.id}><b><i className={indicators[a]}/>{left.model}</b></Link>
        <em>vs</em>
        <Link prefetch={false} href={"/devices/" + right.id}><b>{right.model}<i className={indicators[b]}/></b></Link>
      </div>
      <div className="figures">
        {([["weight","机身重量","g"],["thickness","机身厚度","mm"],["size","屏幕尺寸","英寸"]] as const).map(([key,label,unit],i) =>
          <div key={key} className={"row datum d" + i}>
            <span>{left[key]}<small>{unit}</small></span><em>{label}</em><span>{right[key]}<small>{unit}</small></span>
          </div>)}
      </div>
    </div>
    <div className="featfoot">
      <div className="insight">{lighter.model.replace("iPhone ", "")} 轻 <b>{Math.abs(left.weight - right.weight)} g</b>{b === 1 && "，17 Pro 有 4 倍长焦"}</div>
      <Link prefetch={false} href={url} className="more">完整对比<Icon name="go" size={18} stroke={1.9}/></Link>
    </div>
  </section>;
}

export default function HomeExplorer({ gallery, features }: { gallery: GalleryItem[]; features: Feature[] }) {
  const router = useRouter();
  const [category, setCategory] = useSessionState<DeviceCategory>("home:category", "phone");
  const list = useComparisonList(category);
  const selected = list.devices;
  const advisor = (intent: "buy" | "upgrade") => router.push(prepareAdvisorHandoff({ intent, category, items: [], query: "", onlySelected: false }));
  return <>
    <div className="finder">
      <form className="searchbox" action="/devices" role="search" onSubmit={event => {
        event.preventDefault();
        const q = String(new FormData(event.currentTarget).get("q") ?? "").trim();
        router.push(q ? "/devices?" + new URLSearchParams({q}) : "/devices");
      }}>
        <Icon name="find" size={25} stroke={1.85}/>
        <input className="hint" name="q" id="home-search" type="search" autoComplete="off" placeholder="搜索型号、品牌或系列" aria-label="搜索型号、品牌或系列"/>
        <kbd className="shortcut" aria-hidden="true">⌘ K</kbd>
        <button className="enter" aria-label="搜索设备"><Icon name="go" size={23} stroke={1.9}/></button>
      </form>
      <form className="tasks" action={data => {
        const intent = data.get("intent");
        if (intent === "buy" || intent === "upgrade") advisor(intent);
      }}>
        <Link prefetch={false} href={"/compare?mode=cross&start=1&category=" + category}><Icon name="change" size={18}/>选两台对比</Link>
        <button type="submit" name="intent" value="buy"><Icon name="spark" size={19} stroke={1.65}/>按需求选购</button>
        <button type="submit" name="intent" value="upgrade"><Icon name="swap" size={18}/>评估换机</button>
      </form>
    </div>
    {features.length === 5 && <FeaturedPair devices={features}/>}
    <section className="gallery">
      <div className="sectionline">
        <h2>设备库</h2>
        <div className="tabs" role="group" aria-label="设备类别">
          {deviceCategories.map(key => <button key={key} className={category === key ? "active" : ""} aria-pressed={category === key}
            onClick={() => setCategory(key)}>{categoryName[key]}</button>)}
        </div>
        <Link prefetch={false} className="all" href={"/devices?category=" + category}>全部设备<Icon name="cUp" size={16}/></Link>
      </div>
      <form className="devices" action={data => {
        const id = data.get("model");
        const item = gallery.find(entry => entry.id === id);
        if (item) list.toggle(item.category, { id:item.id, model:item.name });
      }}>
        {gallery.filter(item => item.category === category).map(item => {
          const added = list.contains(category, item.id);
          const href = "/devices/" + item.id;
          return <article key={item.id}>
            <Link prefetch={false} href={href} className={"photo " + item.style} aria-label={"查看 " + item.name}>
              <CatalogPhoto url={item.url} original={item.original} category={item.category} alt={item.name}/>
            </Link>
            <div className="meta">
              <Link prefetch={false} href={href}>
                <h3>{item.name}</h3>
                <div className="specs">
                  {item.size ? item.size + " 英寸" : item.year + " 年"}
                  {item.weight && <><span>·</span>{item.weight} g</>}
                </div>
              </Link>
              <button className="add" aria-label={(added ? "移出对比 " : "加入对比 ") + item.name}
                aria-pressed={added} disabled={!added && list.full(category)}
                type="submit" name="model" value={item.id}><Icon name={added ? "check" : "plus"} stroke={1.8}/></button>
            </div>
          </article>;
        })}
      </form>
      {selected.length > 0 && <div className="picked">
        <span aria-live="polite">已选 {selected.length} 台{categoryName[category]}</span>
        <button onClick={list.clear}>清空</button>
        <Link prefetch={false} href={list.href} className="more">{selected.length === 1 ? "再选一台" : "开始对比"}<Icon name="go" size={17}/></Link>
      </div>}
    </section>
  </>;
}
