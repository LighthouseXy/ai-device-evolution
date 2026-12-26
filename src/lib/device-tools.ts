import "server-only";
import { entries } from "@/lib/catalog-entries";
import { normalizeSearch, type CatalogEntry } from "@/lib/catalog-list";
import { assessCurrentDeviceUpgrade } from "@/lib/decision-advanced";
import { buildDecisionComparison } from "@/lib/decision-comparison";
import { runDecision } from "@/lib/decision-core";
import { buildDecisionCatalog, resolveDecisionDevice, type CanonicalVariant, type Claim, type OfferSnapshot, type SourceSnapshot } from "@/lib/decision-domain";
import { decisionPreferences, preferenceFields } from "@/lib/decision-preferences";
import { DEFAULT_DECISION_FRESHNESS_POLICY } from "@/lib/price-freshness";
import { reviewConfigurationFields } from "@/lib/decision-source-adapter";
import type { DeviceAdvisorInput } from "@/lib/device-advisor-types";
import { deviceCategories } from "@/lib/device-categories";
import { isRecommendationBrandEligible } from "@/lib/recommendation-eligibility";

export const DEVICE_TOOL_VERSION = "1.0.0";

const string = (maxLength: number, choices?: readonly string[]) => ({
  type: "string" as const, minLength: 1, maxLength, pattern: "^(?!.*[\\x00-\\x1f\\x7f])\\S(?:.*\\S)?$", ...(choices && { enum: choices }),
});
const integer = (maximum: number) => ({ type: "integer" as const, minimum: 1, maximum });
const list = (items: ReturnType<typeof string>, maxItems: number, minItems = 1) =>
  ({ type: "array" as const, uniqueItems: true, minItems, maxItems, items });
type Field = ReturnType<typeof string | typeof integer | typeof list>;
const id = string(160);
const category = string(12, deviceCategories);
const market = string(2, ["CN"]);
const brands = [...new Set(entries.map(item => item.brand))].sort();
const preferences = {
  category, market, budget: integer(1_000_000), minMemoryGb: integer(1024), minStorageGb: integer(65536),
  maxWeightGrams: integer(50000), requiredBrands: list(string(32, brands), 6), excludedDeviceIds: list(id, 12),
  excludedBrands: list(string(32, brands), 12), useCases: list(string(100), 8),
  batteryPriority: string(8, ["balanced", "high"]), requiredSoftware: list(string(64), 4), intent: string(320), maxResults: integer(3),
  performancePreference: string(16, ["balanced", "performance", "battery", "portable", "screen", "camera", "storage"]),
  conditionPreference: string(16, ["new_only", "used_ok", "refurbished_ok"]),
  interfaceNeed: string(12, ["any", "usb_c", "magsafe", "pencil"]),
};
function define<const N extends string>(name: N, description: string, properties: Record<string, Field>, required: string[]) {
  return { name, description, annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: { type: "object", additionalProperties: false, properties, required } };
}
const definitions = [
  define("search_devices", "按型号、品牌或系列查设备目录", { query: string(80), category, limit: integer(12) }, ["query"]),
  define("get_device_specs", "查询型号参数与配置核验结果", { deviceId: id }, ["deviceId"]),
  define("compare_devices", "比较同类设备有来源的参数差异", { deviceIds: list(id, 4, 2) }, ["deviceIds"]),
  define("get_device_prices", "按设备或配置查询中国大陆报价快照", { deviceId: id, market, variantId: id }, ["deviceId"]),
  define("recommend_devices", "按品类和硬约束推荐，预算为人民币上限", preferences, ["category"]),
  define("evaluate_upgrade", "核验当前设备与候选的升级依据，预算为人民币上限", { ...preferences, currentDeviceIds: list(id, 2) }, ["category", "currentDeviceIds"]),
];
export const DEVICE_TOOLS = structuredClone(definitions);
export type DeviceToolName = typeof definitions[number]["name"];

function valid(field: Field, value: unknown): boolean {
  switch (field.type) {
    case "integer": return typeof value === "number" && Number.isInteger(value) && value >= field.minimum && value <= field.maximum;
    case "string": return typeof value === "string" && value.length <= field.maxLength && new RegExp(field.pattern).test(value)
      && (!field.enum || field.enum.includes(value));
    case "array": return Array.isArray(value) && value.length >= field.minItems && value.length <= field.maxItems
      && new Set(value).size === value.length && Array.from(value).every(item => valid(field.items, item));
  }
}
type Input = DeviceAdvisorInput & { query?: string; limit?: number; deviceId?: string; deviceIds?: string[]; variantId?: string };
function accepts(schema: typeof definitions[number]["inputSchema"], value: unknown): value is Input {
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) return false;
  return schema.required.every(key => Object.hasOwn(value, key)) && Reflect.ownKeys(value).every(key =>
    typeof key === "string" && Object.hasOwn(schema.properties, key)
    && Object.prototype.propertyIsEnumerable.call(value, key) && valid(schema.properties[key], Object.getOwnPropertyDescriptor(value, key)?.value));
}

function summary({ id, model, brand, category, releaseYear }: CatalogEntry) {
  return { deviceId: id, model, brand, category, releaseYear, recommendationEligible: isRecommendationBrandEligible(brand) };
}
function sources(rows: SourceSnapshot[], ids: string[]) {
  const selected = new Set(ids);
  return rows.filter(item => selected.has(item.id)).map(({ id, sourceUrl, sourceType, verifiedAt, fetchedAt, publishedAt }) =>
    ({ id, sourceUrl, sourceType, verifiedAt, fetchedAt, publishedAt }));
}
function fact({ id, subject, rawDeviceId, predicate, value, unit, status, evidenceIds }: Claim) {
  return { id, subject, rawDeviceId, predicate, value, unit, status, sourceIds: evidenceIds };
}
function configuration(c: OfferSnapshot["configuration"]) {
  return c && { memory: c.memory, storage: c.storage, chip: c.chip, cpuCores: c.cpuCores, gpuCores: c.gpuCores };
}
function variant(row: CanonicalVariant) {
  return { variantId: row.id, identityStatus: row.identityStatus, configuration: configuration(row.exactConfiguration ?? row.quoteConfiguration ?? null) };
}
function quote(offer: OfferSnapshot, claims: Claim[]) {
  const { id, rawDeviceId, variantId, priceKind, stale, observedAt, market, itemPrice, configurationText,
    condition, conditionText, stock, stockCheckedAt, sourceId, completeness, landedTotal } = offer;
  const days = offer.originalPriceKind === "used" ? DEFAULT_DECISION_FRESHNESS_POLICY.usedDays : DEFAULT_DECISION_FRESHNESS_POLICY.currentDays;
  const freshUntil = observedAt && Number.isFinite(Date.parse(observedAt)) && priceKind !== "launch"
    ? new Date(Date.parse(observedAt) + days * 86400000).toISOString() : null;
  return { id, rawDeviceId, variantId, priceKind, stale, observedAt, freshUntil, market, itemPrice, configurationText,
    configuration: configuration(offer.configuration), condition, conditionText, stock, stockCheckedAt, sourceId, completeness,
    landedTotal, evidenceStatus: claims.find(item => item.id === offer.claimId)?.status ?? "missing" };
}
const fields = ["chip", "cpu", "gpu", "memory", "storage", "weight", "dimensions", "screenSize", "displayType",
  "resolution", "refreshRate", "port", "mainCamera", "rearCamera", "telephoto", "batteryLife", "batteryCapacity",
  "chargingMethod", "operatingSystem", "softwareSupport", "compatibility", "pencilSupport", "hasMagSafe"];

function lookup(name: DeviceToolName, input: Input, now: string) {
  const ids = input.deviceIds ?? [input.deviceId!];
  const catalog = buildDecisionCatalog(ids, now);
  const { claims, variants, snapshotId } = catalog;
  if (name === "compare_devices") {
    const decision = runDecision({ category: "all" }, { deviceIds: ids, now });
    const models = new Map(ids.map(id => [id, resolveDecisionDevice(id)!.raw.model]));
    const differences = buildDecisionComparison({ ...decision, claims, variants, sources: catalog.sources }, ids, models)
      .filter(row => row.key !== "configuration");
    return { snapshotId, devices: ids.map(deviceId => ({ deviceId, model: models.get(deviceId) })), differences,
      sources: sources(catalog.sources, differences.flatMap(row => row.values.flatMap(value => value.sourceIds))) };
  }
  const deviceId = ids[0];
  if (name === "get_device_prices") {
    const rows = catalog.offers.filter(item => (!input.variantId || item.variantId === input.variantId)
      && ["CN", "中国大陆"].includes(item.market ?? "") && (!item.observedAt || Date.parse(item.observedAt) <= Date.parse(now)))
      .sort((a, b) => Number(b.priceKind === "current") - Number(a.priceKind === "current")
        || (b.observedAt ?? "").localeCompare(a.observedAt ?? ""));
    const offers = rows.slice(0, 16).map(item => quote(item, claims));
    return { snapshotId, deviceId, market: "CN", total: rows.length, offers,
      sources: sources(catalog.sources, offers.flatMap(item => item.sourceId ? [item.sourceId] : [])) };
  }
  const facts = claims.filter(item => item.subject.type === "device" && fields.includes(item.predicate)).map(fact);
  const selected = variants.slice(0, 12);
  const reviews = reviewConfigurationFields(catalog, selected.map(item => item.id), now);
  const configurations = selected.map(item => {
    const review = reviews.find(row => row.variantId === item.id);
    return { ...variant(item), storageReview: review?.status ?? "missing", storageFact: review?.claim && fact(review.claim) };
  });
  return { snapshotId, deviceId, facts, missing: fields.filter(key => !facts.some(item => item.predicate === key && item.value != null)),
    variantCount: variants.length, configurations, sources: sources(catalog.sources,
      [...facts.flatMap(item => item.sourceIds), ...configurations.flatMap(item => item.storageFact?.sourceIds ?? [])]) };
}

function advise(input: DeviceAdvisorInput, now: string) {
  const decision = runDecision({ ...input, market: "CN", ...(input.currentDeviceIds && { replacementIntent: "upgrade" }) }, { now });
  const assessment = input.currentDeviceIds ? assessCurrentDeviceUpgrade(decision) : undefined;
  const { snapshotId, status, budget, questions, assumptions, excluded, exclusionSummary } = decision;
  const preference = decision.preference ?? decisionPreferences(decision.input);
  const predicates = preferenceFields(preference);
  const sourceIds = new Set(decision.sources.filter(item => /^https?:\/\//.test(item.sourceUrl)).map(item => item.id));
  const recommendations = decision.recommendations.map(row => {
    const offer = decision.offers.find(item => item.id === row.offerId && item.variantId === row.variantId);
    const selected = decision.variants.find(item => item.id === row.variantId)!;
    const scoped = decision.claims.filter(item => row.claimIds.includes(item.id) && selected.legacyIds.includes(item.rawDeviceId)
      && item.subject.id === (item.subject.type === "variant" ? selected.id : row.deviceId)
      && (item.status === "verified" || item.status === "reported") && item.value != null
      && item.evidenceIds.some(id => sourceIds.has(id)));
    const rationaleClaimIds = predicates.flatMap(predicate => {
      const matches = scoped.filter(item => item.predicate === predicate);
      if (new Set(matches.map(item => item.value)).size !== 1) return [];
      return [(matches.find(item => item.status === "verified") ?? matches[0]).id];
    }).slice(0, 8);
    const tradeoffs = row.tradeoffs.filter(text => !row.utility.basis.includes(text)
      && !row.constraintResults.some(item => item.reason === text)).slice(0, 4);
    return { deviceId: row.deviceId, model: row.model, brand: row.brand, ...variant(selected),
      utility: row.utility, tradeoffs, priceText: row.priceText,
      storageReview: decision.evidenceReviews?.find(item => item.variantId === row.variantId)?.status ?? "missing",
      purchaseReadiness: row.purchaseReadiness, offer: offer ? quote(offer, decision.claims) : null,
      constraints: row.constraintResults, rationaleClaimIds };
  });
  const original = assessment?.upgrade;
  const upgrade = original && {
    ...original, comparableFacts: original.comparableFacts.slice(0, 6), comparableFactCount: original.comparableFacts.length,
    groundedBenefits: original.groundedBenefits.slice(0, 6), groundedBenefitCount: original.groundedBenefits.length,
  };
  const evidenceIds = new Set([
    ...recommendations.flatMap(row => [...row.rationaleClaimIds, ...row.constraints.flatMap(item => item.claimIds)]),
    ...[...upgrade?.currentAssessments ?? [], ...upgrade?.comparableFacts ?? [], ...upgrade?.groundedBenefits ?? [],
      ...upgrade?.resolvedRequirements ?? []].flatMap(row => row.claimIds),
  ]);
  const claims = [...new Map([...decision.claims, ...assessment?.evidence.claims ?? []]
    .filter(item => evidenceIds.has(item.id)).map(item => [item.id, fact(item)])).values()];
  const sourceRows = [...new Map([...decision.sources, ...assessment?.evidence.sources ?? []].map(item => [item.id, item])).values()];
  return { snapshotId, market: "CN", status, budget, questions, assumptions, preference, recommendations, upgrade,
    modelCalls: decision.trace.modelCalls, excludedBrands: decision.input.excludedBrands ?? [],
    exclusions: exclusionSummary ?? { count: excluded.length, keys: [...new Set(excluded.flatMap(row => row.constraints.map(c => c.key)))] },
    claims, sources: sources(sourceRows, [...claims.flatMap(item => item.sourceIds), ...recommendations.flatMap(row => row.offer?.sourceId ? [row.offer.sourceId] : [])]) };
}

function execute(name: DeviceToolName, input: Input, now: string) {
  if (name === "search_devices") {
    const query = normalizeSearch(input.query!);
    const matches = entries.filter(row => query && (!input.category || input.category === row.category)
      && [row.id, row.model, row.brand + row.model, row.seriesLabel, ...row.searchNames].some(value => normalizeSearch(value).includes(query)));
    matches.sort((a, b) => Number(normalizeSearch(b.model) === query) - Number(normalizeSearch(a.model) === query));
    return { total: matches.length, devices: matches.slice(0, input.limit ?? 6).map(summary) };
  }
  if (name === "recommend_devices" || name === "evaluate_upgrade") return advise(input, now);
  return lookup(name, input, now);
}

type ErrorCode = "UNKNOWN_TOOL" | "INVALID_INPUT" | "UNKNOWN_DEVICE" | "UNKNOWN_VARIANT" | "OUTPUT_LIMIT" | "UNAVAILABLE";
const failure = (code: ErrorCode) => ({ version: DEVICE_TOOL_VERSION, ok: false as const, error: { code } });
export function callDeviceTool(name: string, input: unknown) {
  const tool = definitions.find(item => item.name === name);
  if (!tool) return failure("UNKNOWN_TOOL");
  try {
    if (!accepts(tool.inputSchema, input)) return failure("INVALID_INPUT");
    if (input.requiredBrands?.some(brand => input.excludedBrands?.includes(brand))) return failure("INVALID_INPUT");
    if (input.query && !normalizeSearch(input.query)) return failure("INVALID_INPUT");
    const ids = input.deviceIds ?? input.currentDeviceIds ?? (input.deviceId ? [input.deviceId] : []);
    if ([...ids, ...input.excludedDeviceIds ?? []].some(id => !resolveDecisionDevice(id))) return failure("UNKNOWN_DEVICE");
    if (new Set(ids.map(id => resolveDecisionDevice(id)!.category).concat(input.category ? [input.category] : [])).size > 1)
      return failure("INVALID_INPUT");
    const now = new Date().toISOString();
    if (input.variantId && !buildDecisionCatalog([input.deviceId!], now).variants.some(item => item.id === input.variantId))
      return failure("UNKNOWN_VARIANT");
    const data = execute(tool.name, input, now);
    const json = JSON.stringify(data);
    if (Buffer.byteLength(json) > 96 * 1024) return failure("OUTPUT_LIMIT");
    return { version: DEVICE_TOOL_VERSION, ok: true as const, evaluatedAt: now, data: JSON.parse(json) as typeof data };
  } catch {
    return failure("UNAVAILABLE");
  }
}
