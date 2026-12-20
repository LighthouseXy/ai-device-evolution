import assert from "node:assert/strict";
import fs from "node:fs";
import { createHash } from "node:crypto";
import { loadTsModule } from "./lib/load-ts-module.mjs";

const fixture = JSON.parse(fs.readFileSync("scripts/fixtures/decision-source-adapter.json", "utf8"));
const { buildDecisionCatalog } = loadTsModule("@/lib/decision-domain");
const { reviewConfigurationFields, promoteConfigurationField, LOCAL_FIELD_POLICY } = loadTsModule("@/lib/decision-source-adapter");
const { runDecision, validateDecisionClaims } = loadTsModule("@/lib/decision-core");
const base = buildDecisionCatalog([fixture.rawDeviceId], fixture.now);
const variant = base.variants.find(row => row.exactConfiguration?.memory === fixture.memory && row.exactConfiguration?.storage === fixture.storage);
assert.ok(variant);
const inspect = (catalog = base, clock = fixture.now, id = variant.id) => reviewConfigurationFields(catalog, [id], clock)[0];
const good = inspect();
const results = [];
const test = (name, callback) => { callback(); results.push({ name, passed: true }); };
const changed = (edit) => { const catalog = structuredClone(base); edit(catalog); return catalog; };
const sourceFor = catalog => catalog.sources.find(row => row.id === good.proposal.sourceId);
const noPromotion = (review, status) => { assert.equal(review.status, status); assert.equal(review.claim, undefined); };

test("registered local excerpt promotes scoped storage with verifiable span", () => {
  assert.equal(good.status, "promoted");
  assert.equal(good.claim.predicate, "storage"); assert.equal(good.claim.value, 256); assert.equal(good.claim.unit, "GB");
  assert.equal(good.claim.subject.id, variant.id); assert.equal(good.claim.rawDeviceId, fixture.rawDeviceId);
  assert.deepEqual(good.claim.scope.configuration, { memory: "12GB", storage: "256GB" });
  const source = sourceFor(base), proof = good.claim.provenance;
  assert.equal(source.rawText, fixture.rawText); assert.equal(source.hash, fixture.sourceSnapshotHash);
  assert.equal(proof.excerptHash, createHash("sha256").update(fixture.rawText).digest("hex"));
  assert.notEqual(proof.excerptHash, proof.sourceSnapshotHash, "excerpt hash is not a verification of full source bytes");
  assert.equal(source.rawText.slice(proof.span.start, proof.span.end), proof.span.text);
  assert.equal(proof.observedAt, fixture.fetchedAt); assert.equal(good.claim.status, "reported");
});
test("cross configuration source cannot promote even with identical source URL", () => {
  const other = base.claims.find(row => row.predicate === "configuration" && row.subject.id !== variant.id && row.evidenceIds[0] !== good.proposal.sourceId);
  assert.ok(other);
  noPromotion(promoteConfigurationField(base, { ...good.proposal, sourceId: other.evidenceIds[0] }, fixture.now), "failed");
});
for (const [name, changes] of [
  ["wrong source URL", { sourceUrl: "https://example.com/forged" }],
  ["wrong device", { rawDeviceId: "iphone-17e-2026" }],
  ["missing unit", { unit: undefined }],
  ["wrong unit", { unit: "MB" }],
  ["forged value", { value: 1024 }],
  ["forged excerpt hash", { excerptHash: "0".repeat(64) }],
  ["forged full snapshot hash", { sourceSnapshotHash: "0".repeat(64) }],
  ["forged timestamp", { observedAt: fixture.now }],
  ["forged source span", { span: { start: 1, end: 12, text: "12GB + 256GB" } }],
  ["extra client fact", { confirmed: true }],
]) test(`${name} is not promoted`, () => noPromotion(promoteConfigurationField(base, { ...good.proposal, ...changes }, fixture.now), "failed"));
test("unregistered source is missing", () => noPromotion(promoteConfigurationField(base, { ...good.proposal, sourceId: "unknown" }, fixture.now), "missing"));
test("source type must match registered domain", () => noPromotion(inspect(changed(catalog => { sourceFor(catalog).sourceType = "official"; })), "failed"));
test("missing source hash remains missing", () => noPromotion(inspect(changed(catalog => { delete sourceFor(catalog).hash; })), "missing"));
test("truncated and summary source cannot promote", () => {
  noPromotion(inspect(changed(catalog => { sourceFor(catalog).rawTextTruncated = true; })), "missing");
  noPromotion(inspect(changed(catalog => { sourceFor(catalog).evidenceKind = "summary"; })), "missing");
});
test("missing units and ambiguous or negative excerpts fail parsing", () => {
  for (const text of ["12 + 256", "12GB + 256", "12GB + 256GB、12GB + 512GB", "不支持12GB + 256GB"])
    noPromotion(inspect(changed(catalog => { sourceFor(catalog).rawText = text; })), "failed");
});
test("wrong configuration excerpt stays conflicting", () => noPromotion(inspect(changed(catalog => { sourceFor(catalog).rawText = "12GB + 512GB"; })), "conflicting"));
test("conflicting source claim does not promote", () => noPromotion(inspect(changed(catalog => { catalog.claims.find(row => row.id === good.proposal.bindingClaimId).status = "conflicting"; })), "conflicting"));
test("failed estimated missing and stale bindings never promote", () => {
  for (const status of ["failed", "estimated", "missing", "stale"]) noPromotion(inspect(changed(catalog => {
    catalog.claims.find(row => row.id === good.proposal.bindingClaimId).status = status;
  })), status === "stale" ? "stale" : "missing");
});
test("TB storage uses explicit unit conversion", () => {
  const tb = base.variants.find(row => row.exactConfiguration?.storage === "1TB");
  assert.ok(tb); const result = inspect(base, fixture.now, tb.id);
  assert.equal(result.status, "promoted"); assert.equal(result.claim.value, 1024); assert.equal(result.claim.unit, "GB");
});
test("existing variant field disagreement stays conflicting", () => noPromotion(inspect(changed(catalog => {
  catalog.claims.push({ ...good.claim, id: "conflicting-storage", value: 512 });
})), "conflicting"));
test("stale source remains stale and future source fails", () => {
  noPromotion(inspect(base, "2027-10-23T00:00:00Z"), "stale");
  noPromotion(inspect(base, "2026-09-01T00:00:00Z"), "failed");
});
test("chip and core configuration scopes require a dedicated adapter", () => noPromotion(inspect(changed(catalog => {
  catalog.variants.find(row => row.id === variant.id).exactConfiguration.gpuCores = 10;
})), "missing"));
test("unknown configuration never becomes an exact SKU", () => {
  const unknown = buildDecisionCatalog(["iphone-17e-2026"], fixture.now);
  assert.ok(unknown.variants.every(row => inspect(unknown, fixture.now, row.id).status === "missing"));
});
test("batch is bounded and input catalog stays immutable", () => {
  const before = JSON.stringify(base);
  assert.equal(reviewConfigurationFields(base, Array.from({ length: 30 }, (_, i) => `unregistered-${i}`), fixture.now).length, LOCAL_FIELD_POLICY.maxVariants);
  inspect(); assert.equal(JSON.stringify(base), before);
});
test("Decision Core and reference validator use promoted claim", () => {
  const decision = runDecision({ category: "phone", minStorageGb: 256 }, { now: fixture.now, deviceIds: [fixture.rawDeviceId] });
  const review = decision.evidenceReviews.find(row => row.status === "promoted");
  assert.ok(review); const row = decision.candidates.find(row => row.variantId === review.variantId);
  assert.ok(row.claimIds.includes(review.claim.id));
  assert.ok(row.constraintResults.find(result => result.key === "storage").claimIds.includes(review.claim.id));
  assert.ok(decision.claims.some(claim => claim.id === review.claim.id));
  assert.equal(validateDecisionClaims(decision, { variantId: row.variantId, claimIds: [review.claim.id] }).valid, true);
  assert.equal(decision.trace.modelCalls, 0); assert.equal(decision.trace.toolCalls, 0);
  assert.ok(decision.evidenceReviews.length <= LOCAL_FIELD_POLICY.maxVariants);
});
{
  const sessionApi = loadTsModule("@/lib/decision-session");
  const run = (input, options) => runDecision(input, { ...options, now: fixture.now, deviceIds: [fixture.rawDeviceId] });
  const created = await sessionApi.createDecisionSession({ category: "phone", minStorageGb: 256 }, run);
  try {
    assert.ok(created.session.bundle.evidenceReviews.some(review => review.status === "promoted" && review.claim.value >= 256));
    const updated = await sessionApi.updateOwnedDecisionSession(created.session.id, created.token, 1, { minStorageGb: 512 }, run);
    assert.equal(updated.session.bundle.intentRevision, 2);
    const proof = updated.session.bundle.evidenceReviews.find(review => review.status === "promoted");
    assert.ok(proof.claim.value >= 512);
    assert.equal(proof.claim.provenance.observedAt, fixture.fetchedAt, "intent revision does not refresh source timestamps");
    assert.equal(updated.session.bundle.trace.modelCalls, 0);
    const impossible = await sessionApi.updateOwnedDecisionSession(created.session.id, created.token, 2, { minStorageGb: 2048 }, run);
    assert.equal(impossible.session.bundle.recommendations.length, 0);
    assert.deepEqual(impossible.session.bundle.evidenceReviews, [], "proofs from previous candidates do not leak across intent revisions");
    results.push({ name: "session revision recomputes scoped proof without fabricating freshness", passed: true });
  } finally { await sessionApi.cancelOwnedDecisionSession(created.session.id, created.token); }
}
console.log(JSON.stringify({ passed: true, cases: results.length, evaluatedAt: fixture.now, networkCalls: 0, modelCalls: 0, results }, null, 2));
