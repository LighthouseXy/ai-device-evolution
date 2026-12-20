import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadTsModule } from "./lib/load-ts-module.mjs";

const root = await fs.mkdtemp(path.join(os.tmpdir(), "decision-research-route-"));
const previousStore = process.env.DECISION_SESSION_STORE_DIR;
process.env.DECISION_SESSION_STORE_DIR = root;
const research = loadTsModule("@/lib/decision-research");
const sessions = loadTsModule("@/lib/decision-session");
const { POST } = loadTsModule("@/app/api/decisions/[id]/research/route");
const originalResearch = research.researchDecisionSources;
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new Error("No network allowed in route regression"); };
const runner = (input, options = {}) => ({
  schemaVersion: "2", decisionId: options.decisionId ?? "research-route", intentRevision: options.revision ?? 1,
  snapshotId: "snapshot-test", evaluatedAt: new Date().toISOString(), status: "partial", input,
  recommendations: [], alternatives: [], candidates: [], excluded: [],
  unresolved: [{ id: "gap-test", deviceId: "device-test", predicate: "battery", sourceIds: ["source-test"] }],
  assumptions: [], questions: [], budget: { status: "unknown", reason: "No data" }, claims: [], offers: [], variants: [],
  sources: [{ id: "source-test", sourceUrl: "https://research.example.org/source", evidenceKind: "unknown" }],
  coverage: {}, explanation: "Unverified", trace: { policyVersion: loadTsModule("@/lib/recommendation-eligibility").RECOMMENDATION_POLICY_VERSION, retrievalPoolSize: 0, toolCalls: 0, modelCalls: 0, stages: [] },
  upgrade: { action: "needs_evidence", currentDeviceIds: [], reason: "" }, sensitivity: [],
});
const call = (created, revision = created.session.revision, token = created.token) => POST(new Request(`http://localhost/api/decisions/${created.session.id}/research`, {
  method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ expectedRevision: revision }),
}), { params: Promise.resolve({ id: created.session.id }) });
const observation = (request, status = "observed") => ({ ...request, status, verification: "unverified", text: "Source material", observedAt: new Date().toISOString() });
try {
  let sourceInvestigations = 0;
  research.researchDecisionSources = async requests => { sourceInvestigations += requests.length; return requests.map(request => observation(request)); };
  const created = await sessions.createDecisionSession({ category: "phone" }, runner);
  const first = await (await call(created)).json();
  assert.equal(first.summary.status, "observed_unverified");
  assert.deepEqual(first.session.bundle.claims, [], "unverified research does not become an authoritative claim");
  assert.equal(first.session.observations[0].intentRevision, 1);
  assert.equal(first.session.events.at(-1).data.status, "observed_unverified", "the response includes the persisted terminal event");
  const repeated = await (await call(created)).json();
  assert.equal(repeated.summary.status, "already_investigated");
  assert.equal(repeated.researchUsage.researchSourcesSubmitted, 1);
  assert.equal(sourceInvestigations, 1, "repeated research does not submit the same task again");

  await sessions.updateOwnedDecisionSession(created.session.id, created.token, 1, { budget: { max: 5000 } }, runner);
  const revised = await (await call(created, 2)).json();
  assert.equal(revised.summary.status, "observed_unverified", "old-revision observations do not suppress newly scoped research");
  assert.equal(revised.session.observations.at(-1).intentRevision, 2);
  assert.equal(sourceInvestigations, 2);

  const concurrent = await sessions.createDecisionSession({ category: "phone" }, runner);
  let finishResearch;
  let started;
  const starting = new Promise(resolve => { started = resolve; });
  research.researchDecisionSources = requests => {
    started();
    return new Promise(resolve => { finishResearch = () => resolve(requests.map(request => observation(request, "failed"))); });
  };
  const running = call(concurrent);
  await starting;
  assert.equal((await call(concurrent)).status, 409, "one controller covers fetch and observation persistence");
  finishResearch();
  const failed = await (await running).json();
  assert.equal(failed.summary.status, "failed", "a fully failed research batch is never reported as successful evidence");
  assert.equal(failed.session.events.at(-1).data.status, "failed");

  research.researchDecisionSources = async requests => requests.map(request => observation(request));
  const exhausted = await sessions.createDecisionSession({ category: "phone" }, runner);
  await sessions.claimDecisionResearchBatch(exhausted.session.id, exhausted.token, 1, 4);
  await sessions.claimDecisionResearchBatch(exhausted.session.id, exhausted.token, 1, 4);
  const budget = await (await call(exhausted)).json();
  assert.equal(budget.summary.status, "budget_exhausted");
  assert.equal(budget.researchUsage.researchSourcesSubmitted, 8);
  const noSources = await sessions.createDecisionSession({ category: "phone" }, (input, options) => ({ ...runner(input, options), unresolved: [] }));
  assert.equal((await (await call(noSources)).json()).summary.status, "no_sources");
  assert.equal((await call(created, 2, "invalid-token")).status, 404);
  console.log(JSON.stringify({ passed: true, sourceInvestigations, cases: ["unverified_only", "no_duplicate_task", "revision_scope", "concurrent_rejected", "failed_terminal", "exhausted", "no_sources", "ownership"] }));
} finally {
  research.researchDecisionSources = originalResearch;
  globalThis.fetch = originalFetch;
  if (previousStore === undefined) delete process.env.DECISION_SESSION_STORE_DIR;
  else process.env.DECISION_SESSION_STORE_DIR = previousStore;
  await fs.rm(root, { recursive: true, force: true });
}
