export const DEFAULT_DECISION_FRESHNESS_POLICY = Object.freeze({ currentDays: 7, usedDays: 3 });

export function isPriceStale(observedAt: string | undefined, kind: "current" | "used", nowMs: number, policy: { currentDays: number; usedDays: number } = DEFAULT_DECISION_FRESHNESS_POLICY) {
  const age = observedAt ? nowMs - Date.parse(observedAt) : NaN;
  const days = kind === "used" ? policy.usedDays : policy.currentDays;
  return !Number.isFinite(age) || age < 0 || age > days * 86400000;
}

// 候选池内任一报价跨过有效期时，重新排序也可能改变首选。
export function nextPriceChange(offers: readonly { observedAt?: string; originalPriceKind: "current" | "used" | "launch" }[], now: number) {
  let next = Infinity;
  for (const offer of offers) {
    if (offer.originalPriceKind === "launch" || !offer.observedAt) continue;
    const start = Date.parse(offer.observedAt);
    const policy = DEFAULT_DECISION_FRESHNESS_POLICY;
    const days = offer.originalPriceKind === "used" ? policy.usedDays : policy.currentDays;
    const change = start > now ? start : start + days * 86400000 + 1;
    if (change > now) next = Math.min(next, change);
  }
  return Number.isFinite(next) ? next : undefined;
}

export function listingAnchor(storage: string) {
  return "price-" + storage.toLowerCase();
}
