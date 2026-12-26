import { DEFAULT_DECISION_FRESHNESS_POLICY, priceBatchAt, isPriceStale } from "@/lib/price-snapshots";
import "server-only";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deserialize } from "node:v8";
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { allDevices, allDevicesFlat, catalogDevicesFlat, getCatalogDevice, type DbDevice, type DeviceBenchmark, type FlattenedDevice, type PriceField, type DeviceConfiguration, type SpecField } from "@/lib/devices-db";
import { configurationKey, getPriceConfiguration, getValidPriceFields, type DeviceConfiguration as CanonicalConfiguration } from "@/lib/device-configurations";
import { getDeviceModelId } from "@/lib/device-models";

export type EvidenceStatus = "verified" | "reported" | "estimated" | "conflicting" | "missing" | "stale" | "failed";
export type ConstraintStatus = "pass" | "fail" | "unknown";
export type SourceSnapshot = { id: string; sourceUrl: string; verifiedAt?: string; fetchedAt?: string; publishedAt?: string; rawText?: string; rawTextTruncated?: boolean; sourceType?: "official" | "reference"; evidenceKind: "excerpt" | "summary" | "unknown"; hash?: string };
export type Claim = { id: string; subject: { type: "device" | "variant"; id: string }; rawDeviceId: string; predicate: string; value: unknown; unit?: string; scope?: Record<string, unknown>; evidenceIds: string[]; status: EvidenceStatus;
  provenance?: { adapter: string; bindingClaimId: string; excerptHash: string; sourceSnapshotHash: string; observedAt: string; span: { start: number; end: number; text: string } } };
export function markClaimConflicts(claims: Claim[]): Claim[] {
  const groups = new Map<string, Claim[]>();
  for (const claim of claims) {
    const key = stable([claim.subject.type, claim.subject.id, claim.rawDeviceId, claim.predicate, claim.scope ?? null]), rows = groups.get(key) ?? [];
    rows.push(claim); groups.set(key, rows);
  }
  const conflicting = new Set<string>();
  for (const rows of groups.values()) if (rows.length > 1 && new Set(rows.map(claim => stable(claim.value))).size > 1) for (const claim of rows) conflicting.add(claim.id);
  return claims.map(claim => conflicting.has(claim.id) ? { ...claim, status: "conflicting" } : claim);
}
export type DecisionDevice = { id: string; brand: string; model: string; variant: string; category: string; releaseYear: number; legacyIds: string[]; raw: FlattenedDevice };
export type ExactConfiguration = CanonicalConfiguration & Pick<DeviceConfiguration, "chip" | "cpuCores" | "gpuCores" | "evidence">;
type QuoteConfiguration = CanonicalConfiguration & Partial<Pick<DeviceConfiguration, "chip" | "cpuCores" | "gpuCores" | "evidence">>;
export type CanonicalVariant = { id: string; deviceId: string; exactConfiguration: ExactConfiguration | null; quoteConfiguration?: QuoteConfiguration; identityStatus: "exact" | "unresolved"; legacyIds: string[] };
export type OfferSnapshot = { id: string; rawDeviceId: string; variantId: string; condition: "new" | "used" | "refurbished" | "unknown"; conditionText: string; priceKind: "current" | "historical" | "launch"; originalPriceKind: "current" | "used" | "launch"; market?: string; configuration: QuoteConfiguration | null; configurationText: string | null; itemPrice: { amount: number; currency: string }; shipping: number | null; tax: number | null; mandatoryFees: number | null; landedTotal: number | null; completeness: "incomplete" | "complete"; observedAt?: string; stock: "unknown" | "in_stock" | "out_of_stock" | "preorder"; stockCheckedAt?: string; discountEligibility: { status: "unknown" | "unconditional" | "conditional"; description?: string }; refurbishedDetails: { provider?: string; grade?: string; warranty?: string; batteryHealth?: string } | null; sourceId: string | null; claimId: string; stale: boolean };
export function isEstimatedOffer(offer: Pick<OfferSnapshot, "conditionText">): boolean { return /预估|估算/.test(offer.conditionText); }
export type MerchantSKU = { id: string; variantId: string; merchantKey: string; sourceId: string };
export type DecisionFreshnessPolicy = { currentDays: number; usedDays: number };
export { DEFAULT_DECISION_FRESHNESS_POLICY };
export type DecisionCatalog = { devices: DecisionDevice[]; variants: CanonicalVariant[]; offers: OfferSnapshot[]; claims: Claim[]; sources: SourceSnapshot[]; merchantSkus: MerchantSKU[]; snapshotId: string; coverage: { rawDeviceCount: number; catalogDeviceCount: number; variantCount: number; offerCount: number; validCurrentCount: number; validUsedCount: number; rawUnionCount: number; overlapCount: number; freshOfferCount: number; freshByCondition: Record<OfferSnapshot["condition"], number>; stockKnownCount: number; configurationEvidenceCount: number } };

/** Validate persisted or externally loaded offer objects before they reach decision logic. */
export function validateOfferSnapshot(value: unknown): value is OfferSnapshot {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const offer = value as Record<string, unknown>;
  const finiteAmount = (amount: unknown) => typeof amount === "number" && Number.isFinite(amount) && amount >= 0
    && Number.isSafeInteger(Math.round(amount * 100)) && Math.abs(amount * 100 - Math.round(amount * 100)) < 1e-7;
  const optionalFinite = (amount: unknown) => amount === null || finiteAmount(amount);
  const item = offer.itemPrice as Record<string, unknown> | null;
  const discount = offer.discountEligibility as Record<string, unknown> | null;
  const refurb = offer.refurbishedDetails;
  const knownEnum = (item: unknown, values: string[]) => typeof item === "string" && values.includes(item);
  if (typeof offer.id !== "string" || typeof offer.rawDeviceId !== "string" || typeof offer.variantId !== "string" || typeof offer.claimId !== "string"
    || !knownEnum(offer.condition, ["new", "used", "refurbished", "unknown"]) || typeof offer.conditionText !== "string"
    || !knownEnum(offer.priceKind, ["current", "historical", "launch"]) || !knownEnum(offer.originalPriceKind, ["current", "used", "launch"])
    || !item || !finiteAmount(item.amount) || typeof item.currency !== "string" || !item.currency
    || !optionalFinite(offer.shipping) || !optionalFinite(offer.tax) || !optionalFinite(offer.mandatoryFees) || !optionalFinite(offer.landedTotal)
    || !knownEnum(offer.completeness, ["incomplete", "complete"]) || !knownEnum(offer.stock, ["unknown", "in_stock", "out_of_stock", "preorder"])
    || typeof offer.stale !== "boolean" || !(offer.sourceId === null || typeof offer.sourceId === "string")
    || !(offer.market === undefined || typeof offer.market === "string") || !(offer.configurationText === null || typeof offer.configurationText === "string")
    || !(offer.observedAt === undefined || (typeof offer.observedAt === "string" && Number.isFinite(Date.parse(offer.observedAt))))
    || !(offer.stockCheckedAt === undefined || (typeof offer.stockCheckedAt === "string" && Number.isFinite(Date.parse(offer.stockCheckedAt))))
    || !discount || !knownEnum(discount.status, ["unknown", "unconditional", "conditional"])
    || !(discount.description === undefined || typeof discount.description === "string")) return false;
  if (offer.completeness === "complete" && (offer.shipping === null || offer.tax === null || offer.mandatoryFees === null || offer.landedTotal === null)) return false;
  if (offer.completeness === "complete" && discount.status === "unconditional") {
    const expected = Math.round(((item.amount as number) + (offer.shipping as number) + (offer.tax as number) + (offer.mandatoryFees as number)) * 100);
    if (!Number.isSafeInteger(expected) || Math.round((offer.landedTotal as number) * 100) !== expected) return false;
  }
  if (offer.stock !== "unknown" && (!offer.observedAt || offer.stockCheckedAt !== offer.observedAt)) return false;
  if (refurb !== null && (!refurb || typeof refurb !== "object" || Array.isArray(refurb) || Object.values(refurb).some(entry => typeof entry !== "string"))) return false;
  if (offer.configuration !== null) {
    const config = offer.configuration as Record<string, unknown>;
    if (!config || typeof config !== "object" || typeof config.memory !== "string" || !config.memory.trim()
      || typeof config.storage !== "string" || !config.storage.trim()) return false;
  }
  return true;
}

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const stable = (value: unknown): string => JSON.stringify(value, (_key, item) => {
  if (!item || typeof item !== "object" || Array.isArray(item)) return item;
  const ordered = Object.create(null);
  for (const key of Object.keys(item).sort((a, b) => a.localeCompare(b))) ordered[key] = item[key];
  return ordered;
});
const idFor = (kind: string, value: unknown) => `${kind}:${hash(stable(value))}`;
const sourceKey = (url: string, source: Partial<SourceSnapshot>, evidenceKind: SourceSnapshot["evidenceKind"], contentIdentity?: unknown) => ({ url, ...source, evidenceKind, contentIdentity: contentIdentity ?? null });
export function getDecisionSourceId(url: string, metadata: Partial<SourceSnapshot>, evidenceKind: SourceSnapshot["evidenceKind"], sourceSnapshotHash?: string, rawText?: string): string {
  return idFor("source", sourceKey(url, metadata, evidenceKind, { sourceSnapshotHash: sourceSnapshotHash ?? null, rawTextHash: rawText === undefined ? null : hash(rawText) }));
}
const configIdentity = (configuration: QuoteConfiguration | null) => configuration && ({
  memory: configuration.memory, storage: configuration.storage,
  chip: "chip" in configuration ? configuration.chip ?? null : null,
  cpuCores: "cpuCores" in configuration ? configuration.cpuCores ?? null : null,
  gpuCores: "gpuCores" in configuration ? configuration.gpuCores ?? null : null,
});

const rawById = new Map(allDevices.map(device => [device.id, device]));
const flatById = new Map(allDevicesFlat.map(device => [device.id, device]));
const mappedLegacyIds = new Map<string, string[]>();
for (const raw of allDevices) {
  const catalogId = getDeviceModelId(raw.id), ids = mappedLegacyIds.get(catalogId) ?? [];
  ids.push(raw.id); mappedLegacyIds.set(catalogId, ids);
}

/** Resolve only registered source IDs; caller-provided objects and guessed IDs are never accepted. */
export function resolveDecisionDevice(id: string): DecisionDevice | null {
  const raw = rawById.get(id), flat = flatById.get(id), catalog = getCatalogDevice(id);
  if (!raw || !flat || !catalog) return null;
  const canonicalId = getDeviceModelId(id);
  return { id: canonicalId, brand: catalog.brand, model: catalog.model, variant: catalog.variant, category: catalog.category,
    releaseYear: catalog.releaseYear, legacyIds: [...(mappedLegacyIds.get(canonicalId) ?? [id])].sort(), raw: flat };
}

type SourceField = SpecField<unknown> | PriceField;
const fieldEvidenceStatus = (field: SourceField | undefined): EvidenceStatus => {
  if (!field || field.value == null) return "missing";
  if (field.confidence < 0.5) return "estimated";
  if (field.sourceType === "official" && field.evidenceKind === "excerpt" && field.sourceSnapshotHash) return "verified";
  if (field.sourceType === "reference" || field.evidenceKind === "summary" || field.summaryText) return "reported";
  return "reported";
};

function buildDecisionCatalogBase(deviceIds?: string[], now = new Date().toISOString(), policy: DecisionFreshnessPolicy = DEFAULT_DECISION_FRESHNESS_POLICY): DecisionCatalog {
  const chosen = deviceIds === undefined ? allDevices : deviceIds.map(id => rawById.get(id)).filter((item): item is DbDevice => Boolean(item));
  const uniqueRaw = [...new Map(chosen.map(device => [device.id, device])).values()].sort((a, b) => a.id.localeCompare(b.id));
  const selectedCatalogIds = new Set(uniqueRaw.map(device => getDeviceModelId(device.id)));
  const devices = catalogDevicesFlat.filter(device => selectedCatalogIds.has(device.id)).map(device => resolveDecisionDevice(device.id)!).sort((a, b) => a.id.localeCompare(b.id));
  const variantsById = new Map<string, CanonicalVariant>();
  const variantsByRaw = new Map<string, CanonicalVariant[]>();
  const indexVariant = (variant: CanonicalVariant) => {
    if (variantsById.has(variant.id)) return;
    variantsById.set(variant.id, variant);
    const rawId = variant.legacyIds[0];
    const rows = variantsByRaw.get(rawId) ?? [];
    rows.push(variant);
    variantsByRaw.set(rawId, rows);
  };
  for (const raw of uniqueRaw) {
    const catalogId = getDeviceModelId(raw.id);
    // A catalog option list is not a proof of SKU combinations. Exact variants come only from
    // an explicit configuration record; quote text stays unresolved when no pair is bound.
    const configs: DeviceConfiguration[] = raw.configurations?.length ? raw.configurations : [];
    const rows: (DeviceConfiguration | CanonicalConfiguration | null)[] = configs.length ? configs : [null];
    for (const sourceConfig of rows) {
      const config: ExactConfiguration | null = sourceConfig ? { ...sourceConfig, key: configurationKey(sourceConfig.memory, sourceConfig.storage) } : null;
      const variantIdentity = { deviceId: catalogId, rawDeviceId: raw.id, configuration: configIdentity(config) };
      const variantId = idFor("variant", variantIdentity);
      indexVariant({ id: variantId, deviceId: catalogId, exactConfiguration: config, identityStatus: config ? "exact" : "unresolved", legacyIds: [raw.id] });
    }
  }
  const getVariantId = (rawId: string, config: QuoteConfiguration | null | undefined) => {
    const candidates = (variantsByRaw.get(rawId) ?? []).filter(variant => config
      ? variant.exactConfiguration?.memory === config.memory && variant.exactConfiguration.storage === config.storage
        && (!config.chip || variant.exactConfiguration.chip === config.chip)
        && (config.cpuCores === undefined || variant.exactConfiguration.cpuCores === config.cpuCores)
        && (config.gpuCores === undefined || variant.exactConfiguration.gpuCores === config.gpuCores)
      : variant.identityStatus === "unresolved");
    if (candidates.length === 1) return candidates[0].id;
    if (!config) return undefined;
    const deviceId = getDeviceModelId(rawId), id = idFor("variant", { deviceId, rawDeviceId: rawId, quoteConfiguration: configIdentity(config) });
    indexVariant({ id, deviceId, exactConfiguration: null, quoteConfiguration: config, identityStatus: "unresolved", legacyIds: [rawId] });
    return id;
  };
  const sources = new Map<string, SourceSnapshot>(), claims: Claim[] = [], offers: OfferSnapshot[] = [];
  const addSource = (field: SourceField | DeviceBenchmark | undefined, fallbackUrl: string): string | null => {
    const record = field as (Partial<SourceField> & Partial<DeviceBenchmark>) | undefined;
    const url = record?.sourceUrl || fallbackUrl;
    if (!url) return null;
    const evidenceKind = record?.evidenceKind ?? (record?.summaryText ? "summary" : "unknown");
    const rawTextLimit = 500, rawText = record?.rawText;
    const metadata: Partial<SourceSnapshot> = { ...(record?.verifiedAt ? { verifiedAt: record.verifiedAt } : {}), ...(record?.fetchedAt ? { fetchedAt: record.fetchedAt } : {}),
      ...(record?.publishedAt ? { publishedAt: record.publishedAt } : {}), ...(rawText ? { rawText: rawText.slice(0, rawTextLimit), ...(rawText.length > rawTextLimit ? { rawTextTruncated: true } : {}) } : {}), ...(record?.sourceType ? { sourceType: record.sourceType } : {}) };
    const identityMetadata = { ...(metadata.verifiedAt ? { verifiedAt: metadata.verifiedAt } : {}), ...(metadata.fetchedAt ? { fetchedAt: metadata.fetchedAt } : {}),
      ...(metadata.publishedAt ? { publishedAt: metadata.publishedAt } : {}), ...(metadata.sourceType ? { sourceType: metadata.sourceType } : {}) };
    const id = getDecisionSourceId(url, identityMetadata, evidenceKind, record?.sourceSnapshotHash, rawText);
    sources.set(id, { id, sourceUrl: url, ...metadata, evidenceKind, ...(record?.sourceSnapshotHash ? { hash: record.sourceSnapshotHash } : {}) });
    return id;
  };
  const addClaim = (subject: Claim["subject"], predicate: string, field: SourceField | undefined, fallbackUrl: string, rawDeviceId: string, scope?: Record<string, unknown>) => {
    const sourceId = addSource(field, fallbackUrl), claim: Claim = { id: idFor("claim", { subject, rawDeviceId, predicate, value: field?.value ?? null, sourceId, scope: scope ?? null }), subject, rawDeviceId, predicate, value: field?.value ?? null,
      ...(scope ? { scope } : {}),
      ...(field?.unit ? { unit: field.unit } : {}), evidenceIds: sourceId && sources.has(sourceId) ? [sourceId] : [], status: fieldEvidenceStatus(field) };
    claims.push(claim); return claim;
  };
  for (const raw of uniqueRaw) {
    const deviceId = getDeviceModelId(raw.id);
    for (const [predicate, field] of Object.entries(raw.specs)) {
      if (!field) continue;
      addClaim({ type: "device", id: deviceId }, predicate, field, "", raw.id);
    }
    for (const benchmark of raw.benchmarks ?? []) {
      const benchmarkEvidence = benchmark as DeviceBenchmark & { sourceType?: "official" | "reference" };
      const sourceId = addSource(benchmarkEvidence, benchmark.sourceUrl);
      const predicate = `benchmark:${benchmark.metric}:${benchmark.provider}:${benchmark.protocolVersion}`;
      claims.push({ id: idFor("claim", { subject: { type: "device", id: deviceId }, rawDeviceId: raw.id, predicate, value: benchmark.score, sourceId }),
        subject: { type: "device", id: deviceId }, rawDeviceId: raw.id, predicate, value: benchmark.score, unit: benchmark.metric,
        evidenceIds: sourceId && sources.has(sourceId) ? [sourceId] : [], status: benchmarkEvidence.sourceType === "official" && benchmark.sourceSnapshotHash && benchmark.fetchedAt ? "verified" : sourceId ? "reported" : "missing" });
    }
    for (const config of raw.configurations ?? []) {
      const canonicalConfig = { ...config, key: configurationKey(config.memory, config.storage) };
      const variantId = getVariantId(raw.id, canonicalConfig);
      if (variantId && config.evidence) addClaim({ type: "variant", id: variantId }, "configuration", config.evidence, raw.specs.chip?.sourceUrl ?? "", raw.id);
    }
    const flat = flatById.get(raw.id)!;
    const candidatePrices: Array<{ price: PriceField; priceKind: "current" | "used" | "launch"; configuration: QuoteConfiguration | null; variantId: string | undefined }> = [];
    for (const kind of ["current", "used"] as const) {
      const fields = getValidPriceFields(flat, kind, Date.parse(now));
      for (const price of fields) {
        const config = getPriceConfiguration(flat, price);
        const variantId = getVariantId(raw.id, config);
        candidatePrices.push({ price, priceKind: kind, configuration: config, variantId });
      }
    }
    for (const price of flat.launchPrices ?? []) {
      const config = getPriceConfiguration(flat, price);
      candidatePrices.push({ price, priceKind: "launch", configuration: config, variantId: getVariantId(raw.id, config) });
    }
    for (const { price, priceKind, configuration, variantId } of candidatePrices) {
      if (!variantId || typeof price.value !== "number" || !Number.isFinite(price.value) || price.value <= 0) continue;
      const conditionText = price.condition ?? "", condition: OfferSnapshot["condition"] = /翻新|官翻|refurb/i.test(conditionText) ? "refurbished" : /二手|成新|准新|拆封|开封|退货|资源机|官换/i.test(conditionText) ? "used" : /全新/.test(conditionText) ? "new" : "unknown";
      const stockNegated = /未核验.{0,6}(?:现货|有货)|不保证.{0,6}(?:现货|有货)|无现货/.test(conditionText);
      const stockState: OfferSnapshot["stock"] = /预售|接受预订|可预订/.test(conditionText) ? "preorder" : /暂时缺货|无货|缺货|售罄/.test(conditionText) ? "out_of_stock" : !stockNegated && /现货|有货|库存充足/.test(conditionText) ? "in_stock" : "unknown";
      const stock: OfferSnapshot["stock"] = price.observedAt ? stockState : "unknown";
      const stale = priceKind !== "launch" && isPriceStale(price.observedAt, priceKind, Date.parse(now), policy);
      const effectiveKind: OfferSnapshot["priceKind"] = priceKind === "launch" ? "launch" : stale ? "historical" : "current";
      const priceScope = { originalPriceKind: priceKind, condition, market: price.market ?? null, observedAt: price.observedAt ?? null, configuration: configIdentity(configuration) };
      const claim = addClaim({ type: "variant", id: variantId }, "price", price, flat.sourceUrl, raw.id, priceScope);
      const sourceId = claim.evidenceIds[0] ?? null;
      if (isEstimatedOffer({ conditionText })) claim.status = "estimated";
      offers.push({ id: idFor("offer", { rawDeviceId: raw.id, variantId, originalPriceKind: priceKind, conditionText, amount: price.value, currency: price.unit ?? "CNY", market: price.market ?? null, configuration: configIdentity(configuration), sourceId, observedAt: price.observedAt ?? null }), rawDeviceId: raw.id, variantId, condition, conditionText, priceKind: effectiveKind, originalPriceKind: priceKind,
        ...(price.market ? { market: price.market } : {}), configuration, configurationText: price.configuration ?? null,
        itemPrice: { amount: price.value, currency: price.unit ?? "CNY" }, shipping: null, tax: null, mandatoryFees: null, landedTotal: null, completeness: "incomplete", discountEligibility: { status: "unknown" }, refurbishedDetails: null,
        ...(price.observedAt ? { observedAt: price.observedAt, ...(stock !== "unknown" ? { stockCheckedAt: price.observedAt } : {}) } : {}), stock, sourceId, claimId: claim.id, stale });
    }
  }
  const uniqueOffers = [...new Map(offers.map(offer => [offer.id, offer])).values()].sort((a, b) => a.id.localeCompare(b.id));
  const conflictCheckedClaims = markClaimConflicts(claims);
  const merchantSkus: MerchantSKU[] = [];
  const currentRawIds = new Set(uniqueOffers.filter(offer => offer.originalPriceKind === "current" && offer.condition === "new").map(offer => offer.rawDeviceId));
  const usedRawIds = new Set(uniqueOffers.filter(offer => offer.originalPriceKind === "used").map(offer => offer.rawDeviceId));
  const rawUnionCount = new Set([...currentRawIds, ...usedRawIds]).size;
  const freshByCondition = { new: 0, used: 0, refurbished: 0, unknown: 0 };
  for (const offer of uniqueOffers) if (offer.priceKind !== "launch" && !offer.stale) freshByCondition[offer.condition]++;
  const validCurrentCount = currentRawIds.size;
  const validUsedCount = usedRawIds.size;
  const catalog = { devices, variants: [...variantsById.values()].sort((a, b) => a.id.localeCompare(b.id)), offers: uniqueOffers, claims: [...new Map(conflictCheckedClaims.map(claim => [claim.id, claim])).values()].sort((a, b) => a.id.localeCompare(b.id)),
    sources: [...sources.values()].sort((a, b) => a.id.localeCompare(b.id)), merchantSkus,
    coverage: { rawDeviceCount: uniqueRaw.length, catalogDeviceCount: devices.length, variantCount: variantsById.size, offerCount: uniqueOffers.length, validCurrentCount, validUsedCount, rawUnionCount,
      overlapCount: [...currentRawIds].filter(id => usedRawIds.has(id)).length, freshOfferCount: uniqueOffers.filter(offer => offer.priceKind !== "launch" && !offer.stale).length, freshByCondition, stockKnownCount: uniqueOffers.filter(offer => offer.stock !== "unknown").length,
      configurationEvidenceCount: claims.filter(claim => claim.predicate === "configuration" && claim.evidenceIds.length > 0).length } };
  const sourceIds = new Set(catalog.sources.map(source => source.id)), deviceIdsInCatalog = new Map(catalog.devices.map(device => [device.id, device]));
  const claimById = new Map(catalog.claims.map(claim => [claim.id, claim]));
  for (const claim of catalog.claims) {
    if (claim.evidenceIds.some(id => !sourceIds.has(id))) throw new Error(`${claim.id}: evidence source is outside this catalog`);
    const scope = claim.subject.type === "device" ? deviceIdsInCatalog.get(claim.subject.id)?.legacyIds : variantsById.get(claim.subject.id)?.legacyIds;
    if (!scope?.includes(claim.rawDeviceId)) throw new Error(`${claim.id}: raw-device scope does not match its subject`);
  }
  for (const offer of catalog.offers) {
    const claim = claimById.get(offer.claimId);
    if (!variantsById.has(offer.variantId) || !claim || claim.subject.type !== "variant" || claim.subject.id !== offer.variantId || claim.rawDeviceId !== offer.rawDeviceId
      || (offer.sourceId !== null && !sourceIds.has(offer.sourceId))) throw new Error(`${offer.id}: offer evidence or variant scope is outside this catalog`);
  }
  return { ...catalog, snapshotId: "" };
}

type CatalogFacts = { catalog: DecisionCatalog; sourceSnapshotHash: string };
const catalogCache = new Map<string, CatalogFacts & { evaluated?: DecisionCatalog }>();
const fullScope = [...rawById.keys()].sort();
const fullScopeKey = JSON.stringify(fullScope);
const MAX_CATALOG_CACHE_ENTRIES = 16;
// 输入来自 structuredClone 或快照解码。先冻结父节点，遇到共享对象即可跳过重复遍历。
function freezeTree<T>(value: T): T {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  if (Array.isArray(value)) {
    for (const child of value) freezeTree(child);
  } else {
    for (const key of Object.keys(value)) freezeTree((value as Record<string, unknown>)[key]);
  }
  return value;
}

function prepareCatalog(scope: string[], now: string, policy: DecisionFreshnessPolicy): CatalogFacts {
  const built = buildDecisionCatalogBase(scope, now, policy);
  const catalog = structuredClone(built);
  catalog.offers = catalog.offers.map(offer => ({ ...offer, stale: false, priceKind: offer.originalPriceKind === "launch" ? "launch" : "current" }));
  catalog.coverage.freshOfferCount = 0;
  const rawUnionCount = new Set([...catalog.offers.filter(offer => offer.originalPriceKind === "current" || offer.originalPriceKind === "used").map(offer => offer.rawDeviceId)]).size;
  const freshByCondition = { new: 0, used: 0, refurbished: 0, unknown: 0 };
  catalog.coverage = { ...catalog.coverage, rawUnionCount, freshByCondition, configurationEvidenceCount: catalog.claims.filter(claim => claim.predicate === "configuration" && claim.evidenceIds.length > 0).length };
  const sourceSnapshotHash = idFor("source-snapshot", {
    devices: catalog.devices.map(device => [device.id, device.brand, device.model, device.variant, device.category, device.releaseYear, device.legacyIds]),
    variants: catalog.variants.map(variant => [variant.id, variant.identityStatus, variant.legacyIds, configIdentity(variant.exactConfiguration), configIdentity(variant.quoteConfiguration ?? null)]),
    offers: catalog.offers.map(offer => offer.id), claims: catalog.claims.map(claim => [claim.id, claim.status, claim.evidenceIds]),
    sources: catalog.sources.map(source => source.id), merchantSkus: catalog.merchantSkus.map(sku => sku.id),
    coverage: { ...catalog.coverage, freshOfferCount: 0 },
  });
  return { catalog: freezeTree(catalog), sourceSnapshotHash };
}

/** 生产构建只固化目录事实。请求时间决定可用的报价批次和时效。 */
export function prepareDecisionSnapshot(now: string) {
  return {
    batch: priceBatchAt(Date.parse(now)),
    facts: prepareCatalog(fullScope, now, DEFAULT_DECISION_FRESHNESS_POLICY),
  };
}

function loadBuildSnapshot(batch: number): CatalogFacts | undefined {
  const expected = process.env.DECISION_CATALOG_SHA256;
  if (!expected) return;
  try {
    const bytes = readFileSync(join(process.cwd(), "generated/decision-catalog.gz"));
    if (createHash("sha256").update(bytes).digest("hex") !== expected) return;
    const snapshot: ReturnType<typeof prepareDecisionSnapshot> = deserialize(gunzipSync(bytes, { maxOutputLength: 64 * 1024 * 1024 }));
    if (snapshot.batch !== batch) return;
    return { ...snapshot.facts, catalog: freezeTree(snapshot.facts.catalog) };
  } catch {
    // 文件缺失或运行环境无法解码时，沿用原有构建和校验流程。
    return;
  }
}

export type CatalogTiming = { source?: "snapshot" | "build" | "memory"; ms?: number };

/** Reuse immutable source facts; recompute time-sensitive offer state for each evaluation. */
export function buildDecisionCatalog(deviceIds?: string[], now = new Date().toISOString(), policy: DecisionFreshnessPolicy = DEFAULT_DECISION_FRESHNESS_POLICY, timings?: CatalogTiming): DecisionCatalog {
  const nowMs = Date.parse(now);
  if (!Number.isFinite(nowMs)) throw new Error("Invalid decision catalog clock");
  if (!Number.isFinite(policy.currentDays) || policy.currentDays < 0 || !Number.isFinite(policy.usedDays) || policy.usedDays < 0) throw new Error("Invalid decision freshness policy");
  const scope = deviceIds === undefined ? fullScope : [...new Set(deviceIds.filter(id => rawById.has(id)))].sort();
  const scopeKey = scope === fullScope ? fullScopeKey : JSON.stringify(scope);
  const batch = priceBatchAt(nowMs);
  const cacheKey = JSON.stringify([policy, batch]) + scopeKey;
  let entry = catalogCache.get(cacheKey);
  if (entry) {
    if (timings) timings.source = "memory";
    catalogCache.delete(cacheKey);
    catalogCache.set(cacheKey, entry);
  } else {
    const snapshot = scopeKey === fullScopeKey ? loadBuildSnapshot(batch) : undefined;
    if (timings) timings.source = snapshot ? "snapshot" : "build";
    entry = snapshot ?? prepareCatalog(scope, now, policy);
    catalogCache.set(cacheKey, entry);
    if (catalogCache.size > MAX_CATALOG_CACHE_ENTRIES) catalogCache.delete(catalogCache.keys().next().value!);
  }
  const staleAt = (offer: OfferSnapshot) => offer.originalPriceKind !== "launch" && isPriceStale(offer.observedAt, offer.originalPriceKind, nowMs, policy);
  // 在相同报价批次和时效策略下，只有报价过期状态会随时间变化。
  if (entry.evaluated?.offers.every(offer => offer.stale === staleAt(offer))) return entry.evaluated;
  const offers = entry.catalog.offers.map(offer => {
    const stale = staleAt(offer);
    const priceKind: OfferSnapshot["priceKind"] = offer.originalPriceKind === "launch" ? "launch" : stale ? "historical" : "current";
    return stale === offer.stale && priceKind === offer.priceKind ? offer : Object.freeze({ ...offer, stale, priceKind });
  });
  const freshByCondition: DecisionCatalog["coverage"]["freshByCondition"] = { new: 0, used: 0, refurbished: 0, unknown: 0 };
  for (const offer of offers) if (offer.priceKind !== "launch" && !offer.stale) freshByCondition[offer.condition]++;
  const coverage = Object.freeze({ ...entry.catalog.coverage, freshOfferCount: offers.filter(offer => offer.priceKind !== "launch" && !offer.stale).length, freshByCondition: Object.freeze(freshByCondition) });
  const freshness = offers.map(offer => [offer.id, offer.stale, offer.priceKind]);
  const snapshotId = idFor("snapshot", { sourceSnapshotHash: entry.sourceSnapshotHash, policy, freshness });
  entry.evaluated = Object.freeze({ ...entry.catalog, offers: Object.freeze(offers), coverage, snapshotId }) as unknown as DecisionCatalog;
  return entry.evaluated;
}
