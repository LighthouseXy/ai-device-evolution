import appleData from "@/data/apple-store-observations.json";
import history from "@/data/store-price-history.json";
import type { PriceField } from "@/lib/devices-db";

export type StoreObservation = {
  deviceId: string; model: string; color: string; storage: string; ram?: string;
  value: number; sourceUrl: string; observedAt: string; sourceName?: string;
  condition?: string; sourceSnapshotHash?: string;
};

const observations: StoreObservation[] = [...appleData, ...history];

export { DEFAULT_DECISION_FRESHNESS_POLICY, isPriceStale } from "./price-freshness";

const batches = [...new Set(observations.map(row => Date.parse(row.observedAt)))].sort((a, b) => a - b);
export function priceBatchAt(nowMs: number) {
  let low = 0, high = batches.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (batches[middle] <= nowMs) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function storePrice(row: StoreObservation): PriceField {
  const configuration = [row.color, row.ram && row.ram + " 运行内存", row.storage + " 存储", "国行"].filter(Boolean).join("，");
  return {
    value: row.value, unit: "CNY", market: "中国大陆", priceType: "current",
    sourceName: row.sourceName ?? "Apple 中国大陆在线商店", sourceUrl: row.sourceUrl, sourceType: "official",
    configuration, condition: row.condition ?? "全新，Apple 中国大陆官方配置价，不含折抵换购或 AppleCare+",
    observedAt: row.observedAt, availableFrom: row.observedAt, verifiedAt: row.observedAt,
    ...(row.sourceSnapshotHash ? { sourceSnapshotHash: row.sourceSnapshotHash, fetchedAt: row.observedAt } : {}),
    evidenceKind: "summary", confidence: 1,
    summaryText: [row.model, row.ram, row.storage, row.color, "RMB " + row.value].filter(Boolean).join(" "),
  };
}

const byDevice = new Map<string, PriceField[]>();
for (const row of observations) {
  const list = byDevice.get(row.deviceId) ?? [];
  list.push(storePrice(row));
  byDevice.set(row.deviceId, list);
}

export function storePrices(deviceId: string) {
  return byDevice.get(deviceId) ?? [];
}
