"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import DeviceCatalogFilters from "./DeviceCatalogFilters";
import Icon from "./studio/Icon";
import { LibraryPhoto } from "./studio/StudioImage";
import { categoryLabels } from "@/lib/device-categories";
import { formatMaybeCurrency } from "@/lib/number-format";
import { type CatalogEntry, type CatalogFamily, type getCatalogListing } from "@/lib/catalog-list";
import { useComparisonList } from "@/lib/use-comparison-list";
import { MAX_COMPARISON_DEVICES } from "@/lib/comparison-selection";

type Card = Pick<CatalogEntry, "id" | "category" | "model" | "releaseYear" | "screenSize" | "weight" | "launchPrice" | "image">;
type Listing = Omit<ReturnType<typeof getCatalogListing>, "devices"> & { devices: Card[] };
type Filters = Pick<CatalogFamily, "key" | "label" | "category" | "brand">;

function ComparisonTray({ list }: { list: ReturnType<typeof useComparisonList> }) {
  if (!list.devices.length) return null;
  return <aside className="pick-tray" aria-label="已选对比设备">
    {list.occupied.length > 1 && <select value={list.category} aria-label="切换对比品类"
      onChange={event => list.activate(event.target.value as Card["category"])}>
      {list.occupied.map(key => <option key={key} value={key}>{categoryLabels[key]}</option>)}
    </select>}
    <span aria-live="polite">{list.devices.length === MAX_COMPARISON_DEVICES ? "已选满" : "已选"} {list.devices.length} 台</span>
    <div className="pick-names">{list.devices.map(item =>
      <button key={item.id} onClick={() => list.toggle(list.category, item)} aria-label={"移出 " + item.model}>
        {item.model}<Icon name="close" size={14}/>
      </button>)}</div>
    <button className="reset" onClick={list.clear}>清空</button>
    <Link href={list.href} className="action-primary" prefetch={false}>
      {list.devices.length > 1 ? "开始对比" : "再选一台"}<Icon name="go" size={17}/>
    </Link>
  </aside>;
}

export default function DeviceCatalog({ listing, groups, search }: { listing: Listing; groups: Filters[]; search: string }) {
  const list = useComparisonList();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const { brand, category, series, page, pageCount, devices, total } = listing;
  const filtered = [brand, category, series].some(key => key !== "all");
  function href(q: string, index = 1) {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (brand !== "all") params.set("brand", brand);
    if (category !== "all") params.set("category", category);
    if (series !== "all") params.set("series", series);
    if (index > 1) params.set("page", String(index));
    return "/devices" + (params.size ? "?" + params : "");
  }
  function navigate(path: string) {
    startTransition(() => router.push(path, { scroll: false }));
  }
  return <>
    <div className="inside-title">
      <h1>设备库</h1>
      <form className="lib-search" role="search" action="/devices" onSubmit={event => {
        event.preventDefault();
        navigate(href(String(new FormData(event.currentTarget).get("q") ?? "").trim()));
      }}>
        <Icon name="find" size={19}/>
        <input key={search} type="search" name="q" id="catalog-search" defaultValue={search} autoComplete="off"
          placeholder="搜索型号、品牌或系列" aria-label="搜索型号、品牌或系列"
          onChange={event => { if (search && !event.target.value) navigate(href("")); }}/>
        <button aria-label="搜索设备" type="submit"><Icon name="go" size={19}/></button>
      </form>
    </div>
    <div className="filter-line">
      <DeviceCatalogFilters path="/devices" groups={groups} brand={brand} category={category} series={series}
        allowAll params={search ? { q: search } : {}} onNavigate={navigate} />
      <div className="lib-total">
        {filtered && <button className="reset" onClick={() => navigate("/devices" + (search ? "?" + new URLSearchParams({q:search}) : ""))}>重置筛选</button>}
        <span role="status">{pending ? "正在更新…" : total.toLocaleString("zh-CN") + " 款"}</span>
      </div>
    </div>
    <section id="device-catalog-results" aria-label="设备列表" aria-busy={pending}>
      {total > 0 ? <form className="lib-grid" action={data => {
        const id = data.get("model");
        const device = devices.find(item => item.id === id);
        if (device) list.toggle(device.category, device);
      }}>
        {devices.map((device, index) => {
          const added = list.contains(device.category, device.id);
          const blocked = !added && list.full(device.category);
          return <article className="lib-device" key={device.id}>
            <Link href={"/devices/" + device.id} prefetch={index < 2 ? null : false}
              onFocus={() => router.prefetch("/devices/" + device.id)}
              onPointerEnter={event => {
                if (event.pointerType === "mouse") router.prefetch("/devices/" + device.id);
              }}>
              <LibraryPhoto image={device.image} category={device.category} alt={device.model} priority={index < 4}/>
              <h2>{device.model}</h2>
              <span className="lib-facts">{[
                device.screenSize && device.screenSize + " 英寸", device.weight && device.weight + " g",
                !device.weight && !device.model.includes(String(device.releaseYear)) && device.releaseYear + " 年",
              ].filter(Boolean).join(" · ")}</span>
              {device.launchPrice != null && <span className="lib-price">首发 {formatMaybeCurrency(device.launchPrice)}</span>}
            </Link>
            <button className="lib-add" disabled={blocked} aria-pressed={added}
              aria-label={(added ? "移出对比 " : blocked ? "清单已满 " : "加入对比 ") + device.model}
              title={blocked ? "每组最多 " + MAX_COMPARISON_DEVICES + " 台" : added ? "移出对比" : "加入对比"}
              type="submit" name="model" value={device.id}>
              <Icon name={added ? "check" : "plus"} size={19}/>
            </button>
          </article>;
        })}
      </form> : <div className="lib-empty"><h2>没有符合条件的设备</h2>
        <p>{filtered ? "试试减少筛选条件，或换个关键词。" : "试试输入品牌或更短的型号。"}</p>
        <Link href="/devices" prefetch={false} className="action-quiet">查看全部设备</Link>
      </div>}
      {pageCount > 1 && <div className="lib-pager" role="navigation" aria-label="设备库分页">
        {page > 1 && <Link href={href(search, page - 1)} prefetch={false}><Icon name="back" size={17}/>上一页</Link>}
        <span>第 {page} / {pageCount} 页</span>
        {page < pageCount && <Link href={href(search, page + 1)} prefetch={false}>下一页<Icon name="go" size={17}/></Link>}
      </div>}
    </section>
    <ComparisonTray list={list}/>
  </>;
}
