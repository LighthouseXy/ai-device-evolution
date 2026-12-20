import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadTsModule } from "./lib/load-ts-module.mjs";

const root = await fs.mkdtemp(path.join(os.tmpdir(), "decision-session-regression-"));
process.env.DECISION_SESSION_STORE_DIR = root;
try {
  const sessionApi = loadTsModule("@/lib/decision-session");
  const { RECOMMENDATION_POLICY_VERSION } = loadTsModule("@/lib/recommendation-eligibility");
  const input = {
    market: "US", requiredBrands: ["Apple"], excludedDeviceIds: ["device-1"], requiredSoftware: ["Final Cut"],
    currentDeviceIds: ["iphone-17-pro"], maxWeightGrams: 220,
    budget: { min: 1000, max: 6000, currency: "CNY" }, category: "phone", performancePreference: "camera",
    useCases: ["摄影"], intent: "换手机", conditionPreference: "new_only", batteryPriority: "high", interfaceNeed: "usb_c",
    replacementIntent: "upgrade", minMemoryGb: 8,
  };
  const run = (nextInput, options = {}) => ({
    schemaVersion: "2", decisionId: options.decisionId ?? "decision-test", intentRevision: options.revision ?? 1,
    snapshotId: "snapshot-test", evaluatedAt: options.now ?? "2026-10-23T00:00:00.000Z", status: "completed", input: nextInput,
    recommendations: [], alternatives: [], candidates: [], excluded: [], unresolved: [], assumptions: [], questions: [], budget: { status: "unknown", reason: "" },
    claims: [], sources: [{ id: "source-1", sourceUrl: "https://example.test/device", evidenceKind: "source" }], offers: [], variants: [],
    coverage: {}, explanation: "test", trace: { policyVersion: RECOMMENDATION_POLICY_VERSION, retrievalPoolSize: 0, toolCalls: 0, modelCalls: 0, stages: [] },
    upgrade: { action: "keep", currentDeviceIds: [], reason: "" }, sensitivity: [],
  });

  assert.equal(sessionApi.normalizeDecisionInput({ facts: { budget: 1 }, approval: true }), null, "client facts and approvals are not decision requirements");
  assert.equal(sessionApi.normalizeDecisionInput({ ...input, maxWeightGrams: -1 }), null, "invalid input is rejected");
  assert.equal(sessionApi.normalizeDecisionInput({ category: "phone", maxResults: 99, market: "CN" }), null, "invalid base fields cannot be hidden by valid extended fields");
  assert.equal(sessionApi.normalizeDecisionInput({ category: "phone", requiredBrands: Array.from({ length: 13 }, (_, index) => `brand-${index}`) }), null, "canonical list limits are enforced");
  assert.equal(sessionApi.applyDecisionPatch(input, { facts: { forged: true } }), null, "fact-only patches cannot advance a decision");
  assert.equal(sessionApi.applyDecisionPatch(input, { budget: { max: -1 } }), null, "invalid patch cannot erase valid intent");

  const plus = sessionApi.parseDecisionPatch("预算加500元", input);
  assert.equal(plus.patch.budget.max, 6500);
  const plusResult = sessionApi.applyDecisionPatch(input, plus.patch);
  assert.deepEqual(plusResult.requiredBrands, ["Apple"]);
  assert.equal(plusResult.market, "US");
  assert.deepEqual(plusResult.excludedDeviceIds, ["device-1"]);

  const lighter = sessionApi.parseDecisionPatch("更轻一点", input);
  const lighterResult = sessionApi.applyDecisionPatch(input, lighter.patch);
  assert.equal(lighterResult.performancePreference, "camera", "a lightweight preference preserves camera priority");
  assert.deepEqual(lighterResult.useCases, ["摄影", "轻便"]);
  const google = sessionApi.parseDecisionPatch("只要 Google 品牌", input);
  const googleResult = sessionApi.applyDecisionPatch(input, google.patch);
  assert.deepEqual(googleResult.requiredBrands, ["Google"]);
  assert.deepEqual(googleResult.excludedDeviceIds, ["device-1"]);
  assert.deepEqual(sessionApi.parseDecisionPatch("只看能用 Google 的", input).patch.requiredSoftware, ["Final Cut", "Google"], "adding a required service preserves previously required software");
  assert.equal(sessionApi.parseDecisionPatch("存储改成512GB", input).patch.minStorageGb, 512);
  assert.equal(sessionApi.parseDecisionPatch("内存降到8GB", input).patch.minMemoryGb, 8);
  assert.deepEqual(sessionApi.parseDecisionPatch("只看苹果品牌，存储至少 256GB。", input).patch, { requiredBrands: ["Apple"], minStorageGb: 256 });
  assert.deepEqual(sessionApi.parseDecisionPatch("预算上限改成 5500 元，仍然需要至少 256GB 存储。", input).patch,
    { budget: { min: 1000, max: 5500, currency: "CNY" }, minStorageGb: 256 });
  assert.ok(sessionApi.parseDecisionPatch("预算降到 300 元", input).needsClarification);
  assert.ok(sessionApi.parseDecisionPatch("只看苹果，存储至少256GB，存储改成512GB", input).needsClarification);
  assert.equal(sessionApi.parseDecisionPatch("中国大陆", input).patch.market, "CN");
  assert.ok(sessionApi.parseDecisionPatch("存储改成512GB，地区改成日本", input).needsClarification, "multiple changes cannot silently drop a clause");
  assert.ok(sessionApi.parseDecisionPatch("只看 Google", input).needsClarification);
  const exclude = sessionApi.parseDecisionPatch("排除 device-2", input);
  assert.deepEqual(sessionApi.applyDecisionPatch(input, exclude.patch).excludedDeviceIds, ["device-1", "device-2"]);
  assert.equal(sessionApi.parseDecisionPatch("地区改为日本", input).patch.market, "JP");
  assert.equal(sessionApi.applyDecisionPatch(input, { market: "JP" }).requiredBrands[0], "Apple", "explicit region correction preserves unrelated constraints");
  const partialBudget = sessionApi.applyDecisionPatch(input, { budget: { max: 7000 } });
  assert.deepEqual(partialBudget.budget, { min: 1000, max: 7000, currency: "CNY" }, "partial budget corrections preserve minimum and currency");
  assert.ok(sessionApi.parseDecisionPatch("想换一下", input).needsClarification);

  const fixedNow = new Date(Date.now() + 1000).toISOString();
  const { runDecision } = loadTsModule("@/lib/decision-core");
  const scopedRun = (nextInput, options) => runDecision(nextInput, { ...options, deviceIds: ["xiaomi-15-2024"] });
  const capacitySession = await sessionApi.createDecisionSession({ category: "phone", intent: "至少1TB存储" }, scopedRun, { now: fixedNow });
  assert.equal(capacitySession.session.bundle.input.minStorageGb, 1024);
  const correctedCapacity = await sessionApi.updateOwnedDecisionSession(capacitySession.session.id, capacitySession.token, 1, {}, scopedRun, { text: "存储改成512GB" });
  assert.equal(correctedCapacity.session.bundle.input.minStorageGb, 512, "the core applies the latest capacity correction even while earlier free text remains in the saved intent");
  assert.equal(correctedCapacity.session.input.intent, "至少1TB存储", "the earlier user text remains auditable rather than rewritten");
  const withoutIntent = sessionApi.normalizeDecisionInput({ category: "phone", useCases: ["通勤"] });
  assert.ok(withoutIntent, "a valid category/use-case input can omit free-text intent");
  await sessionApi.createDecisionSession(withoutIntent, run, { now: fixedNow });
  const { session: created, token } = await sessionApi.createDecisionSession(input, run, { now: fixedNow });
  assert.equal(created.revision, 1);
  assert.deepEqual(created.events.map(event => event.type), ["decision.running", "decision.completed"]);
  assert.equal(await sessionApi.getOwnedDecisionSession(created.id, "wrong-token"), null, "a wrong capability cannot read");
  assert.equal((await sessionApi.getOwnedDecisionSession(created.id, token)).bundle.decisionId, created.bundle.decisionId);
  assert.equal(await sessionApi.getOwnedDecisionSessionByDecisionId(created.bundle.decisionId, "wrong-token"), null, "a wrong capability cannot resolve evidence ownership");
  assert.deepEqual(sessionApi.bundleEvidence(created.bundle, "source-1"), created.bundle.sources[0]);
  assert.equal(sessionApi.bundleEvidence(created.bundle, "outside-source"), null);
  assert.equal(sessionApi.bearerFromRequest(new Request("https://example.test", { headers: { authorization: `Bearer ${token}` } })), token);

  const storedFile = path.join(root, `${created.id}.json`);
  const persisted = JSON.parse(await fs.readFile(storedFile, "utf8"));
  assert.equal(persisted.tokenHash.length, 64);
  assert.ok(!JSON.stringify(persisted).includes(token), "filesystem persistence stores only a token hash");

  await assert.rejects(() => sessionApi.updateOwnedDecisionSession(created.id, token, 2, { market: "JP" }, run), error => error.status === 409);
  const clarified = await sessionApi.updateOwnedDecisionSession(created.id, token, 1, {}, run, { text: "换个方向" });
  assert.ok(clarified.needsClarification);
  assert.equal(clarified.session.revision, 1, "clarification does not change the session");
  const updated = await sessionApi.updateOwnedDecisionSession(created.id, token, 1, {}, run, { text: "预算加500元" });
  assert.equal(updated.session.revision, 2);
  assert.equal(updated.session.input.budget.max, 6500);
  assert.equal(updated.session.input.requiredBrands[0], "Apple");
  assert.equal(updated.session.bundle.intentRevision, 2);
  const events = await sessionApi.getOwnedDecisionEvents(created.id, token, 1);
  assert.deepEqual(events.events.map(event => event.type), ["decision.completed", "decision.running", "decision.completed"]);
  const concurrent = await Promise.allSettled([
    sessionApi.updateOwnedDecisionSession(created.id, token, 2, { market: "JP" }, run),
    sessionApi.updateOwnedDecisionSession(created.id, token, 2, { category: "tablet" }, run),
  ]);
  assert.equal(concurrent.filter(item => item.status === "fulfilled").length, 1, "only one concurrent update can consume a revision");
  const conflict = concurrent.find(item => item.status === "rejected");
  assert.equal(conflict.reason.status, 409);
  await assert.rejects(() => sessionApi.appendDecisionObservations(created.id, token, 2, [{ status: "observed", verification: "unverified" }]), error => error.status === 409, "research from an older revision cannot append observations");

  const researchSession = await sessionApi.createDecisionSession(input, run, { now: fixedNow });
  assert.deepEqual(await sessionApi.claimDecisionResearchBatch(researchSession.session.id, researchSession.token, 1, 4), { researchBatches: 1, researchSourcesSubmitted: 4 });
  assert.deepEqual(await sessionApi.claimDecisionResearchBatch(researchSession.session.id, researchSession.token, 1, 4), { researchBatches: 2, researchSourcesSubmitted: 8 });
  await assert.rejects(() => sessionApi.claimDecisionResearchBatch(researchSession.session.id, researchSession.token, 1, 1), error => error.status === 429, "research budget caps submitted sources across batches");
  const charged = await sessionApi.getOwnedDecisionSession(researchSession.session.id, researchSession.token);
  assert.equal(charged.bundle.trace.toolCalls, 2, "trace counts research planner batches, not outbound HTTP requests");
  assert.equal(charged.bundle.trace.modelCalls, 0, "research does not add model calls");

  let researchSignal;
  const waiting = sessionApi.withResearchController(created.id, signal => new Promise(resolve => {
    researchSignal = signal;
    signal.addEventListener("abort", () => resolve("aborted"), { once: true });
  }));
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(researchSignal);
  const cancelled = await sessionApi.cancelOwnedDecisionSession(created.id, token);
  assert.equal(cancelled.status, "cancelled");
  await assert.rejects(() => sessionApi.appendDecisionObservations(created.id, token, cancelled.revision, [{ status: "observed", verification: "unverified" }]), error => error.status === 410, "cancelled research cannot append observations");
  assert.equal(researchSignal.aborted, true, "DELETE cancellation reaches active research");
  assert.equal(await waiting, "aborted");
  console.log(JSON.stringify({ passed: true, sessionId: created.id, events: events.events.length, persistence: "filesystem-hashed-token" }));
} finally {
  delete process.env.DECISION_SESSION_STORE_DIR;
  await fs.rm(root, { recursive: true, force: true });
}
