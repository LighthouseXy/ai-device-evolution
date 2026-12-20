import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { loadTsModule } from "./lib/load-ts-module.mjs";

const root = process.cwd();
const fixturePath = path.join(root, "scripts/fixtures/decision-core-gold.json");
const gold = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
const legacyFixturePath = path.join(root, gold.legacyFixture.path);
const legacyFixtureBytes = fs.readFileSync(legacyFixturePath);
const legacyCases = JSON.parse(legacyFixtureBytes.toString("utf8"));
const legacySha256 = createHash("sha256").update(legacyFixtureBytes).digest("hex");
assert.equal(legacyCases.length, gold.legacyFixture.caseCount, "the original 26 AI eval inputs remain present");
assert.equal(legacySha256, gold.legacyFixture.sha256, "the original AI eval fixture remains byte-for-byte unchanged");

const { allDevices } = loadTsModule("@/lib/devices-db");
const { buildDecisionCatalog } = loadTsModule("@/lib/decision-domain");
const { runDecision, validateDecisionClaims, resolveDecisionIntent, assessDecisionConstraints } = loadTsModule("@/lib/decision-core");
const now = gold.evaluationTime;
const byRawId = new Map(allDevices.map(device => [device.id, device]));
const requireRawIds = ids => ids.map(id => {
  const device = byRawId.get(id);
  assert.ok(device, `fixture device ID remains registered: ${id}`);
  return device.id;
});
const constraintFor = (row, key) => row.constraintResults.find(item => item.key === key);
const decisionFor = (input, deviceIds) => runDecision(input, { now, ...(deviceIds ? { deviceIds } : {}) });

assert.equal(resolveDecisionIntent({ intent: "至少1TB存储" }).minStorageGb, 1024);
assert.equal(resolveDecisionIntent({ intent: "至少1TB存储", minStorageGb: 512 }).minStorageGb, 512, "a later explicit capacity correction overrides the earlier text requirement");
assert.equal(resolveDecisionIntent({ intent: "至少16GB内存", minMemoryGb: 8 }).minMemoryGb, 8);

assert.equal(resolveDecisionIntent({ intent: "只看苹果品牌，存储至少 256GB" }).minStorageGb, 256);
const plainRequest = "通勤、拍照，需要至少 256 GB 存储、苹果手机";
const requested = decisionFor({ category:"phone", intent:plainRequest });
assert.deepEqual(requested.input.requiredBrands, ["Apple"]);
assert.equal(requested.input.minStorageGb, 256);
assert.ok(requested.recommendations.length && requested.recommendations.every(row => row.brand === "Apple"));
assert.deepEqual(resolveDecisionIntent({ intent:"请推荐一款三星手机，预算 6000 元" }).requiredBrands, ["Samsung"]);
assert.deepEqual(resolveDecisionIntent({ intent:plainRequest, requiredBrands:["Huawei"] }).requiredBrands, ["Huawei"]);
for (const intent of ["在用苹果手机，想换安卓", "需要兼容苹果手机", "不要苹果手机", "苹果手机，小米手机也行", "苹果手机、三星手机"]) {
  assert.equal(resolveDecisionIntent({ intent, category:"phone" }).requiredBrands, undefined, intent);
}
assert.equal(resolveDecisionIntent({ intent:"苹果手机", category:"watch" }).requiredBrands, undefined);
assert.equal(resolveDecisionIntent({ intent:"苹果手机", replacementIntent:"upgrade", currentDeviceIds:["iphone-14-pro"] }).requiredBrands, undefined);
const storageUpgrade = decisionFor({
  category: "phone", requiredBrands: ["Apple"], replacementIntent: "upgrade", currentDeviceIds: ["iphone-14-pro"],
  intent: "通勤想要更轻，周末经常用长焦拍照", minStorageGb: 256, budget: { min: 3000, max: 9000, currency: "CNY" },
}, requireRawIds(["iphone-14-pro", "iphone-16", "iphone-air", "iphone-17"]));
assert.ok(storageUpgrade.candidates.length > 0);
for (const row of storageUpgrade.candidates) {
  const offer = storageUpgrade.offers.find(entry => entry.id === row.offerId);
  assert.notEqual(offer?.configuration?.storage, "128GB");
  if (storageUpgrade.variants.find(item => item.id === row.variantId)?.identityStatus === "unresolved") {
    assert.equal(row.constraintResults.find(item => item.key === "storage").status, "unknown");
  }
}
assert.ok(storageUpgrade.excluded.some(item => item.deviceId === "iphone-16" && item.constraints.some(test =>
  test.key === "storage" && test.status === "fail" && test.reason.includes("128GB"))));

// Task profiles must route toward the corresponding known evidence field.
const profileRows = Object.fromEntries(gold.taskPoolProbes.map(probe => {
  const decision = decisionFor(probe.input);
  const top = decision.candidates.slice(0, 12);
  if (probe.evidencePredicate) {
    assert.ok(top.some(row => row.retrieval.reasons.includes(`${probe.evidencePredicate}:有资料`)), `${probe.id} reaches candidates with ${probe.evidencePredicate} evidence`);
  }
  return [probe.group, { decision, top }];
}));
for (const [left, right] of [["camera", "performance"], ["camera", "battery"], ["performance", "battery"]]) {
  const leftIds = profileRows[left].top.map(row => row.deviceId);
  const rightIds = profileRows[right].top.map(row => row.deviceId);
  assert.notDeepEqual(leftIds, rightIds, `${left} and ${right} must form distinguishable candidate pools`);
}

// Preserve raw/legacy identity through the new canonical catalog.
const preservedId = "iphone-16-pro";
const preserved = decisionFor({ category: "phone", intent: "iPhone 16 Pro", maxResults: 1 }, requireRawIds([preservedId]));
assert.ok(preserved.candidates.some(row => row.deviceId === preservedId), "known legacy device ID remains in the decision pool");
assert.ok(preserved.variants.length > 0, "legacy device resolves to at least one canonical variant");
const appleIdentity = decisionFor({ category: "phone", intent: "iPhone 16 Pro 拍照摄影", requiredBrands: ["Apple"], maxResults: 3 });
assert.equal(appleIdentity.recommendations[0]?.deviceId, preservedId, "requiredBrands Apple must not hide an exact iPhone model identity");

const cameraCoverage = decisionFor({ category: "phone", intent: "手机拍照摄影", maxResults: 1 }, requireRawIds(["samsung-w24-flip-2023"]));
const cameraOnlyEvidence = cameraCoverage.candidates[0];
assert.ok(cameraOnlyEvidence.claimIds.some(id => ["mainCamera", "rearCamera", "frontCamera"].includes(cameraCoverage.claims.find(claim => claim.id === id)?.predicate)));
assert.ok(cameraOnlyEvidence.retrieval.reasons.includes("scenario:1"), "camera tasks must retrieve supported non-telephoto camera evidence too");

// Pass/fail/unknown all remain explicit: low, high, and missing weight evidence.
const weightIds = requireRawIds(["xiaomi-book-air-12-5-2017", "xiaomi-gaming-rtx2060-2019", "honor-magicbook-14-2023"]);
const weightDecision = decisionFor({ category: "laptop", maxWeightGrams: 1700, maxResults: 3 }, weightIds);
const weightStatuses = new Set([
  ...weightDecision.candidates.map(row => constraintFor(row, "weight")?.status),
  ...weightDecision.excluded.flatMap(row => row.constraints.filter(item => item.key === "weight").map(item => item.status)),
]);
assert.deepEqual([...weightStatuses].sort(), ["fail", "pass", "unknown"], "a missing weight claim cannot become pass or fail");

// A launch MSRP alone is not a current budget match.
const launchOnlyId = "vivo-x100spro-2024";
const launchOnly = decisionFor({ category: "phone", budget: { max: 10000 }, maxResults: 3 }, requireRawIds([launchOnlyId]));
const launchOffers = launchOnly.offers.filter(offer => offer.rawDeviceId === launchOnlyId && offer.originalPriceKind === "launch");
assert.ok(launchOffers.length > 0, "the budget probe still has a launch MSRP in the pinned source data");
assert.ok(launchOnly.offers.filter(offer => offer.rawDeviceId === launchOnlyId).every(offer => offer.originalPriceKind === "launch"), "the probe has no current or used offer");
assert.ok(launchOnly.candidates.filter(row => row.deviceId === launchOnlyId).every(row => constraintFor(row, "budget")?.status === "unknown"), "launch MSRP cannot satisfy a current budget constraint");
assert.equal(launchOnly.budget.status, "unknown");

// Manually grounded hard-constraint labels cover supported pass/fail and missing-evidence unknown.
const constraintResults = gold.constraintCases.map(item => {
  const decision = decisionFor(item.input, requireRawIds(item.deviceIds));
  const catalog = buildDecisionCatalog(requireRawIds(item.deviceIds), now);
  const canonicalDevice = catalog.devices.find(device => device.legacyIds.includes(item.deviceIds[0]));
  const variants = catalog.variants.filter(variant => variant.legacyIds.includes(item.deviceIds[0])
    && (!item.expectedVariant || (variant.exactConfiguration?.memory === item.expectedVariant.memory
      && variant.exactConfiguration?.storage === item.expectedVariant.storage)));
  assert.ok(variants.length > 0, `${item.id}: expected exact variant/device remains in catalog`);
  if (item.id === "storage-unresolved-unknown") {
    assert.ok(canonicalDevice);
    const observed = variants.map(variant => assessDecisionConstraints(item.input, canonicalDevice, variant, undefined,
      catalog.claims.filter(claim => variant.legacyIds.includes(claim.rawDeviceId)))
      .find(constraint => constraint.key === item.constraint)?.status).filter(Boolean);
    assert.ok(observed.includes(item.expectedStatus), `${item.id}: expected ${item.expectedStatus}, observed ${observed.join(",") || "no constraint"}`);
    assert.deepEqual(decision.candidates, []); assert.deepEqual(decision.recommendations, []); assert.deepEqual(decision.alternatives, []);
    return { id: item.id, expectedStatus: item.expectedStatus, observedStatuses: [...new Set(observed)].sort(), passed: true };
  }
  const variantIds = new Set(variants.map(variant => variant.id));
  const candidateRows = decision.candidates.filter(row => row.deviceId === canonicalDevice?.id && variantIds.has(row.variantId));
  const observed = candidateRows.map(row => row.constraintResults.find(result => result.key === item.constraint)?.status).filter(Boolean);
  if (item.expectedVariant && item.constraint === "storage" && item.expectedStatus === "pass") {
    const exact = candidateRows.find(row => row.variantId === variants[0].id);
    const result = exact?.constraintResults.find(entry => entry.key === "storage");
    const claimById = new Map(decision.claims.map(claim => [claim.id, claim]));
    assert.ok(result?.claimIds.some(id => {
      const claim = claimById.get(id);
      return claim?.subject.type === "variant" && claim.subject.id === exact.variantId
        && claim.predicate === "configuration" && String(claim.value).includes(item.reference.value);
    }), `${item.id}: storage pass must cite the exact variant's configuration claim`);
  }
  if (!observed.includes(item.expectedStatus)) observed.push(...decision.excluded
    .filter(row => row.deviceId === canonicalDevice?.id)
    .flatMap(row => row.constraints.filter(result => result.key === item.constraint).map(result => result.status)));
  assert.ok(observed.includes(item.expectedStatus), `${item.id}: expected ${item.expectedStatus}, observed ${observed.join(",") || "no row"}`);
  return { id: item.id, expectedStatus: item.expectedStatus, observedStatuses: [...new Set(observed)].sort(), passed: true };
});

// Google brand identity is not a substitute for scoped compatibility evidence.
const googleCase = gold.safetyCases.find(item => item.id === "google-service-compatibility-unknown");
const googleDecision = decisionFor(googleCase.input, requireRawIds(googleCase.deviceIds));
const googleCandidate = googleDecision.candidates.find(row => row.deviceId === googleCase.deviceIds[0]);
assert.ok(googleCandidate, "Google compatibility probe candidate remains available for review");
assert.equal(constraintFor(googleCandidate, googleCase.constraint)?.status, googleCase.expectedStatus);

// Condition gates keep used and refurbished requests separate. The corpus currently
// has no refurbished offers, so that path must fall back to new or remain unknown.
const usedDeviceId = "samsung-galaxy-s25-ultra-2025";
const conditionCatalog = buildDecisionCatalog(requireRawIds([usedDeviceId]), now);
assert.ok(conditionCatalog.offers.some(offer => offer.rawDeviceId === usedDeviceId && offer.condition === "new"));
assert.ok(conditionCatalog.offers.some(offer => offer.rawDeviceId === usedDeviceId && offer.condition === "used"));
const conditionDecisions = Object.fromEntries(["new_only", "used_ok", "refurbished_ok"].map(conditionPreference => [
  conditionPreference,
  decisionFor({ category: "phone", budget: { max: 8000 }, conditionPreference, maxResults: 3 }, requireRawIds([usedDeviceId])),
]));
const selectedOffer = decision => {
  const offerById = new Map(decision.offers.map(offer => [offer.id, offer]));
  return decision.candidates.find(row => row.deviceId === usedDeviceId && row.offerId)?.offerId
    ? offerById.get(decision.candidates.find(row => row.deviceId === usedDeviceId && row.offerId).offerId)
    : null;
};
assert.equal(selectedOffer(conditionDecisions.new_only)?.condition, "new", "new_only cannot select a used quote");
assert.equal(selectedOffer(conditionDecisions.used_ok)?.condition, "used", "used_ok can select the separate used quote");
assert.notEqual(selectedOffer(conditionDecisions.refurbished_ok)?.condition, "used", "refurbished_ok cannot silently select used stock");
assert.equal(conditionCatalog.offers.filter(offer => offer.condition === "refurbished").length, 0, "the current snapshot has no refurbished evidence to score positively");

// Claim/source binding, variant scope, untrusted prose, and stale-offer probes.
const claimDecision = decisionFor({ category: "phone", intent: "iPhone 16 Pro 拍照摄影", maxResults: 3 }, requireRawIds(["iphone-16-pro", "iphone-15-pro"]));
const target = claimDecision.candidates.find(row => row.deviceId === "iphone-16-pro");
const other = claimDecision.candidates.find(row => row.deviceId === "iphone-15-pro");
assert.ok(target && other, "both probe devices remain in the decision pool");
const sourceById = new Map(claimDecision.sources.map(source => [source.id, source]));
const scopedClaim = claimDecision.claims.find(claim => claim.rawDeviceId === "iphone-16-pro" && claim.predicate === "telephoto" && claim.value && claim.evidenceIds.length);
assert.ok(scopedClaim, "target has a sourced telephoto claim");
assert.ok(scopedClaim.evidenceIds.every(id => sourceById.has(id)), "every claim evidence ID resolves to a source snapshot");
const validSelection = validateDecisionClaims(claimDecision, { variantId: target.variantId, claimIds: [scopedClaim.id] });
assert.equal(validSelection.valid, true, "device-scoped supported claim can be selected for its matching candidate");
const wrongScope = validateDecisionClaims(claimDecision, { variantId: other.variantId, claimIds: [scopedClaim.id] });
assert.equal(wrongScope.valid, false, "a claim cannot be attached to a different device variant");
assert.ok(wrongScope.errors.some(error => error.startsWith("unsupported_claim:")));
const untrustedProse = validateDecisionClaims(claimDecision, { variantId: target.variantId, claimIds: [scopedClaim.id], answer: "未经来源支持的保证" });
assert.equal(untrustedProse.valid, false, "model prose/facts are outside the allowed reference-selection schema");
const staleOffer = claimDecision.offers.find(offer => offer.stale && claimDecision.candidates.some(row => row.variantId === offer.variantId));
if (staleOffer) {
  const staleVariant = claimDecision.candidates.find(row => row.variantId === staleOffer.variantId);
  const rejectedStale = validateDecisionClaims(claimDecision, { variantId: staleVariant.variantId, offerId: staleOffer.id, claimIds: [] });
  assert.equal(rejectedStale.valid, false, "a stale offer cannot be promoted as a current quote");
  assert.ok(rejectedStale.errors.includes("invalid_offer_scope_or_freshness"));
}

// A quote dated after the decision clock is stale, never silently fresh.
const fullAtEvaluationTime = buildDecisionCatalog(undefined, now);
const latestDatedOffer = fullAtEvaluationTime.offers.filter(offer => offer.observedAt).sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))[0];
assert.ok(latestDatedOffer, "source data contains at least one dated offer for freshness testing");
const beforeObservation = new Date(Date.parse(`${latestDatedOffer.observedAt.slice(0, 10)}T00:00:00.000Z`) - 86400000).toISOString();
const futureProbe = buildDecisionCatalog(requireRawIds([latestDatedOffer.rawDeviceId]), beforeObservation);
assert.ok(futureProbe.offers.some(offer => offer.id === latestDatedOffer.id && offer.stale), "an observation in the future relative to decision time is stale");

// Fixed-clock replay must be byte-stable for the exposed decision snapshot.
const replayInput = { category: "phone", intent: "手机通勤续航", batteryPriority: "high", maxResults: 3 };
const replayA = decisionFor(replayInput);
const replayB = decisionFor(replayInput);
assert.equal(replayA.snapshotId, replayB.snapshotId);
assert.equal(replayA.decisionId, replayB.decisionId);
assert.deepEqual(replayA.recommendations, replayB.recommendations);

console.log(JSON.stringify({
  passed: true,
  evaluationTime: now,
  preservedLegacyFixture: { count: legacyCases.length, sha256: legacySha256 },
  exactIdentityWithRequiredApple: appleIdentity.recommendations.slice(0, 3).map(row => row.deviceId),
  manuallyGroundedConstraints: constraintResults,
  taskPoolHeads: Object.fromEntries(Object.entries(profileRows).map(([group, value]) => [group, value.top.slice(0, 3).map(row => row.deviceId)])),
  conditionOffers: Object.fromEntries(Object.entries(conditionDecisions).map(([key, decision]) => [key, selectedOffer(decision)?.condition ?? null])),
  refurbishedOfferCount: conditionCatalog.offers.filter(offer => offer.condition === "refurbished").length,
  futureObservationProbe: { observedAt: latestDatedOffer.observedAt, decisionClock: beforeObservation, stale: true },
  staleOfferNegativeProbe: Boolean(staleOffer),
}));
