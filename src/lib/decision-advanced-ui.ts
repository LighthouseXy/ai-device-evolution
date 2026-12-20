import type { DeviceAdvisorInput } from "@/lib/device-advisor-types";
export type AdvancedField = "budget" | "minStorageGb" | "maxWeightGrams";
export function singleConditionPatch(input: DeviceAdvisorInput, field: AdvancedField, text: string): Partial<DeviceAdvisorInput> | null {
  if (!text.trim()) return null;
  const value = Number(text);
  if (!Number.isFinite(value) || (field === "budget" ? value < 0 : value <= 0) || value > 1_000_000 || !Number.isInteger(value)) return null;
  if (field === "budget") {
    const current = typeof input.budget === "object" ? input.budget : undefined;
    if (current?.min !== undefined && value < current.min) return null;
    return { budget: { ...(current ?? {}), max: value, currency: "CNY" } };
  }
  return { [field]: value };
}
export function advancedReceiptMatches(value: { decisionId?: string; revision?: number; snapshotId?: string }, base: { decisionId: string; intentRevision: number; snapshotId: string }) {
  return value.decisionId === base.decisionId && value.revision === base.intentRevision && value.snapshotId === base.snapshotId;
}

export function conditionChangesForDisplay(
  base: Pick<import("@/lib/decision-types").DecisionBundle, "candidates">,
  result: Pick<import("@/lib/decision-advanced").WhatIfResult, "decision" | "changedConstraints">,
  field: AdvancedField,
) {
  const key = field === "minStorageGb" ? "storage" : field === "maxWeightGrams" ? "weight" : "budget";
  const ids = new Set([...base.candidates, ...result.decision.candidates].map(row => row.deviceId));
  return result.changedConstraints.filter(row => row.key === key && ids.has(row.deviceId));
}
