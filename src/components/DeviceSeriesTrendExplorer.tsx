"use client";

import { useState } from "react";
import Link from "next/link";
import type { DeviceCategory } from "@/lib/device-categories";
import { metricValue, trendMetrics, trendPoints, type Metric, type TrendDevice } from "@/lib/trend-series";
import { compareHref } from "@/lib/studio-compare";
import TrendPlot from "./studio/TrendPlot";
import Icon from "./studio/Icon";

export default function DeviceSeriesTrendExplorer({ devices, activeDeviceId, category, group }: {
  devices: TrendDevice[]; activeDeviceId: string; category: DeviceCategory; group: string;
}) {
  const [key, setKey] = useState<Metric["key"]>("screen");
  const [focus, setFocus] = useState(activeDeviceId);
  const options = trendMetrics.filter(item => ["screen","weight","price","ai"].includes(item.key)
    && devices.some(device => device.values[item.key] != null));
  const metric = options.find(option => option.key === key) ?? options[0];
  if (!metric || devices.length < 2) return null;
  const points = trendPoints(devices, metric.key, false);
  const active = points.findIndex(point => point.devices[0]?.id === focus);
  const selected = points[active]?.devices[0] ?? devices[0];
  const current = devices.find(device => device.id === activeDeviceId) ?? devices[0];
  const neighbor = devices[devices.indexOf(current) + 1] ?? devices[devices.indexOf(current) - 1];
  const other = current.id === selected.id ? neighbor : selected;
  const trend = new URLSearchParams({ category, series: group, metric: metric.key });
  return <section className="detail-trend">
    <div className="plot-header"><h2>同系列变化</h2>
      <Link href={"/trends?" + trend} prefetch={false} className="backlink">趋势观察<Icon name="cUp" size={16}/></Link>
    </div>
    <div className="metric-tabs" role="group" aria-label="查看同系列指标">
      {options.map(option => <button key={option.key} aria-pressed={metric === option}
        onClick={() => setKey(option.key)}>{option.short}</button>)}
    </div>
    <div className="plot-value" aria-live="polite">
      <span>{selected.model}</span><strong>{metricValue(selected.values[metric.key], metric)}</strong>
    </div>
    <TrendPlot points={points} metric={metric} active={active} choose={index => setFocus(points[index].devices[0].id)}/>
    <Link className="detail-against" prefetch={false} href={compareHref([current,other], category)}>
      <span>与 {other.model} 对比</span><Icon name="go" size={17}/>
    </Link>
  </section>;
}
