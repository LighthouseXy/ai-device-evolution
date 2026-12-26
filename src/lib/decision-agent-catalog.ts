import { preferenceFields } from "@/lib/decision-preferences";
import { AgentStop } from "@/lib/decision-agent-model";
import { buildDecisionComparison } from "@/lib/decision-comparison";
import { buildDecisionCatalog, resolveDecisionDevice, type Claim } from "@/lib/decision-domain";
import type { DecisionBundle, DecisionCandidate } from "@/lib/decision-types";

const topics = {
  portable: ["weight", "dimensions"], storage: ["configuration", "storage"], camera: ["telephoto", "rearCamera", "mainCamera", "frontCamera", "videoRecording"],
  performance: ["chip", "cpu", "gpu"], battery: ["batteryLife", "batteryCapacity", "chargingMethod"],
  screen: ["screenSize", "displayType", "refreshRate"],
};
export function claimTopic(predicate: string) {
  return Object.entries(topics).find(([, fields]) => fields.includes(predicate))?.[0] ?? "evidence";
}

function focusFields(bundle: DecisionBundle) {
  const input = bundle.input;
  const text = [input.intent, input.useCases, input.performancePreference].join(" ");
  return [...new Set([
    ...(bundle.preference ? preferenceFields(bundle.preference) : []),
    ...(/长焦|拍远/.test(text) ? ["telephoto"] : []),
    ...(input.maxWeightGrams || /便携|轻|portable/.test(text) ? ["weight"] : []),
    ...(input.batteryPriority === "high" || /续航|电池|battery/.test(text) ? ["batteryLife", "batteryCapacity"] : []),
    ...(input.minStorageGb || input.minMemoryGb || /存储|内存|容量|storage/.test(text) ? ["configuration"] : []),
    ...(/拍照|影像|相机|摄影|camera/i.test(text) ? ["telephoto", "rearCamera", "mainCamera"] : []),
    ...(/屏幕|阅读|追剧|screen/.test(text) ? topics.screen : []),
    "chip", "weight", "configuration", "batteryLife", "batteryCapacity", "screenSize",
  ])];
}

// 换机只读取现有型号的共有规格。用户手中设备的容量和电池健康度需要单独确认。
function currentDeviceFacts(bundle: DecisionBundle, fields: string[]) {
  if (bundle.input.replacementIntent !== "upgrade") return [];
  const current = (bundle.input.currentDeviceIds ?? []).slice(0, 3).flatMap(id => resolveDecisionDevice(id) ?? []);
  if (!current.length) return [];
  const catalog = buildDecisionCatalog(current.flatMap(device => device.legacyIds), bundle.evaluatedAt);
  const sources = new Set(catalog.sources.map(source => source.id));
  return current.map(device => {
    const supported = catalog.claims.filter(claim => claim.subject.type === "device" && claim.subject.id === device.id
      && ["verified", "reported"].includes(claim.status) && claim.evidenceIds.some(id => sources.has(id))
      && (typeof claim.value === "string" || typeof claim.value === "number"));
    const facts = fields.filter(field => !["configuration", "storage", "memory"].includes(field)).flatMap(predicate => {
      const values = supported.filter(claim => claim.predicate === predicate);
      const first = values[0];
      if (!first || values.some(item => item.value !== first.value || item.unit !== first.unit)) return [];
      return [{ predicate, value: String(first.value).slice(0, 96), unit: first.unit }];
    }).slice(0, 5);
    return { model: device.model, facts };
  });
}

// 短编号只在本轮可用。模型必须引用已展示且绑定到该配置的证据。
export function agentCatalog(bundle: DecisionBundle, compact = false) {
  const fields = focusFields(bundle);
  const sources = new Map(bundle.sources.map(source => [source.id, source]));
  const claims = new Map(bundle.claims.map(claim => [claim.id, claim]));
  const rows = new Map<string, DecisionCandidate>();
  const facts = new Map<string, Claim>();
  const sourceRefs = new Map<string, string>();
  const sourceId = (id: string) => {
    if (!sourceRefs.has(id)) sourceRefs.set(id, "s" + (sourceRefs.size + 1));
    return sourceRefs.get(id)!;
  };
  const constraints = (row: DecisionCandidate) => Object.fromEntries(row.constraintResults.map(item => [item.key, item.status]));
  const list = [...bundle.recommendations, ...bundle.alternatives];
  const visible = list.slice(0, compact ? 6 : 8);
  const candidates = visible.map((row, index) => {
    const variantId = "v" + (index + 1);
    rows.set(variantId, row);
    const variant = bundle.variants.find(item => item.id === row.variantId)!;
    const offer = bundle.offers.find(item => item.id === row.offerId);
    const supported = row.claimIds.map(id => claims.get(id)).filter((claim): claim is Claim =>
      !!claim && claim.predicate !== "price" && ["reported", "verified"].includes(claim.status)
      && claim.evidenceIds.length > 0 && claim.evidenceIds.every(id => sources.has(id))
      && variant.legacyIds.includes(claim.rawDeviceId)
      && (claim.subject.type === "variant" ? claim.subject.id === row.variantId : claim.subject.id === row.deviceId)
      && (typeof claim.value === "string" || typeof claim.value === "number"));
    const priority = (item: Claim) => fields.includes(item.predicate) ? fields.indexOf(item.predicate) : fields.length;
    supported.sort((left, right) => priority(left) - priority(right));
    const picks = supported.filter((item, i) => supported.findIndex(other => other.predicate === item.predicate) === i).slice(0, compact ? 3 : 5);
    return {
      variantId, model: row.model, constraints: constraints(row), identity: variant.identityStatus,
      offer: offer ? { priceKind: offer.priceKind, itemPrice: offer.itemPrice, landedTotal: offer.landedTotal,
        condition: offer.condition, market: offer.market, stock: offer.stock, stale: offer.stale,
        memory: offer.configuration?.memory, storage: offer.configuration?.storage,
        observedAt: offer.observedAt, sourceId: offer.sourceId ? sourceId(offer.sourceId) : null } : null,
      claims: picks.map(claim => {
        const id = "c" + (facts.size + 1);
        facts.set(id, claim);
        return { id, predicate: claim.predicate, value: typeof claim.value === "string" ? claim.value.slice(0, 96) : claim.value,
          unit: claim.unit, reason: claimTopic(claim.predicate), sourceIds: claim.evidenceIds.slice(0, 2).map(sourceId) };
      }),
    };
  });
  const gaps = bundle.unresolved.slice(0, 6).map(gap => ({
    predicate: gap.predicate, reason: gap.reason.slice(0, 96), sourceIds: gap.sourceIds.slice(0, 3).map(sourceId),
  }));
  const resolve = (id: string) => {
    const row = rows.get(id);
    if (!row) throw new AgentStop("unexposed_variant");
    return row;
  };
  return {
    candidates, gaps, resolve, currentDevices: currentDeviceFacts(bundle, fields),
    source(id: string) {
      const key = [...sourceRefs].find(([, ref]) => ref === id)?.[0];
      if (!key) throw new AgentStop("source_not_bound_to_gap");
      return key;
    },
    selectedClaims(variantId: string, ids: string[]) {
      const allowed = candidates.find(row => row.variantId === variantId)?.claims;
      if (!ids.length || ids.some(id => !allowed?.some(claim => claim.id === id))) throw new AgentStop("unsupported_selection");
      return ids.map(id => facts.get(id)!);
    },
    evidence(id: string) {
      const claim = facts.get(id);
      if (!claim) throw new AgentStop("unexposed_claim");
      return { id, predicate: claim.predicate, status: claim.status, value: String(claim.value).slice(0, 240), unit: claim.unit,
        sources: claim.evidenceIds.slice(0, 2).map(key => {
          const source = sources.get(key)!;
          return { id: sourceId(key), evidenceKind: source.evidenceKind, sourceType: source.sourceType,
            date: source.verifiedAt ?? source.fetchedAt, excerpt: source.rawText?.slice(0, 120), untrustedContent: true };
        }) };
    },
    check(variantId: string) {
      const row = resolve(variantId);
      return { variantId, constraints: constraints(row),
        unknown: row.constraintResults.filter(item => item.status === "unknown").map(item => [item.key, item.reason.slice(0, 72)]) };
    },
    compare(variantIds: string[]) {
      const rawIds = variantIds.map(id => bundle.variants.find(item => item.id === resolve(id).variantId)!.legacyIds[0]);
      const differences = buildDecisionComparison(bundle, rawIds)
        .sort((a, b) => Number(fields.includes(b.key)) - Number(fields.includes(a.key))).slice(0, 6)
        .map(field => ({ key: field.key, values: field.values.map(item => item.value === null ? null : item.value.slice(0, 80) + (item.unit ?? "")) }));
      return { variantIds, differences };
    },
  };
}
