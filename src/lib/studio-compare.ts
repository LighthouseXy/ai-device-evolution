import type { DeviceCategory } from "./device-categories";
import { MAX_COMPARISON_DEVICES } from "./comparison-selection";

export type StudioChoice = {
  id: string; model: string; category: DeviceCategory; brand: string; year: number;
  summary: string; image?: string; original?: string;
};
export type ComparisonItem = { id: string; storage?: string; color?: string };
export type StudioQuote = {
  kind: "current" | "used"; amount: string; configuration: string; observed?: string;
  terms: string; source?: string; storage?: string; memory?: string; stale: boolean; matches: boolean; available: boolean;
};
export type StudioDevice = StudioChoice & ComparisonItem & {
  tone: string; colors: string[]; capacities: string[]; market: string;
  launch: string; starting: boolean; launchDetails: string; quotes: StudioQuote[];
  dimensions?: number[]; weight?: number; video?: number; zoom?: number;
  series: string;
};
export type Evidence = { url: string; date?: string; official?: boolean; detail?: string };
export type StudioRow = {
  key: string; label: string; values: string[]; evidence?: (Evidence | null)[];
};
export type StudioSection = { id: string; title: string; short: string; rows: StudioRow[]; note?: string };
export type SeriesItem = { key: string; label: string; brand: string; category: DeviceCategory };
export type ComparisonView = {
  devices: StudioDevice[]; sections: StudioSection[]; category: DeviceCategory; diff: boolean;
  series?: SeriesItem; options: SeriesItem[]; range: "all" | "recent3" | "recent5";
  suggestions: StudioChoice[]; right: number; secondOnly: boolean; notice?: string;
};

export function capacityLabel(value?: string) {
  return value?.replace(/(\d)(GB|TB)/gi, "$1 $2") || "";
}

export function compareHref(items: ComparisonItem[], category: DeviceCategory, diff = false, right = 1, secondOnly = false) {
  const params = new URLSearchParams({ mode: "cross", category });
  if (!items.length) params.set("start", "1");
  items.slice(0, MAX_COMPARISON_DEVICES).forEach(({ id, color, storage }, index) => {
    const n = secondOnly && items.length === 1 ? 2 : index + 1;
    params.set("device" + n, id);
    if (color) params.set("color" + n, color);
    if (storage) params.set("storage" + n, storage);
  });
  if (diff) params.set("diff", "1");
  if (right > 1 && right < items.length) params.set("right", String(right + 1));
  return "/compare?" + params;
}

export function seriesHref(series: SeriesItem, range: ComparisonView["range"], diff = false, right = 1) {
  const params = new URLSearchParams({ mode: "same", brand: series.brand, category: series.category, series: series.key, window: range });
  if (diff) params.set("diff","1");
  if (right > 1) params.set("right", String(right + 1));
  return "/compare?" + params;
}

export function colorTone(color: string) {
  const tones: Record<string, string> = {
    "天蓝色": "#b7d1e6", "星宇橙色": "#ee7a28", "鼠尾草绿色": "#b5c4b3", "深蓝色": "#454e68",
    "沙漠色钛金属": "#c2aa91", "原色钛金属": "#9c9b96", "暗紫色": "#756b81",
    "银": "#d4d5d5", "白": "#efefe9", "金": "#e7d6b9", "黑": "#373a40", "灰": "#939591",
    "橙": "#e9833b", "蓝": "#a6bfd4", "粉": "#e9bfc9", "绿": "#8fab8b", "紫": "#ada4c7", "红": "#b54448", "黄": "#e9cf8e",
  };
  return Object.entries(tones).find(([key]) => color.includes(key))?.[1] ?? "#a2aca7";
}
