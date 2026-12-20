"use client";

import { metricValue, trendGeometry, type Metric, type TrendPoint } from "@/lib/trend-series";

const number = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });

export default function TrendPlot({ points, metric, active, choose }: {
  points: TrendPoint[]; metric: Metric; active: number; choose: (index: number) => void;
}) {
  const { ticks, path, coords } = trendGeometry(points);
  const step = Math.max(1, Math.ceil((points.length - 1) / 4));
  return <div className="trend-plot" role="group" aria-label={metric.label + "变化图，单位" + metric.unit}>
    {ticks.map(tick => <span className="plot-rule" key={tick.y} style={{top: tick.y + "%"}}>
      <span>{number.format(tick.value)}</span>
    </span>)}
    <svg viewBox="0 0 100 100" width="100%" height="100%" preserveAspectRatio="none" aria-hidden="true">
      <path d={path} fill="none" stroke="var(--green)" strokeWidth="2.4" vectorEffect="non-scaling-stroke" strokeLinejoin="round"/>
    </svg>
    {points.map((point,i) => {
      const {x, y} = coords[i];
      const label = point.year + " 年，" + (point.devices.length === 1 ? point.devices[0].model : point.count + " 款有记录");
      const end = i === points.length - 1;
      const tick = end || (point.year !== points[i-1]?.year && i % step === 0 && points.length - 1 - i >= Math.ceil(step / 2));
      return <div key={i} className={"plot-point" + (i === active ? " highlighted" : "")} style={{ left: x + "%" }}>
        {y == null ? <span className="plot-gap" aria-label={point.year + " 年暂无数据"}>–</span>
          : <button type="button" style={{ top: y + "%", width: "min(42px, " + (100 / Math.max(1, points.length - 1)) + "cqi)" }}
            aria-pressed={i === active} aria-label={label + "，" + metricValue(point.value, metric)}
            onClick={() => choose(i)} onFocus={() => choose(i)}><i/></button>}
        {tick && <span className="plot-year">{point.year}</span>}
      </div>;
    })}
  </div>;
}
