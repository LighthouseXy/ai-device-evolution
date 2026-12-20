import type { DecisionBundle, DecisionCandidate } from "@/lib/decision-types";

const zoom = (value: unknown) => typeof value === "string" ? value.match(/(\d+(?:\.\d+)?)\s*倍(?:光学)?长焦/)?.[1] : undefined;
const preferences = ({ input }: DecisionBundle) => [input.intent, input.useCases, input.performancePreference].join(" ");

export function upgradeSummary(decision: DecisionBundle, candidate: DecisionCandidate, current: string) {
  const upgrade = decision.assessment?.upgrade;
  if (!upgrade) return null;
  const facts = upgrade.comparableFacts.filter(row => row.currentDeviceId === upgrade.currentDeviceIds[0] && row.candidateDeviceId === candidate.deviceId);
  const weight = facts.find(row => row.predicate === "weight" && row.unit === "g");
  const diff = weight && typeof weight.currentValue === "number" && typeof weight.candidateValue === "number"
    ? Math.round((weight.currentValue - weight.candidateValue) * 10) / 10 : 0;
  const lens = facts.find(row => row.predicate === "telephoto");
  const before = zoom(lens?.currentValue), after = zoom(lens?.candidateValue);
  const text = preferences(decision);
  const lines: string[] = [];
  if (diff && /轻|便携|portable/.test(text)) lines.push(candidate.model + " 比 " + current + (diff > 0 ? " 轻 " : " 重 ") + Math.abs(diff) + " 克。");
  if (/长焦|拍远/.test(text)) {
    if (before && after && before !== after) {
      lines.push(current + " 的长焦记录为 " + before + " 倍，" + candidate.model + " 为 " + after + " 倍。");
      if (Number(before) > Number(after)) lines.push("常拍远景，建议先用同一场景试拍再决定。");
    } else if (!lens) lines.push("长焦资料还不完整，建议先核对镜头和焦段。");
  }
  if (decision.input.batteryPriority === "high") lines.push("续航还需对照同一使用场景的测试。");
  const headline = upgrade.action === "consider_upgrade" ? "可以考虑换机" : upgrade.action === "keep" ? "建议继续用 " + current : "建议先保留 " + current;
  return { headline, detail: lines.join("") || upgrade.reason };
}

export function shoppingSummary(decision: DecisionBundle) {
  const [first, ...others] = decision.recommendations;
  if (!first) return "";
  const input = decision.input;
  const text = preferences(decision);
  const measures = [
    { field: "weight", unit: "g", label: "重量", enabled: /便携|轻|portable/.test(text) || !!input.maxWeightGrams },
    { field: "batteryCapacity", unit: "mAh", label: "电池容量", enabled: input.batteryPriority === "high" || /续航/.test(text) },
    { field: "screenSize", unit: "英寸", label: "屏幕", enabled: /屏幕|阅读|追剧|screen/.test(text) },
  ];
  for (const {field, unit, label, enabled} of measures) {
    if (!enabled) continue;
    const facts = decision.claims.filter(claim => claim.predicate === field && claim.unit === unit && typeof claim.value === "number"
      && ["reported", "verified"].includes(claim.status) && claim.evidenceIds.some(id => decision.sources.some(source => source.id === id)));
    const value = (row: DecisionCandidate) => facts.find(claim => row.claimIds.includes(claim.id))?.value;
    const start = value(first);
    if (typeof start !== "number") continue;
    for (const other of others) {
      const next = value(other);
      if (typeof next !== "number" || Math.abs(start - next) < (field === "weight" ? 5 : 0.1)) continue;
      return first.model + " 的" + label + "为 " + start + " " + unit + "，" + other.model + " 为 " + next + " " + unit + "。";
    }
  }
  return keyFacts(decision, first).join(" · ") || first.priceText;
}

const names: Record<string, string> = { weight: "重量", configuration: "配置", batteryCapacity: "电池容量", batteryLife: "标称续航",
  chip: "芯片", screenSize: "屏幕", refreshRate: "刷新率", telephoto: "长焦", mainCamera: "主摄", rearCamera: "后置相机", displayType: "屏幕" };

export function keyFacts(decision: DecisionBundle, candidate: DecisionCandidate) {
  const known = decision.claims.filter(claim => candidate.claimIds.includes(claim.id) && ["reported", "verified"].includes(claim.status)
    && claim.evidenceIds.some(id => decision.sources.some(source => source.id === id)));
  const selected = candidate.rationaleClaimIds?.map(id => known.find(claim => claim.id === id)?.predicate) ?? [];
  const text = preferences(decision);
  const fields = [...new Set([...selected, ...(/轻|便携|portable/.test(text) ? ["weight"] : []),
    ...(decision.input.batteryPriority === "high" || /续航/.test(text) ? ["batteryCapacity", "batteryLife"] : []),
    ...(decision.input.minStorageGb ? ["configuration"] : []), "chip", "weight", "screenSize"])];
  return fields.flatMap(field => {
    const claim = known.find(item => item.predicate === field);
    if (!field || !names[field] || !claim || !["number", "string"].includes(typeof claim.value)) return [];
    const value = String(claim.value);
    const short = field === "telephoto" && zoom(value) ? zoom(value) + " 倍" : value.split(/[；，]/)[0];
    if (!short || short.length > 30) return [];
    return [names[field] + " " + short + (claim.unit ?? "")];
  }).slice(0, 3);
}
