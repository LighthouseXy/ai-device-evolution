import { preferenceFields, widthMm } from "@/lib/decision-preferences";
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
  if (decision.preference?.topics.includes("portable")) {
    const dimensions = facts.find(row => row.predicate === "dimensions");
    const unit = (index: number) => upgrade && decision.assessment?.evidence.claims.find(c => c.id === dimensions?.claimIds[index])?.unit;
    const oldWidth = widthMm(dimensions?.currentValue, unit(0)), newWidth = widthMm(dimensions?.candidateValue, unit(1));
    if (oldWidth && newWidth) {
      lines.push(oldWidth === newWidth ? "两款机身同宽，都是 " + oldWidth + " 毫米。" :
        "机身宽度从 " + oldWidth + " 毫米变为 " + newWidth + " 毫米。");
    }
  }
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
  const comparisons = measures.flatMap(({field, unit, label, enabled}) => {
    if (!enabled) return [];
    const facts = decision.claims.filter(claim => claim.predicate === field && claim.unit === unit && typeof claim.value === "number"
      && ["reported", "verified"].includes(claim.status) && claim.evidenceIds.some(id => decision.sources.some(source => source.id === id)));
    const value = (row: DecisionCandidate) => facts.find(claim => row.claimIds.includes(claim.id))?.value;
    const start = value(first);
    if (typeof start !== "number") return [];
    return others.flatMap(other => {
      const next = value(other);
      return typeof next === "number" ? [{ field, unit, label, start, next, other }] : [];
    });
  });
  const priority = decision.preference?.primary;
  const priceOption = others.find(row => lowerPrice(decision, row));
  const saving = priceOption ? lowerPrice(decision, priceOption) : "";
  const priceNote = priceOption ? priceOption.model + " 的" + saving + "。" : "";
  if (priority === "camera") {
    const recorded = first.utility.basis;
    switch (decision.preference?.cameraUse) {
      case "action": return recorded.some(item => item.includes("对焦"))
        ? "这款有自动对焦记录。常拍孩子或宠物，建议对照室内运动样张，检查对焦成功率和拖影。"
        : "抓拍资料不足。建议先对照室内运动样张，检查对焦成功率和拖影。";
      case "zoom": return recorded.some(item => item.includes("长焦"))
        ? "这款有长焦记录。拍演唱会还要核对光学焦段和暗光远摄样张。"
        : "当前长焦资料不足，先确认镜头和焦段再选。";
      case "night": return "夜拍优先核对防抖和暗光样张，尤其关注人物移动时的清晰度。";
      case "video": return "拍视频优先核对录制规格，长时间录制还需确认发热和防抖表现。";
      case "portrait": return "优先核对主摄与人像焦段，建议用同场景样张比较肤色和虚化。";
      default: {
        const lens = (row: DecisionCandidate) => row.utility.basis.some(item => item.includes("长焦"));
        if (priceOption && lens(first) && lens(priceOption)) {
          return first.model + " 和 " + priceOption.model + " 都有长焦记录，后者" + saving + "。建议对照同场景样张再决定。";
        }
        return (lens(first) ? "这款有长焦功能记录。" : "") + "按拍照需求优先核对主摄和镜头配置，画质还需对照同场景样张。";
      }
    }
  }
  if (priority === "performance" && decision.preference?.gaming) {
    const hz = first.utility.basis.find(item => item.endsWith(" Hz"));
    const same = hz && priceOption?.utility.basis.includes(hz);
    return (same && priceOption ? priceOption.model + " 的" + hz + "，与首选相同，" + saving + "。"
      : priceNote) + "持续帧率、发热和功耗还需对照同一游戏的实测。";
  }
  if (priority === "battery") {
    return "优先核对电池与标称续航。实际使用时长还需要相同亮度和使用场景的测试。";
  }
  for (const weight of comparisons.filter(row => row.field === "weight")) {
    const battery = comparisons.find(row => row.other === weight.other && row.field === "batteryCapacity" && row.start !== row.next);
    if (!battery) continue;
    const pair = first.model + " 和 " + weight.other.model;
    const diff = Math.round(Math.abs(weight.start - weight.next) * 10) / 10;
    const size = diff === 0 ? pair + " 重量相同" : diff < 5 ? pair + " 只差 " + diff + " 克"
      : first.model + " 比 " + weight.other.model + (weight.start < weight.next ? " 轻 " : " 重 ") + diff + " 克";
    const larger = battery.start > battery.next ? first.model : battery.other.model;
    return size + "。" + larger + " 的电池容量多 " + Math.abs(battery.start - battery.next) + " mAh。";
  }
  const match = comparisons.find(row => Math.abs(row.start - row.next) >= (row.field === "weight" ? 5 : 0.1));
  if (match) return first.model + " 的" + match.label + "为 " + match.start + " " + match.unit + "，" + match.other.model + " 为 " + match.next + " " + match.unit + "。";
  return keyFacts(decision, first).join(" · ") || first.priceText;
}

function lowerPrice(decision: DecisionBundle, candidate: DecisionCandidate) {
  if (!candidate.offerId) return "";
  const quote = (row: DecisionCandidate) => decision.offers.find(o => o.id === row.offerId && o.variantId === row.variantId
    && !o.stale && o.priceKind === "current" && !/预估|估算/.test(o.conditionText));
  const before = quote(decision.recommendations[0]), current = quote(candidate);
  if (before && current && before.condition === current.condition && before.market === current.market
    && current.itemPrice.currency === "CNY" && before.itemPrice.currency === "CNY") {
    const diff = Math.round((before.itemPrice.amount - current.itemPrice.amount) * 100) / 100;
    if (diff > 0) return "标价低 ¥" + diff.toLocaleString("zh-CN");
  }
  return "";
}

export function choiceLabel(decision: DecisionBundle, candidate: DecisionCandidate, index: number) {
  if (decision.input.budget && ["missing_offer", "needs_refresh"].includes(candidate.purchaseReadiness)) return "待核价";
  if (index === 0) return "优先核对";
  const saving = lowerPrice(decision, candidate);
  if (saving) return saving;
  const match = candidate.utility.dimensions;
  const first = decision.recommendations[0].utility.dimensions;
  if (match.portable > first.portable && !decision.preference?.grip) return "更轻的选择";
  if (match.storage > first.storage) return "更大存储";
  if (match.screen > first.screen) return "更高刷新率";
  return "备选 " + index;
}

const names: Record<string, string> = { dimensions: "机身", videoRecording: "视频", weight: "重量", configuration: "配置", batteryCapacity: "电池容量", batteryLife: "标称续航",
  chip: "芯片", screenSize: "屏幕", refreshRate: "刷新率", telephoto: "长焦", mainCamera: "主摄", rearCamera: "后置相机", displayType: "屏幕" };

export function keyFacts(decision: DecisionBundle, candidate: DecisionCandidate) {
  const known = decision.claims.filter(claim => candidate.claimIds.includes(claim.id) && ["reported", "verified"].includes(claim.status)
    && claim.evidenceIds.some(id => decision.sources.some(source => source.id === id)));
  const selected = candidate.rationaleClaimIds?.map(id => known.find(claim => claim.id === id)?.predicate) ?? [];
  const text = preferences(decision);
  const fields = [...new Set([...(decision.preference ? preferenceFields(decision.preference) : []), ...selected, ...(/轻|便携|portable/.test(text) ? ["weight"] : []),
    ...(decision.input.batteryPriority === "high" || /续航/.test(text) ? ["batteryCapacity", "batteryLife"] : []),
    ...(decision.input.minStorageGb ? ["configuration"] : []), "chip", "weight", "screenSize"])];
  return fields.flatMap(field => {
    const claim = known.find(item => item.predicate === field);
    if (!field || !names[field] || !claim || !["number", "string"].includes(typeof claim.value)) return [];
    const value = String(claim.value);
    if (["telephoto", "mainCamera", "rearCamera"].includes(field)) {
      const pixels = value.match(/\d+(?:\.\d+)?\s*(?:MP|[亿万]像素)/i)?.[0];
      const focal = field === "telephoto" && zoom(value);
      if (focal) return [names[field] + " " + focal + " 倍"];
      if (pixels) return [names[field] + " " + pixels];
    }
    const short = field === "dimensions" ? (widthMm(value,claim.unit) ? "宽 " + widthMm(value,claim.unit) + " mm" : "") :
      value.split(/[；，（(]/)[0].trim();
    if (!short || short.length > 30) return [];
    return [names[field] + " " + short + (field === "dimensions" ? "" : claim.unit ?? (field === "refreshRate" ? "Hz" : ""))];
  }).slice(0, 3);
}
