import { isPriceStale, listingAnchor } from "./price-freshness";
import { normalizeSearch, type CatalogEntry } from "./catalog-list";
import { categoryLabels, type DeviceCategory } from "./device-categories";
import { createSearchResolver, type SearchIntent } from "./search-intent";
import type { AdvisorHandoff } from "./advisor-handoff";
import { compareHref } from "./studio-compare";

type SearchDevice = CatalogEntry & {
  fields: string[]; refresh?: number; battery?: number;
  prices?: Array<{ storage: string; memory: string | null; value: number; date: string }>;
};
type Series = { key: string; label: string; category: DeviceCategory; brand: string; metrics: string[] };
export type SearchIndex = { items: SearchDevice[]; groups: Series[] };
type Metric = NonNullable<SearchIntent["metric"]>;
type Action = { label: string; detail: string; type: "device" | "compare" | "advisor" | "trend" | "catalog" };
export type SearchAction = Action & ({ href: string } | { task: AdvisorHandoff } | { catalog: true });
export type SearchResult = { actions: SearchAction[]; choose: boolean; hint?: string };

const fields: Record<Metric, [string, ...string[]]> = {
  weight: ["重量", "weight"], screen: ["屏幕尺寸", "screenSize"], refresh: ["刷新率", "refreshRate"],
  battery: ["电池容量", "batteryCapacity", "batteryCapacityDetails", "batteryLife"],
  camera: ["相机", "mainCamera", "rearCamera", "frontCamera"], chip: ["芯片", "chip", "cpu"],
  storage: ["存储", "storage"], size: ["尺寸", "dimensions", "caseSize"],
  price: ["报价记录"], launch: ["首发价"], date: ["发布信息"],
};
export const searchableFields = new Set(Object.values(fields).flatMap(row => row.slice(1)));

function deviceAction(item: SearchDevice, metric?: Metric, query = "", intent?: SearchIntent, now = Date.now()): SearchAction {
  const href = "/devices/" + item.id;
  const summary = item.releaseYear + " 年 · " + categoryLabels[item.category];
  if (!metric) return { type: "device", label: item.model, detail: summary, href };
  if (metric === "price") {
    const { storageGB, memoryGB } = intent ?? {};
    const size = storageGB && (storageGB >= 1024 ? (storageGB / 1024) + "TB" : storageGB + "GB");
    const quote = item.prices?.find(p => (!size || p.storage === size) && (!memoryGB || p.memory === memoryGB + "GB")
      && !isPriceStale(p.date, "current", now));
    const detail = quote ? (memoryGB ? memoryGB + "GB+" : "") + quote.storage + " 标价 ¥" + quote.value.toLocaleString("zh-CN") :
      memoryGB ? "该配置标价待核实" : size ? size + " 官方标价待核实" : "报价记录";
    return { type: "device", label: item.model, detail, href: href + "#" + (quote ? listingAnchor(quote.storage) : "prices") };
  }
  const [label, ...keys] = fields[metric];
  const endurance = metric === "battery" && /续航/.test(query);
  if (endurance) keys.unshift("batteryLife");
  const field = keys.find(key => item.fields.includes(key));
  const anchor = metric === "launch" ? "launch" : metric === "date" ? "release"
    : field ? "spec-" + field : "specs";
  const value = metric === "weight" && item.weight ? item.weight + " g"
    : metric === "screen" && item.screenSize ? item.screenSize + " 英寸"
    : metric === "refresh" && item.refresh ? item.refresh + " Hz"
    : metric === "battery" && !endurance && item.battery ? item.battery + " mAh"
    : metric === "launch" && item.launchPrice ? "¥" + item.launchPrice.toLocaleString("zh-CN")
    : metric === "date" ? item.releaseDate || item.releaseYear + " 年"
    : metric === "chip" && item.chip && item.chip.length <= 28 ? item.chip : undefined;
  const name = endurance || field === "batteryLife" ? "续航" : label;
  return { type: "device", label: item.model, detail: value ? name + " · " + value :
    "查看" + (field ? name : "详细参数"), href: href + "#" + anchor };
}

function trendActions(query: string, result: SearchIntent, model: SearchDevice | undefined, groups: Series[]): SearchAction[] {
  const key = normalizeSearch(query.replace(/苹果手机/g, "iPhone").replace(/历代|趋势|变化史?|演变|逐年|系列|的|屏幕尺寸|重量|机身|多重|刷新率|电池容量|电池|屏幕|主摄像素|像素|首发价|价格|trend/gi, "").trim());
  const series = model ? groups.filter(group => group.key === model.series)
    : groups.filter(group => key && normalizeSearch(group.label.replace(/系列/g, "")).includes(key));
  const best = series.filter(group => normalizeSearch(group.label.replace(/系列/g, "")) === key);
  const metric = result.metric === "launch" ? "price" : result.metric;
  return (best.length ? best : series).slice(0, 4).map(group => {
    const params = new URLSearchParams({ category: group.category, brand: group.brand, series: group.key });
    if (metric && group.metrics.includes(metric)) params.set("metric", metric);
    const detail = metric && params.has("metric") ? metric === "price" ? "首发价趋势" : fields[metric][0] + "趋势" : "查看历代趋势";
    return { type: "trend", label: group.label, detail, href: "/trends?" + params };
  });
}

export function buildSearch(index: SearchIndex) {
  const resolve = createSearchResolver(index.items);
  const byId = new Map(index.items.map(item => [item.id, item]));
  const lookup = (ids: string[]) => ids.flatMap(id => byId.get(id) ?? []);
  return (query: string, category: DeviceCategory = "phone", now = Date.now()): SearchResult => {
    const result = resolve(query);
    const models = lookup(result.ids);
    const [first, second] = models;
    const kind = result.kind;
    const actions: SearchAction[] = [];
    if (kind === "buy" || kind === "upgrade") {
      const { budgetMin, budgetMax, storageGB, memoryGB } = result;
      const task: AdvisorHandoff = {
        intent: kind, query, category: result.category ?? first?.category ?? category,
        currentId: kind === "upgrade" ? first?.id : undefined, items: [], onlySelected: false,
        search: { budgetMin, budgetMax, storageGB, memoryGB },
      };
      const budget = budgetMax ? (budgetMin ? budgetMin + "–" + budgetMax + " 元" : budgetMax + " 元以内") :
        budgetMin ? budgetMin + " 元起" : "";
      const detail = [kind === "upgrade" && first ? first.model : categoryLabels[task.category as DeviceCategory],
        budget, memoryGB && memoryGB + " GB 内存", storageGB && storageGB + " GB"].filter(Boolean).join(" · ");
      return { actions: [{ type: "advisor", label: kind === "buy" ? "按需求选购" : "评估换机", detail, task }], choose: false };
    }
    if (kind === "compare" && first && second && first.category === second.category) {
      actions.push({ type: "compare", label: first.model + " 与 " + second.model, detail: "对比差异",
        href: compareHref(models.map(({ id }) => ({ id })), first.category, true) });
    }
    if (kind === "trend") {
      actions.push(...trendActions(query, result, first, index.groups));
      if (!actions.length) actions.push({ type: "trend", label: "查看全部趋势", detail: "选择设备系列", href: "/trends" });
    }
    const suggestions = lookup(result.suggestions);
    const ambiguous = kind === "catalog" && result.metric && !first && suggestions.length;
    const compareMismatch = kind === "compare" && !actions.length;
    const partialPair = kind === "catalog" && /对比|比较|与|和|还是|(?<!magic )\bvs\b/i.test(query) && suggestions.length;
    if (kind === "spec" && first) {
      actions.push(result.metric ? deviceAction(first, result.metric, query, result, now) :
        { ...deviceAction(first), detail: "查看详细参数", href: "/devices/" + first.id + "#specs" });
    } else if (kind === "catalog" && first && result.storageGB && !partialPair) {
      return { actions: [deviceAction(first, "price", query, result, now)], choose: false };
    } else if (kind !== "trend") {
      for (const item of suggestions.slice(0, 4)) actions.push(deviceAction(item, ambiguous ? result.metric : undefined, query, result, now));
    }
    const choose = Boolean(ambiguous || compareMismatch || partialPair || (kind === "trend" && actions.length > 1));
    if (kind === "catalog" && !choose) actions.push({ type: "catalog", label: "在设备库搜索", detail: query, catalog: true });
    return { actions, choose, hint: compareMismatch ? "不同品类可分别查看" : partialPair ? "请补全两个型号" : choose ? "请选择具体型号或系列" : undefined };
  };
}
