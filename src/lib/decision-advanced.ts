import { widthMm } from "@/lib/decision-preferences";
import "server-only";
import type { DeviceAdvisorInput } from "@/lib/device-advisor-types";
import { buildDecisionCatalog, resolveDecisionDevice, type Claim, type DecisionCatalog, type SourceSnapshot } from "@/lib/decision-domain";
import type { DecisionBundle } from "@/lib/decision-types";
import { hasConflictingBudgetBounds, normalizeBudget, normalizeDeviceAdvisorInput } from "@/lib/device-advisor-normalize";
import { assessDecisionConstraints, runDecision } from "@/lib/decision-core";

const SUPPORTED_CATEGORIES = new Set(["phone", "tablet", "laptop", "watch", "band"]);
const PATCH_FIELDS = new Set([
  "market", "requiredBrands", "excludedBrands", "excludedDeviceIds", "requiredSoftware", "currentDeviceIds",
  "maxWeightGrams", "budget", "category", "performancePreference", "useCases", "intent",
  "conditionPreference", "batteryPriority", "interfaceNeed", "replacementIntent", "maxResults",
  "minMemoryGb", "minStorageGb",
]);

export class DecisionAdvancedInputError extends Error {
  constructor(message: string, readonly status = 400) { super(message); this.name = "DecisionAdvancedInputError"; }
}

export type WhatIfResult = {
  status: "completed";
  baselineDecisionId: string;
  snapshotId: string;
  evaluatedAt: string;
  decision: DecisionBundle;
  changedConstraints: Array<{ deviceId: string; variantId: string; key: string; from: string | null; to: string | null; claimIds: string[] }>;
  rankChanges: Array<{ deviceId: string; from: number | null; to: number | null }>;
  evidence: { claims: Claim[]; sources: SourceSnapshot[] };
  winnerChanged: boolean;
  changedConstraintKeys: string[];
};

/** Re-evaluates a stored intent with a small, validated user-intent patch over the same catalog snapshot. */
export async function runDecisionWhatIf(base: DecisionBundle, patchValue: unknown, options: { now?: string; advisorView?: boolean } = {}): Promise<WhatIfResult> {
  if (!base || base.schemaVersion !== "2" || !base.input || !base.snapshotId || !base.evaluatedAt) {
    throw new DecisionAdvancedInputError("A saved decision bundle is required.");
  }
  if (options.now !== undefined && options.now !== base.evaluatedAt) {
    throw new DecisionAdvancedInputError("A counterfactual must use the saved decision time.");
  }
  const patch = validateIntentPatch(patchValue);
  if ("budget" in patch && isPlainObject(patch.budget)) {
    const existing = normalizeBudget(base.input.budget);
    patch.budget = { ...(existing ?? {}), ...patch.budget };
  }
  if (hasConflictingBudgetBounds(patch.budget)) throw new DecisionAdvancedInputError("预算上限低于已保存的下限，请明确调整范围；不会自动交换上下限。");
  const patchedInput = normalizeDeviceAdvisorInput({ ...base.input, ...patch });
  if (!patchedInput) throw new DecisionAdvancedInputError("The merged what-if intent does not meet decision input requirements.");
  const catalogDeviceIds = (base.trace as DecisionBundle["trace"] & { catalogDeviceIds?: string[] }).catalogDeviceIds;
  const runOptions = { now: base.evaluatedAt, revision: base.intentRevision + 1, ...(catalogDeviceIds !== undefined ? { deviceIds: catalogDeviceIds } : {}) };
  const decision = runDecision(patchedInput, { ...runOptions, includeAllExclusions: !options.advisorView });
  if (decision.snapshotId !== base.snapshotId) {
    throw new DecisionAdvancedInputError("The saved catalog snapshot is no longer available for a comparable what-if.", 409);
  }
  // Browser previews report changes for candidates on either side. The complete API retains every exclusion.
  const visible = options.advisorView ? new Set([...base.candidates, ...decision.candidates].map(row => row.deviceId)) : undefined;
  const baseline = base.exclusionSummary
    ? runDecision(base.input, { ...runOptions, revision: base.intentRevision, includeAllExclusions: true }) : base;
  const trial = decision.exclusionSummary ? runDecision(patchedInput, { ...runOptions, includeAllExclusions: true }) : decision;
  const changedConstraints = constraintChanges(baseline, trial).filter(change => !visible || visible.has(change.deviceId));
  const beforeRanks = ranks(base), afterRanks = ranks(decision);
  const ids = [...new Set([...beforeRanks.keys(), ...afterRanks.keys()])].sort();
  const rankChanges = ids.map(deviceId => ({ deviceId, from: beforeRanks.get(deviceId) ?? null, to: afterRanks.get(deviceId) ?? null }))
    .filter(item => item.from !== item.to);
  const evidenceCatalog = buildDecisionCatalog(catalogDeviceIds, base.evaluatedAt);
  const claimIds = new Set(changedConstraints.flatMap(item => item.claimIds));
  const claims = evidenceCatalog.claims.filter(claim => claimIds.has(claim.id));
  const sourceIds = new Set(claims.flatMap(claim => claim.evidenceIds));
  return {
    status: "completed", baselineDecisionId: base.decisionId, snapshotId: base.snapshotId,
    evaluatedAt: base.evaluatedAt, decision, changedConstraints, rankChanges, evidence: { claims, sources: evidenceCatalog.sources.filter(source => sourceIds.has(source.id)) },
    winnerChanged: (base.recommendations[0]?.deviceId ?? null) !== (decision.recommendations[0]?.deviceId ?? null),
    changedConstraintKeys: [...new Set(changedConstraints.map(item => item.key))].sort(),
  };
}

function validateIntentPatch(value: unknown): Partial<DeviceAdvisorInput> {
  if (!isPlainObject(value)) throw new DecisionAdvancedInputError("The what-if patch must be a JSON object.");
  const keys = Object.keys(value);
  if (keys.length > PATCH_FIELDS.size || keys.some(key => !PATCH_FIELDS.has(key))) {
    throw new DecisionAdvancedInputError("The patch may change intent fields only; catalog, price, evidence, and snapshot fields are server-controlled.");
  }
  const patch: Record<string, unknown> = {};
  for (const key of keys) {
    const item = value[key];
    if (key === "budget") {
      if (typeof item === "number" && finiteRange(item, 0, 1_000_000_000)) patch[key] = item;
      else if (isPlainObject(item) && Object.keys(item).every(k => k === "min" || k === "max" || k === "currency")
        && (item.min === undefined || finiteRange(item.min, 0, 1_000_000_000))
        && (item.max === undefined || finiteRange(item.max, 0, 1_000_000_000))
        && (item.currency === undefined || item.currency === "CNY")
        && (item.min === undefined || item.max === undefined || Number(item.min) <= Number(item.max))) patch[key] = item;
      else throw new DecisionAdvancedInputError("Budget must be a non-negative CNY amount or a valid min/max range.");
    } else if (["requiredBrands", "excludedBrands", "excludedDeviceIds", "requiredSoftware", "currentDeviceIds"].includes(key)) {
      if (!stringList(item, 20, 120)) throw new DecisionAdvancedInputError(`${key} must be a list of at most 20 short strings.`);
      if (key === "currentDeviceIds" && (item as string[]).some(id => !resolveDecisionDevice(id))) {
        throw new DecisionAdvancedInputError("Current device IDs must resolve to registered server catalog devices.");
      }
      patch[key] = [...new Set(item as string[])];
    } else if (key === "useCases") {
      if (typeof item === "string" && item.length <= 500) patch[key] = item;
      else if (stringList(item, 12, 160)) patch[key] = item;
      else throw new DecisionAdvancedInputError("Use cases must be short text or a list of at most 12 short strings.");
    } else if (["market", "intent"].includes(key)) {
      if (typeof item !== "string" || item.length > (key === "intent" ? 500 : 80)) throw new DecisionAdvancedInputError(`${key} must be bounded text.`);
      patch[key] = item;
    } else if (key === "category") {
      if (item !== "all" && (typeof item !== "string" || !SUPPORTED_CATEGORIES.has(item))) throw new DecisionAdvancedInputError("Unsupported device category.");
      patch[key] = item;
    } else if (key === "performancePreference") {
      if (!["balanced", "performance", "battery", "portable", "screen", "camera", "storage"].includes(String(item))) throw new DecisionAdvancedInputError("Unsupported performance preference.");
      patch[key] = item;
    } else if (key === "conditionPreference") {
      if (!["new_only", "used_ok", "refurbished_ok"].includes(String(item))) throw new DecisionAdvancedInputError("Unsupported condition preference.");
      patch[key] = item;
    } else if (key === "batteryPriority") {
      if (item !== "balanced" && item !== "high") throw new DecisionAdvancedInputError("Unsupported battery priority.");
      patch[key] = item;
    } else if (key === "interfaceNeed") {
      if (!["any", "usb_c", "magsafe", "pencil"].includes(String(item))) throw new DecisionAdvancedInputError("Unsupported interface requirement.");
      patch[key] = item;
    } else if (key === "replacementIntent") {
      if (!["upgrade", "replace", "first_device"].includes(String(item))) throw new DecisionAdvancedInputError("Unsupported replacement intent.");
      patch[key] = item;
    } else {
      if (!finiteRange(item, 0, key === "maxResults" ? 12 : 100_000)) throw new DecisionAdvancedInputError(`${key} must be a bounded non-negative number.`);
      patch[key] = item;
    }
  }
  return patch as Partial<DeviceAdvisorInput>;
}

function constraintChanges(before: DecisionBundle, after: DecisionBundle): WhatIfResult["changedConstraints"] {
  const left = constraints(before), right = constraints(after);
  const ids = [...new Set([...left.keys(), ...right.keys()])].sort();
  return ids.flatMap(id => {
    const a = left.get(id), b = right.get(id);
    if (a?.status === b?.status) return [];
    const [deviceId = "", variantId = "", key = ""] = id.split("\u0000");
    return [{ deviceId, variantId, key, from: a?.status ?? null, to: b?.status ?? null, claimIds: [...new Set([...(a?.claimIds ?? []), ...(b?.claimIds ?? [])])].sort() }];
  });
}

function constraints(bundle: DecisionBundle) {
  const result = new Map<string, { status: string; claimIds: string[] }>();
  for (const candidate of [...bundle.candidates, ...bundle.excluded.map(item => ({ ...item, constraintResults: item.constraints }))]) {
    for (const constraint of candidate.constraintResults) {
      result.set([candidate.deviceId, candidate.variantId, constraint.key].join("\u0000"), { status: constraint.status, claimIds: constraint.claimIds });
    }
  }
  return result;
}

function ranks(bundle: DecisionBundle): Map<string, number> {
  const result = new Map<string, number>();
  for (const [index, candidate] of bundle.candidates.entries()) if (!result.has(candidate.deviceId)) result.set(candidate.deviceId, index + 1);
  if (!result.size) for (const [index, candidate] of [...bundle.recommendations, ...bundle.alternatives].entries()) if (!result.has(candidate.deviceId)) result.set(candidate.deviceId, index + 1);
  return result;
}

export type CombinationReference = { deviceId: string; variantId?: string; condition?: "new" | "used" | "refurbished" };
export type DeviceCombinationResult = {
  status: "complete" | "incomplete" | "invalid";
  itemPricesStatus: "complete" | "incomplete";
  references: Array<{ deviceId: string; variantId: string | null; model: string; category: string; offerId: string | null; itemPriceCents: number | null; currency: string | null; claimIds: string[] }>;
  itemSubtotalCents: number | null;
  landedTotalCents: null;
  currency: string | null;
  budgetStatus: "pass" | "fail" | "unknown";
  budgetCents?: number;
  compatibility: "pass" | "fail" | "unknown";
  relationships: Array<{ deviceIds: [string, string]; status: "pass" | "fail" | "unknown"; claimIds: string[]; reason: string }>;
  limitations: string[];
};

/** Builds a bounded combo only from server-resolved devices, variants, claims, and fresh current offers. */
export function runDeviceCombination(refs: readonly CombinationReference[], options: { now?: string; budgetCents?: number } = {}): DeviceCombinationResult {
  if (!Array.isArray(refs) || refs.length < 2 || refs.length > 6 || (options.budgetCents !== undefined && (!Number.isSafeInteger(options.budgetCents) || options.budgetCents < 0))) {
    return invalidCombination();
  }
  const resolved = refs.map(ref => {
    if (!ref || typeof ref.deviceId !== "string") return null;
    const device = resolveDecisionDevice(ref.deviceId);
    if (!device || !SUPPORTED_CATEGORIES.has(device.category)) return null;
    if (ref.condition !== undefined && !["new", "used", "refurbished"].includes(ref.condition)) return null;
    return { ref, device };
  });
  if (resolved.some(item => !item)) return invalidCombination();
  const members = resolved as Array<NonNullable<(typeof resolved)[number]>>;
  const canonicalKeys = members.map(({ device, ref }) => `${device.id}\u0000${ref.variantId ?? ""}`);
  if (new Set(canonicalKeys).size !== members.length) return invalidCombination();
  const catalog = buildDecisionCatalog(members.map(({ ref }) => ref.deviceId), options.now ?? new Date().toISOString());
  const selected = members.map(({ ref, device }) => {
    const variants = catalog.variants.filter(item => item.deviceId === device.id && item.legacyIds.includes(ref.deviceId));
    const variant = ref.variantId ? variants.find(item => item.id === ref.variantId) : variants.length === 1 ? variants[0] : null;
    if (!variant) return { ref, device, variant: null, offer: null };
    const condition = ref.condition ?? "new";
    const offer = catalog.offers.filter(item => item.variantId === variant.id && item.priceKind === "current" && item.condition === condition
      && catalog.claims.some(claim => claim.id === item.claimId && usableFact(claim)))
      .sort((a, b) => a.itemPrice.amount - b.itemPrice.amount || a.id.localeCompare(b.id))[0] ?? null;
    return { ref, device, variant, offer };
  });
  if (selected.some(row => row.ref.variantId && !row.variant)) return invalidCombination();
  const currencies = [...new Set(selected.map(row => row.offer?.itemPrice.currency).filter((item): item is string => Boolean(item)))];
  const itemPrices = selected.map(({ offer }) => offer && Number.isFinite(offer.itemPrice.amount) && offer.itemPrice.amount > 0 ? Math.round(offer.itemPrice.amount * 100) : null);
  const pricesComplete = itemPrices.every((item): item is number => item !== null && Number.isSafeInteger(item)) && currencies.length === 1 && currencies[0] === "CNY";
  const subtotal = pricesComplete ? itemPrices.reduce((sum, item) => sum + item, 0) : null;
  const safeSubtotal = subtotal !== null && Number.isSafeInteger(subtotal) ? subtotal : null;
  const relationships = pairwise(selected).map(([left, right]) => compatibilityRelationship(left.device.id, right.device.id, catalog));
  const compatibility: DeviceCombinationResult["compatibility"] = relationships.some(item => item.status === "fail") ? "fail"
    : relationships.every(item => item.status === "pass") ? "pass" : "unknown";
  const claims = new Map(catalog.claims.map(claim => [claim.id, claim]));
  return {
    status: pricesComplete && selected.every(row => row.offer?.completeness === "complete")
      && selected.every(row => row.offer?.landedTotal != null) && compatibility === "pass" ? "complete" : "incomplete",
    itemPricesStatus: pricesComplete ? "complete" : "incomplete",
    references: selected.map(({ device, variant, offer }) => ({ deviceId: device.id, variantId: variant?.id ?? null,
      model: device.model, category: device.category, offerId: offer?.id ?? null,
      itemPriceCents: offer && Number.isFinite(offer.itemPrice.amount) ? Math.round(offer.itemPrice.amount * 100) : null,
      currency: offer?.itemPrice.currency ?? null, claimIds: offer ? [offer.claimId] : [] })),
    itemSubtotalCents: safeSubtotal, landedTotalCents: null, currency: pricesComplete ? "CNY" : currencies.length === 1 ? currencies[0] : null,
    budgetStatus: options.budgetCents === undefined ? "unknown" : safeSubtotal !== null && safeSubtotal > options.budgetCents ? "fail" : "unknown",
    ...(options.budgetCents !== undefined ? { budgetCents: options.budgetCents } : {}), compatibility,
    relationships: relationships.map(row => ({ ...row, claimIds: row.claimIds.filter(id => claims.has(id)) })),
    limitations: ["仅支持手机、平板、笔记本电脑、手表和手环。", "金额是所选当前报价的商品小计；运费、税费、库存和强制费用没有证据，未计入，因此完整预算结论保持未知。", "首发价和历史报价不当作当前成交价。", "兼容性仅按明确引用另一设备的无条件声明判断；接口名称本身不足以证明兼容。"],
  };
}

function compatibilityRelationship(leftId: string, rightId: string, catalog: DecisionCatalog): DeviceCombinationResult["relationships"][number] {
  const left = catalog.devices.find(device => device.id === leftId), right = catalog.devices.find(device => device.id === rightId);
  if (!left || !right) return { deviceIds: [leftId, rightId], status: "unknown", claimIds: [], reason: "设备关系证据缺失。" };
  const related = catalog.claims.filter(claim => claim.predicate === "compatibility" && ["verified", "reported"].includes(claim.status) &&
    ((claim.rawDeviceId === left.raw.id && namesDevice(String(claim.value ?? ""), right)) || (claim.rawDeviceId === right.raw.id && namesDevice(String(claim.value ?? ""), left))));
  const verdicts = related.map(claim => {
    const text = String(claim.value);
    const conditional = /仅|仅限|需要|要求|requires?|only|when|\bif\b|\bversion\b|ios\s*\d|android\s*\d/i.test(text);
    const verdict = conditional ? "unknown" : /不兼容|不支持|不适配|not compatible|unsupported/i.test(text) ? "fail"
      : /兼容|支持|适配|compatible|works with/i.test(text) ? "pass" : "unknown";
    return { claim, verdict } as const;
  });
  const hasPass = verdicts.some(item => item.verdict === "pass"), hasFail = verdicts.some(item => item.verdict === "fail");
  const status = hasPass && hasFail ? "unknown" : hasFail ? "fail" : hasPass ? "pass" : "unknown";
  return { deviceIds: [leftId, rightId], status, claimIds: related.map(claim => claim.id).sort(),
    reason: status === "pass" ? "目录兼容声明明确提及另一设备。" : status === "fail" ? "目录兼容声明明确排除另一设备。" : "没有可明确关联这两台设备的兼容声明。" };
}

function namesDevice(text: string, device: DecisionCatalog["devices"][number]): boolean {
  const normalized = text.toLocaleLowerCase();
  return [device.model, ...device.legacyIds].some(name => {
    if (name.length < 3) return false;
    const escaped = name.toLocaleLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, "u").test(normalized);
  });
}

export type CurrentDeviceUpgradeResult = {
  decision: DecisionBundle;
  evidence: { claims: Claim[]; sources: SourceSnapshot[] };
  upgrade: {
    action: "keep" | "consider_upgrade" | "needs_evidence";
    currentDeviceIds: string[];
    currentAssessments: Array<{ deviceId: string; status: "meets" | "fails" | "unknown"; variantCount: number; reason: string; claimIds: string[] }>;
    resolvedRequirements: Array<{ currentDeviceId: string; candidateDeviceId: string; candidateVariantId: string; key: string; claimIds: string[] }>;
    comparableFacts: Array<{ currentDeviceId: string; candidateDeviceId: string; predicate: string; currentValue: unknown; candidateValue: unknown; unit?: string; claimIds: string[] }>;
    groundedBenefits: Array<{ currentDeviceId: string; candidateDeviceId: string; predicate: string; currentValue: number; candidateValue: number; unit?: string; claimIds: string[] }>;
    repairEvidence: "supported" | "unresolved";
    reason: string;
  };
};

/** Keeps upgrade language conditional until a current device fails a measured requirement or a candidate improves a comparable metric. */
export async function runCurrentDeviceUpgrade(input: DeviceAdvisorInput, options?: Parameters<typeof runDecision>[1]): Promise<CurrentDeviceUpgradeResult> {
  return assessCurrentDeviceUpgrade(runDecision(input, options), input);
}

export function assessCurrentDeviceUpgrade(decision: DecisionBundle, input = decision.input): CurrentDeviceUpgradeResult {
  const currentDeviceIds = [...new Set((input.currentDeviceIds ?? []).filter(id => Boolean(resolveDecisionDevice(id))))].sort();
  const currentModelIds = new Set(currentDeviceIds.map(id => resolveDecisionDevice(id)!.id));
  const currentRawIds = [...new Set(currentDeviceIds.flatMap(id => resolveDecisionDevice(id)!.legacyIds))].sort();
  const currentCatalog = buildDecisionCatalog(currentRawIds, decision.evaluatedAt);
  const hardKeys = hardRequirementKeys(input);
  // Purchase filters must not erase evidence about devices the user already owns.
  const currentRows = currentCatalog.variants.flatMap(variant => {
    const device = currentCatalog.devices.find(row => row.id === variant.deviceId);
    if (!device) return [];
    const claims = currentCatalog.claims.filter(claim => variant.legacyIds.includes(claim.rawDeviceId)
      && ((claim.subject.type === "device" && claim.subject.id === device.id) || (claim.subject.type === "variant" && claim.subject.id === variant.id)));
    return [{ deviceId: device.id, variantId: variant.id,
      constraintResults: assessDecisionConstraints(input, device, variant, undefined, claims).filter(row => hardKeys.includes(row.key)) }];
  });
  const candidateClaims = new Map(decision.claims.filter(usableFact).map(claim => [claim.id, claim]));
  const currentClaims = currentCatalog.claims.filter(usableFact);
  const comparableFacts = currentClaims.filter(claim => claim.subject.type === "device").flatMap(currentClaim => decision.recommendations.flatMap(candidate => {
    if (currentModelIds.has(candidate.deviceId)) return [];
    return candidate.claimIds.map(id => candidateClaims.get(id)).filter((claim): claim is Claim => Boolean(claim && claim.subject.type === "device"
      && claim.predicate === currentClaim.predicate && claim.value != null
      && (claim.unit === currentClaim.unit || (claim.predicate === "dimensions"
        && widthMm(currentClaim.value, currentClaim.unit) !== undefined && widthMm(claim.value, claim.unit) !== undefined))
      && candidate.deviceId === claim.subject.id)).map(candidateClaim => ({ currentDeviceId: currentClaim.subject.id, candidateDeviceId: candidate.deviceId,
        predicate: currentClaim.predicate, currentValue: currentClaim.value, candidateValue: candidateClaim.value,
        ...(currentClaim.unit ? { unit: currentClaim.unit } : {}), claimIds: [currentClaim.id, candidateClaim.id] }));
  }));
  const meetsAllRequirements = (row: { variantId: string; constraintResults: Array<{ key: string; status: string; claimIds: string[] }> }, claims: Claim[]) => hardKeys.length > 0
    && hardKeys.every(key => {
      const result = row.constraintResults.find(item => item.key === key);
      return result?.status === "pass" && evidenceForConstraint(claims, row.variantId, key, result.claimIds).length > 0;
    });
  // A model reference does not identify the user's actual RAM/storage configuration.
  // Assert a verdict only when every possible recorded configuration supports it.
  const groups = [...currentModelIds].map(deviceId => {
    const rows = currentRows.filter(row => row.deviceId === deviceId);
    const failedKeys = rows.length ? hardKeys.filter(key => rows.every(row => {
      const result = row.constraintResults.find(item => item.key === key);
      return result?.status === "fail" && evidenceForConstraint(currentCatalog.claims, row.variantId, key, result.claimIds).length > 0;
    })) : [];
    const status = rows.length && rows.every(row => meetsAllRequirements(row, currentCatalog.claims)) ? "meets" as const
      : failedKeys.length ? "fails" as const : "unknown" as const;
    return { deviceId, rows, failedKeys, status };
  });
  const currentAssessments: CurrentDeviceUpgradeResult["upgrade"]["currentAssessments"] = groups.map(group => ({
    deviceId: group.deviceId, status: group.status, variantCount: group.rows.length,
    claimIds: [...new Set(group.rows.flatMap(row => row.constraintResults.filter(item => hardKeys.includes(item.key)).flatMap(item => evidenceForConstraint(currentCatalog.claims, row.variantId, item.key, item.claimIds))))],
    reason: group.status === "meets" ? "该型号所有可评估配置均满足已核验的明确要求。"
      : group.status === "fails" ? "该型号所有可评估配置均有同一项明确要求不满足。"
        : "当前实际配置或证据不足；不能用其他容量版本代替用户正在使用的配置。",
  }));
  const failures = groups.flatMap(group => group.failedKeys.map(key => ({ deviceId: group.deviceId, key,
    claimIds: [...new Set(group.rows.flatMap(row => evidenceForConstraint(currentCatalog.claims, row.variantId, key, row.constraintResults.find(result => result.key === key)!.claimIds)))],
  })));
  const currentMeetingRows = groups.filter(group => group.status === "meets").flatMap(group => group.rows);
  const qualifiedCandidates = decision.candidates.filter(row => !currentModelIds.has(row.deviceId) && meetsAllRequirements(row, decision.claims));
  const sameCategory = (leftId: string, rightId: string) => resolveDecisionDevice(leftId)?.category === resolveDecisionDevice(rightId)?.category;
  const replacements = failures.flatMap(failure => qualifiedCandidates.filter(candidate => sameCategory(failure.deviceId, candidate.deviceId)
    && candidate.constraintResults.some(result => result.key === failure.key && result.status === "pass"))
    .map(candidate => ({ currentDeviceId: failure.deviceId, candidateDeviceId: candidate.deviceId, candidateVariantId: candidate.variantId, key: failure.key, claimIds: [...failure.claimIds, ...candidate.constraintResults.find(result => result.key === failure.key)!.claimIds] })));
  const groundedBenefits = qualifiedCandidates.flatMap(candidate => currentMeetingRows.flatMap(current => {
    if (!sameCategory(current.deviceId, candidate.deviceId)) return [];
    const preferredPredicate = input.performancePreference === "portable" ? "weight" : input.performancePreference === "screen" ? "refreshRate" : input.performancePreference === "storage" ? "storage" : null;
    if (!preferredPredicate) return [];
    const currentClaim = currentCatalog.claims.find(claim => claim.subject.type === "device" && claim.subject.id === current.deviceId && claim.predicate === preferredPredicate && typeof claim.value === "number" && usableFact(claim));
    const candidateClaim = candidate.claimIds.map(id => candidateClaims.get(id)).find(claim => claim?.subject.type === "device" && claim.subject.id === candidate.deviceId && claim.predicate === preferredPredicate && typeof claim.value === "number");
    if (!currentClaim || !candidateClaim || currentClaim.unit !== candidateClaim.unit) return [];
    const better = preferredPredicate === "weight" ? Number(candidateClaim.value) < Number(currentClaim.value) : Number(candidateClaim.value) > Number(currentClaim.value);
    return better ? [{ currentDeviceId: current.deviceId, candidateDeviceId: candidate.deviceId, predicate: preferredPredicate, currentValue: Number(currentClaim.value), candidateValue: Number(candidateClaim.value),
      ...(currentClaim.unit ? { unit: currentClaim.unit } : {}), claimIds: [currentClaim.id, candidateClaim.id] }] : [];
  }));
  const repairClaims = currentCatalog.claims.filter(claim => /^(repairability|维修能力|可维修性)$/i.test(claim.predicate) && usableFact(claim));
  const repairEvidence = repairClaims.length ? "supported" : "unresolved";
  let action: CurrentDeviceUpgradeResult["upgrade"]["action"] = "needs_evidence";
  let reason = !currentDeviceIds.length ? "没有可解析的当前设备 ID，无法判断是否应保留或升级。"
    : !hardKeys.length ? "尚未提供可核验的硬性设备要求；先补充容量、重量、接口或软件约束。"
      : "当前设备未能在所有明确要求上取得有来源支持的结论。";
  if (replacements.length) {
    action = "consider_upgrade";
    reason = `当前设备在有证据的要求 ${[...new Set(replacements.map(item => item.key))].join("、")} 上不满足条件；候选设备通过相同要求，可考虑升级。`;
  } else if (currentMeetingRows.length && groundedBenefits.length) {
    action = "consider_upgrade";
    reason = `当前设备满足已核验要求；候选设备在 ${[...new Set(groundedBenefits.map(item => item.predicate))].join("、")} 上有可比的登记规格差异，可考虑升级。`;
  } else if (currentAssessments.length && currentAssessments.every(item => item.status === "meets")) {
    action = "keep";
    reason = "当前设备满足已核验的明确要求；没有足够的比较证据支持换机。此结论不覆盖未测量的续航、性能、相机、成色或故障情况。";
  }
  if (repairEvidence === "unresolved") reason += " 维修能力缺少设备级证据，是否维修仍未确定。";
  const referencedIds = new Set([...currentAssessments.flatMap(item => item.claimIds), ...comparableFacts.flatMap(item => item.claimIds), ...groundedBenefits.flatMap(item => item.claimIds), ...replacements.flatMap(item => item.claimIds), ...repairClaims.map(claim => claim.id)]);
  const evidenceClaims = [...currentCatalog.claims, ...decision.claims].filter(claim => referencedIds.has(claim.id));
  const sourceIds = new Set(evidenceClaims.flatMap(claim => claim.evidenceIds));
  const evidenceSources = [...currentCatalog.sources, ...decision.sources].filter(source => sourceIds.has(source.id));
  return { decision, evidence: { claims: [...new Map(evidenceClaims.map(claim => [claim.id, claim])).values()], sources: [...new Map(evidenceSources.map(source => [source.id, source])).values()] },
    upgrade: { action, currentDeviceIds, currentAssessments, resolvedRequirements: replacements, comparableFacts, groundedBenefits, repairEvidence, reason } };
}

function usableFact(claim: { status: string; value: unknown; evidenceIds: string[] }): boolean { return claim.value !== null && claim.evidenceIds.length > 0 && ["verified", "reported"].includes(claim.status); }

function hardRequirementKeys(input: DeviceAdvisorInput): string[] {
  return [...(input.minMemoryGb ? ["memory"] : []), ...(input.minStorageGb ? ["storage"] : []), ...(input.maxWeightGrams ? ["weight"] : []),
    ...(input.interfaceNeed && input.interfaceNeed !== "any" ? ["interface"] : []), ...(input.requiredSoftware ?? []).map(software => `software:${software}`)];
}

function evidenceForConstraint(claims: Claim[], variantId: string, key: string, claimIds: string[]): string[] {
  const scoped = claims.filter(claim => claimIds.includes(claim.id) && usableFact(claim));
  if (["memory", "storage"].includes(key)) scoped.push(...claims.filter(claim => claim.subject.type === "variant" && claim.subject.id === variantId && claim.predicate === "configuration" && usableFact(claim)));
  return [...new Set(scoped.map(claim => claim.id))];
}

function pairwise<T>(items: readonly T[]): Array<[T, T]> {
  const pairs: Array<[T, T]> = [];
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) pairs.push([items[i], items[j]]);
  return pairs;
}

function invalidCombination(): DeviceCombinationResult {
  return { status: "invalid", itemPricesStatus: "incomplete", references: [], itemSubtotalCents: null, landedTotalCents: null, currency: null, budgetStatus: "unknown", compatibility: "unknown", relationships: [], limitations: ["组合需要 2–6 个有效目录设备与合法的非负整数分预算。"] };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype);
}
function finiteRange(value: unknown, min: number, max: number): value is number { return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max; }
function stringList(value: unknown, maxItems: number, maxLength: number): value is string[] { return Array.isArray(value) && value.length <= maxItems && value.every(item => typeof item === "string" && item.length <= maxLength && !/[\u0000-\u001f\u007f]/.test(item)); }
