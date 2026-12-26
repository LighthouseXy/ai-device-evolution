import type { DeviceAdvisorInput } from "@/lib/device-advisor-types";
import type { Claim, SourceSnapshot, OfferSnapshot, CanonicalVariant, DecisionCatalog, ConstraintStatus } from "@/lib/decision-domain";
import type { FieldReview } from "@/lib/decision-source-adapter";

export type ConstraintResult = { key: string; status: ConstraintStatus; reason: string; claimIds: string[] };
export type EvidenceGap = { id: string; deviceId?: string; predicate: string; reason: string; sourceIds: string[]; priority: "high" | "normal" };
export type DecisionCandidate = {
  deviceId: string; variantId: string; model: string; brand: string;
  offerId?: string; priceText: string;
  constraintResults: ConstraintResult[]; claimIds: string[]; rationaleClaimIds?: string[];
  retrieval: { relevance: number; branches: string[]; reasons: string[] };
  utility: { score: number; dimensions: Record<string, number>; basis: string[] };
  evidenceQuality: { supported: number; missing: number; conflicting: number };
  tradeoffs: string[]; pareto: boolean;
  purchaseReadiness: "verified_offer" | "needs_refresh" | "missing_offer" | "unknown_stock";
};
export type IntentRevision = { revision: number; input: DeviceAdvisorInput; confirmed: string[]; assumptions: string[] };
export type AgentTrace = {
  mode: "model" | "rules" | "rules_fallback"; provider: string | null; model?: string; stopReason: string;
  modelCalls: number; toolCalls: number; requestedOutputTokens: number; reportedTokens?: number;
  researchSources: number; researchBatches: number; elapsedMs: number;
  events: Array<{ seq: number; stage: string; tool?: string; status: string }>;
};
export type DecisionBundle = {
  schemaVersion: "2"; decisionId: string; intentRevision: number; snapshotId: string; evaluatedAt: string;
  status: "needs_input" | "running" | "completed" | "partial" | "insufficient_evidence" | "blocked" | "failed";
  nextPriceChangeAt?: number;
  priceLeads?: Array<{ deviceId: string; model: string }>;
  preference?: import("@/lib/decision-preferences").PreferenceProfile;
  input: DeviceAdvisorInput; recommendations: DecisionCandidate[]; alternatives: DecisionCandidate[];
  candidates: DecisionCandidate[]; excluded: Array<{deviceId: string; variantId: string; model?: string; constraints: ConstraintResult[]}>;
  exclusionSummary?: { count: number; keys: string[] };
  unresolved: EvidenceGap[]; assumptions: string[]; questions: string[];
  budget: { status: ConstraintStatus; reason: string };
  claims: Claim[]; sources: SourceSnapshot[]; offers: OfferSnapshot[]; variants: CanonicalVariant[];
  evidenceReviews?: FieldReview[];
  coverage: DecisionCatalog["coverage"];
  explanation: string;
  trace: { policyVersion: string; retrievalPoolSize: number; toolCalls: number; modelCalls: number; stages: string[]; catalogDeviceIds?: string[]; agent?: AgentTrace };
  assessment?: Pick<import("@/lib/decision-advanced").CurrentDeviceUpgradeResult, "evidence" | "upgrade">;
  upgrade: { action: "keep" | "consider_upgrade" | "needs_evidence"; currentDeviceIds: string[]; reason: string };
  sensitivity: Array<{ preference: string; winnerDeviceId: string; reason: string }>;
};
