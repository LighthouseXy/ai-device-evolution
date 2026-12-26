import "server-only";
import { createHash } from "node:crypto";
import manifest from "@/data/device-data-manifest.json";
import type { Claim, DecisionCatalog, SourceSnapshot, CanonicalVariant } from "@/lib/decision-domain";

export const FIELD_ADAPTER = "registered-configuration-storage-v1";
export const LOCAL_FIELD_POLICY = Object.freeze({ maxVariants: 12, maxAgeDays: 365 });
export type FieldProposal = {
  adapter: typeof FIELD_ADAPTER; predicate: "storage"; value: number; unit: "GB";
  rawDeviceId: string; variantId: string;
  configuration: { memory: string; storage: string };
  sourceId: string; sourceUrl: string; observedAt: string;
  excerptHash: string; sourceSnapshotHash: string;
  span: { start: number; end: number; text: string };
  bindingClaimId: string;
};
export type FieldReview = {
  variantId: string; status: "promoted" | "missing" | "failed" | "conflicting" | "stale";
  reason: string; proposal?: FieldProposal; claim?: Claim;
};
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const supported = (claim: Claim) => ["verified", "reported"].includes(claim.status);
const size = (value: string) => {
  const match = value.match(/^(\d+(?:\.\d+)?)\s*(GB|TB)$/i);
  return match ? Number(match[1]) * (match[2].toUpperCase() === "TB" ? 1024 : 1) : null;
};

// shortcut: only one explicit RAM + storage pair; chip/core variants and ambiguous excerpts need their own adapter.
function pair(text: string) {
  if (/不支持|未提供|不提供|不存在|取消|假设|rumou?r|unavailable|not available|not supported|without/i.test(text)) return null;
  const matches = [...text.matchAll(/(?<![\d.])(\d+(?:\.\d+)?)\s*(GB|TB)\s*\+\s*(\d+(?:\.\d+)?)\s*(GB|TB)(?![A-Za-z\d])/gi)];
  if (matches.length !== 1) return null;
  const match = matches[0];
  return { memory: size(`${match[1]}${match[2]}`), storage: size(`${match[3]}${match[4]}`),
    span: { start: match.index!, end: match.index! + match[0].length, text: match[0] } };
}

function allowedSource(source: SourceSnapshot): boolean {
  try {
    const url = new URL(source.sourceUrl);
    return url.protocol === "https:" && !url.username && !url.password && (!url.port || url.port === "443")
      && manifest.publishers.some(publisher => publisher.sourceType === source.sourceType && publisher.hosts.includes(url.hostname));
  } catch { return false; }
}

function propose(variant: CanonicalVariant, binding: Claim, source: SourceSnapshot): FieldProposal | null {
  const config = variant.exactConfiguration, parsed = source.rawText && pair(source.rawText);
  if (!config?.memory || !config.storage || !parsed || !source.fetchedAt || !source.hash) return null;
  return { adapter: FIELD_ADAPTER, predicate: "storage", value: parsed.storage!, unit: "GB",
    rawDeviceId: binding.rawDeviceId, variantId: variant.id,
    configuration: { memory: config.memory, storage: config.storage }, sourceId: source.id, sourceUrl: source.sourceUrl,
    observedAt: source.fetchedAt, excerptHash: hash(source.rawText!), sourceSnapshotHash: source.hash,
    span: parsed.span, bindingClaimId: binding.id };
}

/** Rebind every proposed fact to server-owned registry objects; no client or fetched prose becomes a fact. */
export function promoteConfigurationField(catalog: DecisionCatalog, value: unknown, now: string): FieldReview {
  const invalid = (reason: string): FieldReview => ({ variantId: "", status: "failed", reason });
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid("invalid_proposal");
  const proposal = value as FieldProposal;
  const fail = (status: FieldReview["status"], reason: string): FieldReview => ({ variantId: typeof proposal.variantId === "string" ? proposal.variantId : "", status, reason });
  if (proposal.adapter !== FIELD_ADAPTER || proposal.predicate !== "storage" || proposal.unit !== "GB"
    || !Number.isSafeInteger(proposal.value) || proposal.value <= 0) return fail("failed", "invalid_predicate_value_or_unit");
  const variant = catalog.variants.find(row => row.id === proposal.variantId);
  const binding = catalog.claims.find(row => row.id === proposal.bindingClaimId);
  const source = catalog.sources.find(row => row.id === proposal.sourceId);
  if (!variant || !source || !binding) return fail("missing", "unregistered_binding");
  const config = variant.exactConfiguration;
  if (!config?.memory || !config.storage || variant.identityStatus !== "exact" || config.chip || config.cpuCores !== undefined || config.gpuCores !== undefined)
    return fail("missing", "configuration_scope_not_proven_by_adapter");
  if (binding.subject.type !== "variant" || binding.subject.id !== variant.id || binding.predicate !== "configuration"
    || binding.rawDeviceId !== proposal.rawDeviceId || !variant.legacyIds.includes(proposal.rawDeviceId)
    || !binding.evidenceIds.includes(source.id)) return fail("failed", "source_or_configuration_binding_mismatch");
  if (!supported(binding)) return fail(binding.status === "conflicting" ? "conflicting" : binding.status === "stale" ? "stale" : "missing", "configuration_evidence_not_supported");
  if (!allowedSource(source)) return fail("failed", "source_type_or_domain_mismatch");
  if (source.evidenceKind !== "excerpt" || !source.rawText || source.rawTextTruncated || !source.fetchedAt
    || !source.hash || !/^[a-f\d]{64}$/i.test(source.hash)) return fail("missing", "complete_registered_excerpt_metadata_required");
  const observed = Date.parse(source.fetchedAt), clock = Date.parse(now);
  if (!Number.isFinite(observed) || !Number.isFinite(clock) || observed > clock) return fail("failed", "invalid_or_future_observed_at");
  if (clock - observed > LOCAL_FIELD_POLICY.maxAgeDays * 86_400_000) return fail("stale", "registered_static_excerpt_expired");
  const parsed = pair(source.rawText), bound = typeof binding.value === "string" && pair(binding.value);
  if (!parsed || !bound) return fail("failed", "explicit_unambiguous_units_required");
  if (parsed.memory !== size(config.memory) || parsed.storage !== size(config.storage)
    || bound.memory !== parsed.memory || bound.storage !== parsed.storage) return fail("conflicting", "excerpt_disagrees_with_registered_configuration");
  const expected = propose(variant, binding, source)!;
  // Compare a freshly constructed server proposal, including span offsets and both distinct hash meanings.
  if (Object.keys(expected).length !== Object.keys(proposal).length || Object.entries(expected).some(([key, item]) => JSON.stringify(item) !== JSON.stringify(proposal[key as keyof FieldProposal])))
    return fail("failed", "proposal_does_not_match_registered_excerpt");
  const conflicts = catalog.claims.some(claim => claim.subject.type === "variant" && claim.subject.id === variant.id
    && claim.rawDeviceId === proposal.rawDeviceId && claim.predicate === "storage" && supported(claim)
    && (claim.unit !== "GB" || claim.value !== proposal.value));
  if (conflicts) return fail("conflicting", "existing_variant_field_disagrees");
  const claim: Claim = { id: `claim:${hash(JSON.stringify(expected))}`, subject: { type: "variant", id: variant.id },
    rawDeviceId: expected.rawDeviceId, predicate: "storage", value: expected.value, unit: "GB",
    scope: { configuration: expected.configuration }, evidenceIds: [source.id], status: "reported",
    provenance: { adapter: FIELD_ADAPTER, bindingClaimId: binding.id, excerptHash: expected.excerptHash,
      sourceSnapshotHash: source.hash, observedAt: source.fetchedAt, span: expected.span } };
  return { variantId: variant.id, status: "promoted", reason: "registered_excerpt_field_and_scope_validated", proposal: expected, claim };
}

// 同一批冻结证据可跨多轮筛选复用。每次仍按决策时间核对摘录时效。
const configurationClaims = new WeakMap<Claim[], Map<string, Claim[]>>();
function bindingsByVariant(claims: Claim[]) {
  const cached = configurationClaims.get(claims);
  if (cached) return cached;
  const index = new Map<string, Claim[]>();
  for (const claim of claims) {
    if (claim.subject.type !== "variant" || claim.predicate !== "configuration") continue;
    const existing = index.get(claim.subject.id);
    if (existing) existing.push(claim);
    else index.set(claim.subject.id, [claim]);
  }
  if (Object.isFrozen(claims) && claims.every(item => Object.isFrozen(item) && Object.isFrozen(item.subject))) {
    configurationClaims.set(claims, index);
  }
  return index;
}

/** Bounded, local-only extraction. Network observations are deliberately not accepted by this adapter. */
export function reviewConfigurationFields(catalog: DecisionCatalog, variantIds: readonly string[], now: string): FieldReview[] {
  if (!variantIds.length) return [];
  const byVariant = bindingsByVariant(catalog.claims);
  return [...new Set(variantIds)].slice(0, LOCAL_FIELD_POLICY.maxVariants).map(variantId => {
    const variant = catalog.variants.find(row => row.id === variantId);
    const bindings = byVariant.get(variantId) ?? [];
    if (!variant || !bindings.length) return { variantId, status: "missing", reason: "no_registered_configuration_excerpt" };
    // All bound excerpts are evaluated; a conflicting or failed source cannot be hidden by choosing a successful one.
    if (bindings.length > 4) return { variantId, status: "missing", reason: "configuration_binding_limit" };
    const reviews = bindings.map(binding => {
      const source = binding.evidenceIds.length === 1 && catalog.sources.find(row => row.id === binding.evidenceIds[0]);
      if (!source || !source.rawText || !source.fetchedAt || !source.hash || source.rawTextTruncated || source.evidenceKind !== "excerpt")
        return { variantId, status: "missing" as const, reason: "complete_registered_excerpt_metadata_required" };
      const proposal = source && propose(variant, binding, source);
      return proposal ? promoteConfigurationField(catalog, proposal, now) : { variantId, status: "failed" as const, reason: "explicit_unambiguous_units_required" };
    });
    return reviews.find(review => review.status !== "promoted") ?? reviews[0];
  });
}
