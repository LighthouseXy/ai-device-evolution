"use client";

import Link from "next/link";
import { useState } from "react";
import DeviceCatalogFilters from "../DeviceCatalogFilters";
import { compareHref, seriesHref, type SeriesItem } from "@/lib/studio-compare";
import type { DeviceCategory } from "@/lib/device-categories";
import { metricDelta, metricValue, trendMetrics, trendPoints, type TrendDevice } from "@/lib/trend-series";
import Icon from "./Icon";
import TrendPlot from "./TrendPlot";

export default function SeriesHistory({ groups, brand, category, series, devices, initialMetric }: {
  groups: SeriesItem[]; brand: string; category: DeviceCategory; series: string; devices: TrendDevice[]; initialMetric: string;
}) {
  const [key, setKey] = useState(initialMetric);
  const [year, setYear] = useState<number>();
  const [pair, setPair] = useState<string[]>([]);
  const group = groups.find(item => item.key === series);
  const options = trendMetrics.filter(item => devices.some(device => device.values[item.key] != null));
  const metric = options.find(item => item.key === key) ?? options[0] ?? trendMetrics[0];
  const points = trendPoints(devices, metric.key, true);
  const first = points[0], last = points.at(-1);
  const valid = points.filter(point => point.value !== null);
  const active = valid.find(point => point.year === year) ?? valid.at(-1);
  const max = valid.reduce((prev,next) => !prev || next.value! > prev.value! ? next : prev, valid[0]);
  const title = group?.label ?? "设备系列";
  const items = pair.flatMap(id => devices.filter(item => item.id === id));
  const delta = first?.value == null || last?.value == null || first === last
    ? "待补充" : metricDelta(first.value, last.value, metric);
  const change = (next: string) => {
    setKey(next);
    const url = new URL(window.location.href);
    url.searchParams.set("metric", next);
    window.history.replaceState(null, "", url.pathname + url.search);
  };
  const select = (id: string) => setPair(previous => previous.includes(id)
    ? previous.filter(item => item !== id) : previous.length < 2 ? [...previous, id] : previous);
  const comparison = items.length ? compareHref(items, category) : group && seriesHref(group, "all");
  return <>
    <div className="inside-title">
      <h1>趋势观察</h1>
      <div className="filter-line">
        <DeviceCatalogFilters path="/trends" groups={groups} brand={brand} category={category}
          series={series} params={{ metric: metric.key }}/>
      </div>
    </div>
    {active ? <section className="history-chart">
      <div className="plot-header">
        <h2>{title}</h2>
        <div className="metric-tabs" role="group" aria-label="切换指标">
          {options.map(item => <button key={item.key} aria-pressed={metric === item} onClick={() => change(item.key)}>{item.short}</button>)}
        </div>
      </div>
      <div className="history-chart-body">
        <div className="history-summary" aria-live="polite">
          <span>{active.year} 年 · <span>{metric.label}</span></span>
          <strong>{metricValue(active.value,metric)}</strong>
          <span>{active.devices.length === 1 ? active.devices[0].model : active.count + "/" + active.devices.length + " 款有记录，取均值"}</span>
          <div className="summary-lines">
            <div><span>{first.year}–{last?.year} 变化</span><b>{delta}</b></div>
            <div><span>最高值 · {max.year}</span><b>{metricValue(max.value,metric)}</b></div>
          </div>
        </div>
        <TrendPlot points={points} metric={metric} active={points.indexOf(active)} choose={index => setYear(points[index].year)}/>
      </div>
    </section> : <p role="status">该系列的数值资料待补充。</p>}

    <form className="history-data" action={data => {
      const id = data.get("model");
      if (typeof id === "string" && devices.some(item => item.id === id)) select(id);
    }}>
      <div className="plot-header">
        <h2>历代机型</h2>
        {comparison && <Link href={comparison} prefetch={false} className={items.length === 2 ? "action-primary" : "action-quiet"}>
          {items.length === 2 ? "对比这两款" : items.length ? "再选一款" : "对比历代"}<Icon name="go" size={16}/>
        </Link>}
      </div>
      {items.length > 0 && <div className="history-choices" role="status">
        <span>{items.map(item => item.model).join(" · ")}</span>
        <button type="button" className="reset" onClick={() => setPair([])}>清空</button>
      </div>}
      <div className="history-row history-labels"><span>年份</span><span>型号</span><span>{metric.label}</span><span>对比</span></div>
      {points.slice().reverse().map(point =>
        <div key={point.year} className={"history-year" + (point === active ? " selected-year" : "")}>
          {point.devices.length > 0 ? point.devices.map((device,index) => (
            <div className="history-row" key={device.id}>
              <span>{index === 0 && point.year}</span>
              <Link href={"/devices/" + device.id} prefetch={false}>{device.model}<Icon name="cUp" size={14}/></Link>
              <span>{metricValue(device.values[metric.key],metric)}</span>
              <button aria-pressed={pair.includes(device.id)} disabled={pair.length === 2 && !pair.includes(device.id)}
                type="submit" name="model" value={device.id}
                aria-label={(pair.includes(device.id) ? "取消对比 " : "选择对比 ") + device.model}>
                <Icon name={pair.includes(device.id) ? "check" : "plus"} size={17}/>
              </button>
            </div>)) : <div className="history-row"><span>{point.year}</span><span>暂无记录</span></div>}
        </div>)}
    </form>
  </>;
}
