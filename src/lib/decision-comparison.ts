import type { DecisionBundle } from "@/lib/decision-types";

export type DecisionComparisonValue = {
  deviceId: string;
  model: string;
  value: string | null;
  unit?: string;
  status: "verified" | "reported" | "unknown";
  sourceIds: string[];
};
export type DecisionComparisonDifference = {
  key: string;
  label: string;
  values: DecisionComparisonValue[];
  note?: string;
};

export const MAX_COMPARISON_DEVICES = 20;
const FIELDS = [
  { key: "chip", label: "芯片", predicates: ["chip"] },
  { key: "weight", label: "重量", predicates: ["weight"] },
  { key: "port", label: "接口", predicates: ["port"] },
  { key: "storage", label: "存储选项", predicates: ["storage"], note: "存储选项来自型号目录，各报价对应的配置另列。" },
  { key: "memory", label: "内存选项", predicates: ["memory"], note: "内存选项来自型号目录，各报价对应的配置另列。" },
  { key: "refreshRate", label: "刷新率", predicates: ["refreshRate"] },
  { key: "screenSize", label: "屏幕尺寸", predicates: ["screenSize"] },
  { key: "resolution", label: "屏幕分辨率", predicates: ["resolution"] },
  { key: "displayType", label: "屏幕类型", predicates: ["displayType"] },
  { key: "display", label: "屏幕", predicates: ["display"] },
  { key: "screen", label: "屏幕参数", predicates: ["screen"] },
  { key: "configuration", label: "配置选项", predicates: ["configuration"] },
] as const;

const SUPPORTED = new Set(["verified", "reported"]);
const formatValue = (value: unknown) => typeof value === "string" || typeof value === "number" ? String(value) : null;

/** Projects only sourced, allow-listed claims; missing facts stay explicitly unknown. */
export function buildDecisionComparison(decision: DecisionBundle, selectedIds: string[], models?: Map<string, string>): DecisionComparisonDifference[] {
  const selected = [...new Set(selectedIds)].slice(0, MAX_COMPARISON_DEVICES).flatMap(rawId => {
    const variants = decision.variants.filter(item => item.legacyIds.includes(rawId));
    const preferred = [...decision.recommendations, ...decision.candidates].find(candidate => variants.some(item => item.id === candidate.variantId));
    const variant = variants.find(item => item.id === preferred?.variantId) ?? variants[0];
    if (!variant) return [];
    const candidate = decision.candidates.find(item => item.variantId === variant.id);
    const deviceClaim = decision.claims.find(claim => claim.subject.type === "device" && claim.rawDeviceId === rawId);
    const model = models?.get(rawId) ?? candidate?.model ?? (typeof deviceClaim?.scope?.model === "string" ? deviceClaim.scope.model : rawId);
    return [{ rawId, variantId: variant.id, deviceId: variant.deviceId, model, variantExact: variant.identityStatus === "exact" }];
  });
  if (selected.length < 2) return [];

  const differences: DecisionComparisonDifference[] = [];
  const sourceIds = new Set(decision.sources.map(source => source.id));
  for (const field of FIELDS) {
    const values: DecisionComparisonValue[] = selected.map(item => {
      const claims = decision.claims.filter(claim => claim.predicate && field.predicates.includes(claim.predicate as never)
        && (field.key === "configuration"
          ? claim.subject.type === "variant" && claim.subject.id === item.variantId && claim.rawDeviceId === item.rawId
          : claim.subject.type === "device" && claim.subject.id === item.deviceId && claim.rawDeviceId === item.rawId)
        && SUPPORTED.has(claim.status) && claim.evidenceIds.some(id => sourceIds.has(id)) && formatValue(claim.value) !== null);
      const claim = claims.sort((a, b) => (a.status === "verified" ? 0 : 1) - (b.status === "verified" ? 0 : 1))[0];
      return claim ? { deviceId: item.rawId, model: item.model, value: formatValue(claim.value), ...(claim.unit ? { unit: claim.unit } : {}), status: claim.status as "verified" | "reported", sourceIds: claim.evidenceIds.filter(id => sourceIds.has(id)).slice(0, 3) }
        : { deviceId: item.rawId, model: item.model, value: null, status: "unknown", sourceIds: [] };
    });
    const distinct = new Set(values.map(item => item.value === null ? "<unknown>" : `${item.value}\u0000${item.unit ?? ""}`));
    if (distinct.size < 2) continue;
    differences.push({ key: field.key, label: field.label, values,
      ...(field.key === "configuration" ? { note: "各机型列出一个有来源的配置示例。" } : "note" in field ? { note: field.note } : {}) });
  }
  return differences.slice(0, 4);
}

export function formatDecisionComparisonFacts(differences: DecisionComparisonDifference[]): string[] {
  return differences.map(field => `${field.label}：${field.values.map(item => `${item.model} ${item.value === null ? "未知" : `${item.value}${item.unit ?? ""}`}`).join("；")}`);
}
