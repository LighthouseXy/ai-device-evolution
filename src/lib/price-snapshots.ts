import storeData from "@/data/apple-store-observations.json";
import type { PriceField } from "@/lib/devices-db";

const observations: Array<{ deviceId: string; model: string; color: string; storage: string; value: number; sourceUrl: string; observedAt: string }> = storeData;

export const DEFAULT_DECISION_FRESHNESS_POLICY = Object.freeze({ currentDays: 7, usedDays: 3 });

export function isPriceStale(observedAt: string | undefined, kind: "current" | "used", nowMs: number, policy: { currentDays: number; usedDays: number } = DEFAULT_DECISION_FRESHNESS_POLICY) {
  const age = observedAt ? nowMs - Date.parse(observedAt) : NaN;
  const days = kind === "used" ? policy.usedDays : policy.currentDays;
  return !Number.isFinite(age) || age < 0 || age > days * 86400000;
}

const batches = [...new Set(observations.map(row => Date.parse(row.observedAt)))].sort((a, b) => a - b);
export function priceBatchAt(nowMs: number) {
  return batches.filter(time => time <= nowMs).length;
}

export function appleStorePrices(deviceId: string): PriceField[] {
  return observations.filter(row => row.deviceId === deviceId).map(row => ({
    value: row.value, unit: "CNY", market: "中国大陆", priceType: "current",
    sourceName: "Apple 中国大陆在线商店", sourceUrl: row.sourceUrl, sourceType: "official",
    configuration: [row.color, row.storage + " 存储", "国行"].join("，"),
    condition: "全新，Apple 中国大陆官方配置价，不含折抵换购或 AppleCare+", observedAt: row.observedAt, availableFrom: row.observedAt, verifiedAt: row.observedAt,
    evidenceKind: "summary", confidence: 1,
    summaryText: [row.model, row.storage, row.color, "RMB " + row.value].join(" "),
  }));
}
