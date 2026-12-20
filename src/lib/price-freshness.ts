export const DEFAULT_DECISION_FRESHNESS_POLICY = Object.freeze({ currentDays: 7, usedDays: 3 });

export function isPriceStale(observedAt: string | undefined, kind: "current" | "used", nowMs: number, policy: { currentDays: number; usedDays: number } = DEFAULT_DECISION_FRESHNESS_POLICY) {
  const age = observedAt ? nowMs - Date.parse(observedAt) : NaN;
  const days = kind === "used" ? policy.usedDays : policy.currentDays;
  return !Number.isFinite(age) || age < 0 || age > days * 86400000;
}

export function listingAnchor(storage: string) {
  return "price-" + storage.toLowerCase();
}
