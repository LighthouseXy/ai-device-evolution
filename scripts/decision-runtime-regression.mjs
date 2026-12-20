import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// Separate loader instances reproduce distinct route bundles within one process.
const loaderA = await import("./lib/load-ts-module.mjs?decision-runtime=a");
const loaderB = await import("./lib/load-ts-module.mjs?decision-runtime=b");
const root = await fs.mkdtemp(path.join(os.tmpdir(), "decision-runtime-"));
const previousStore = process.env.DECISION_SESSION_STORE_DIR;
process.env.DECISION_SESSION_STORE_DIR = root;
try {
  const a = loaderA.loadTsModule("@/lib/decision-session");
  const b = loaderB.loadTsModule("@/lib/decision-session");
  const runner = (input, options) => ({
    schemaVersion: "2", decisionId: options.decisionId, intentRevision: options.revision, input,
    snapshotId: "runtime-test", evaluatedAt: new Date().toISOString(), status: "partial", recommendations: [], alternatives: [], candidates: [], excluded: [],
    unresolved: [], assumptions: [], questions: [], budget: { status: "unknown", reason: "" }, claims: [], sources: [], offers: [], variants: [], coverage: {}, explanation: "",
    trace: { policyVersion: loaderA.loadTsModule("@/lib/recommendation-eligibility").RECOMMENDATION_POLICY_VERSION, retrievalPoolSize: 0, toolCalls: 0, modelCalls: 0, stages: [] }, upgrade: { action: "needs_evidence", currentDeviceIds: [], reason: "" }, sensitivity: [],
  });
  const created = await a.createDecisionSession({ category: "phone" }, runner);
  assert.equal((await b.getOwnedDecisionSession(created.session.id, created.token))?.revision, 1, "a different route bundle can read the created session");
  await b.updateOwnedDecisionSession(created.session.id, created.token, 1, { market: "JP" }, runner);
  assert.equal((await a.getOwnedDecisionSession(created.session.id, created.token))?.input.market, "JP", "both bundles see the same revision");
  let signal;
  const running = a.withResearchController(created.session.id, currentSignal => new Promise(resolve => {
    signal = currentSignal;
    currentSignal.addEventListener("abort", () => resolve("cancelled"), { once: true });
  }));
  await assert.rejects(b.withResearchController(created.session.id, async () => "duplicate"), error => error.status === 409);
  await b.cancelOwnedDecisionSession(created.session.id, created.token);
  assert.equal(signal.aborted, true, "cancellation in another bundle aborts the active controller");
  assert.equal(await running, "cancelled");

  const ga = loaderA.loadTsModule("@/lib/decision-governance");
  const gb = loaderB.loadTsModule("@/lib/decision-governance");
  const request = new Request("http://localhost/api/test");
  const releases = [ga.acquireDecisionQuota(request), gb.acquireDecisionQuota(request), ga.acquireDecisionQuota(request)];
  assert.throws(() => gb.acquireDecisionQuota(request), error => error.status === 429, "concurrency is bounded across route bundles");
  releases.forEach(release => release());
  for (let index = 0; index < 9; index++) (index % 2 ? ga : gb).acquireDecisionQuota(request)();
  assert.throws(() => gb.acquireDecisionQuota(request), error => error.status === 429, "request counts cannot reset by switching routes");
  const releaseStream = ga.acquireDecisionStream("same-session");
  assert.throws(() => gb.acquireDecisionStream("same-session"), error => error.status === 429, "SSE ownership is shared across bundles");
  releaseStream();
  console.log(JSON.stringify({ passed: true, scope: "independent module loaders sharing one process", cases: ["session_read", "revision_update", "controller_cancel", "concurrency", "quota", "stream"] }));
} finally {
  if (previousStore === undefined) delete process.env.DECISION_SESSION_STORE_DIR;
  else process.env.DECISION_SESSION_STORE_DIR = previousStore;
  await fs.rm(root, { recursive: true, force: true });
}
