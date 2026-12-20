import { formatCurrency, formatZhNumber } from "./number-format";
import type { FlattenedDevice } from "./devices-db";

export const trendMetrics = [
  { key: "price", label: "首发价", short: "首发价", unit: "元" },
  { key: "weight", label: "机身重量", short: "重量", unit: "g" },
  { key: "screen", label: "屏幕尺寸", short: "屏幕", unit: "英寸" },
  { key: "battery", label: "电池容量", short: "电池", unit: "mAh" },
  { key: "camera", label: "主摄像素", short: "主摄", unit: "MP" },
  { key: "refresh", label: "刷新率", short: "刷新率", unit: "Hz" },
  { key: "ai", label: "AI 能力", short: "AI 能力", unit: "/10" },
] as const;

export type Metric = typeof trendMetrics[number];
export type TrendDevice = {
  id: string; model: string; year: number; values: Partial<Record<Metric["key"], number>>;
};
export type TrendPoint = { year: number; devices: TrendDevice[]; count: number; value: number | null };

export function trendDevice(device: FlattenedDevice): TrendDevice {
  const capacity = device.specs?.batteryCapacity;
  return {
    id: device.id, model: device.model, year: device.releaseYear,
    values: { weight: device.weight, screen: device.screenSize, price: device.launchPrice,
      camera: device.mainCameraMp, ai: device.aiFeatureLevel, refresh: device.refreshRate,
      battery: typeof capacity === "number" ? capacity : undefined },
  };
}

export function metricValue(value: number | null | undefined, metric: Metric) {
  if (value == null) return "待补充";
  if (metric.key === "price") return formatCurrency(value);
  const places = metric.key === "screen" || metric.key === "ai" || !Number.isInteger(value) ? 1 : 0;
  return formatZhNumber(value, places) + (metric.key === "ai" ? "" : " ") + metric.unit;
}

export function metricDelta(from: number, to: number, metric: Metric) {
  const delta = to - from;
  if (Math.abs(delta) < .0001) return "持平";
  return (delta > 0 ? "+" : "−") + metricValue(Math.abs(delta), metric);
}

// 年均值只使用有记录的机型。没有样本的年份也占用时间轴位置。
export function trendPoints(devices: TrendDevice[], key: Metric["key"], annual: boolean): TrendPoint[] {
  if (!devices.length) return [];
  const points: TrendPoint[] = [];
  const years = devices.map(device => device.year);
  for (let year = Math.min(...years); year <= Math.max(...years); year++) {
    const entries = devices.filter(device => device.year === year);
    const rows = annual || !entries.length ? [entries] : entries.map(entry => [entry]);
    for (const group of rows) {
      const values = group.map(item => item.values[key]).filter((value): value is number => Number.isFinite(value));
      const count = values.length;
      points.push({ year, count, devices: group, value: count ? values.reduce((a,b) => a + b, 0) / count : null });
    }
  }
  return points;
}

export function trendGeometry(points: TrendPoint[]) {
  const values = points.flatMap(point => point.value == null ? [] : [point.value]);
  const min = Math.min(...values), max = Math.max(...values);
  const ticks = !values.length ? [] : max === min ? [min] : [max, (max + min) / 2, min];
  const y = (value: number) => max === min ? 50 : 14 + (max - value) / (max - min) * 72;
  const coords = points.map((point, i) => ({
    x: points.length === 1 ? 50 : i * 100 / (points.length - 1),
    y: point.value == null ? null : y(point.value),
  }));
  const path = coords.map((point,i) => point.y == null ? ""
    : (coords[i-1]?.y == null ? "M" : "L") + point.x + " " + point.y).join(" ");
  return { coords, path, ticks: ticks.map(value => ({ value, y: y(value) })) };
}
