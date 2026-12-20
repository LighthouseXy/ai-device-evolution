import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadTsModule } from "./lib/load-ts-module.mjs";

const { getDevicesByComparisonGroupKeyFlat } = loadTsModule("./src/lib/devices-db.ts");
const { POST: postAnalysis } = loadTsModule("./src/app/api/ai-analysis/route.ts");
const { POST: postComparison } = loadTsModule("./src/app/api/comparisons/route.ts");
const sessionRoutes = loadTsModule("./src/app/api/decisions/route.ts");
const sessionByIdRoute = loadTsModule("./src/app/api/decisions/[id]/route.ts");
const { formatDecisionComparisonFacts } = loadTsModule("./src/lib/decision-comparison.ts");
const ids = getDevicesByComparisonGroupKeyFlat("iPhone::Pro").slice(-3).map(device => device.id);
assert.equal(ids.length, 3);

const originalFetch = globalThis.fetch;
const originalApiKey = process.env.OPENAI_API_KEY;
const originalAgentMode = process.env.DEVICE_AGENT_MODE;
const originalStoreDir = process.env.DECISION_SESSION_STORE_DIR;
const sessionRoot = await fs.mkdtemp(path.join(os.tmpdir(), "decision-analysis-session-"));
let fetchCalls = 0;
process.env.OPENAI_API_KEY = "regression-test-key";
process.env.DEVICE_AGENT_MODE = "rules";
process.env.DECISION_SESSION_STORE_DIR = sessionRoot;
globalThis.fetch = async () => { fetchCalls += 1; throw new Error("provider must not be called"); };
try {
  const response = await postAnalysis(new Request("http://localhost/api/ai-analysis", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      seriesName: "伪造系列", category: "laptop", categoryLabel: "伪造标签", analysisType: "comparison_explanation",
      devices: ids.map(id => ({ id, model: "伪造型号", category: "laptop", chip: "伪造芯片" })),
      latestDevice: { id: ids[2], model: "伪造最新型号" }, previousDevice: { id: ids[1], model: "伪造上一代" },
      changedFields: [{ label: "伪造参数", previousValue: "1", currentValue: "999" }],
    }),
  }));
  assert.equal(response.status, 200);
  const analysis = await response.json();
  assert.equal(analysis.source, "rules");
  assert.equal(analysis.decision.trace.modelCalls, 0);
  assert.equal(analysis.decision.input.category, "phone");
  assert.equal(analysis.summary.includes("伪造"), false);
  assert.equal(analysis.facts.some(fact => fact.includes("伪造")), false);
  assert.ok(analysis.comparison.length >= 2, "analysis should include sourced cross-device facts");
  assert.ok(analysis.comparison.every(field => field.values.every(value => value.value === null || value.sourceIds.length > 0)),
    "displayed values must retain evidence source IDs");
  const sourceIds = new Set(analysis.decision.sources.map(source => source.id));
  for (const field of analysis.comparison) for (const value of field.values) {
    assert.ok(value.sourceIds.every(id => sourceIds.has(id)), "comparison citations must resolve inside the decision bundle");
    if (field.key === "refreshRate") {
      assert.ok(analysis.decision.claims.some(claim => claim.predicate === "refreshRate" && claim.rawDeviceId === value.deviceId && String(claim.value) === value.value),
        "refresh rate row must only project refreshRate claims");
    }
  }
  assert.deepEqual(analysis.facts, formatDecisionComparisonFacts(analysis.comparison), "analysis facts should share the server comparison projection");

  const comparisonResponse = await postComparison(new Request("http://localhost/api/comparisons", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deviceIds: ids, input: { category: "phone", maxResults: 3 } }),
  }));
  assert.equal(comparisonResponse.status, 200);
  const comparison = await comparisonResponse.json();
  assert.equal(comparison.decision.trace.modelCalls, 0);
  assert.ok(comparison.comparison.length >= 2, "comparison API should return sourced differences");
  assert.ok(comparison.comparison.some(field => field.key === "chip" && field.values.some(value => value.value === "A19 Pro 芯片")),
    "comparison facts should come from authoritative catalog claims");
  assert.deepEqual(analysis.decision.recommendations.map(row => row.deviceId), comparison.decision.recommendations.map(row => row.deviceId),
    "analysis and comparison APIs must use the same deterministic decision core");
  assert.equal(fetchCalls, 0, "both routes must remain offline");

  const invalidResponse = await postAnalysis(new Request("http://localhost/api/ai-analysis", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ devices: [{ id: "unregistered-device" }] }),
  }));
  assert.equal(invalidResponse.status, 400);

  const createResponse = await sessionRoutes.POST(new Request("http://localhost/api/decisions", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ input: { category: "phone", budget: { min: 3000, max: 8000, currency: "CNY" }, useCases: ["通勤"], conditionPreference: "new_only" } }),
  }));
  assert.equal(createResponse.status, 201);
  const created = await createResponse.json();
  assert.ok(created.session.id && created.session.revision === 1 && created.advisor.decision, "create response should include a usable advisor projection");
  assert.equal(created.persistence.mode, "filesystem");
  const persisted = JSON.parse(await fs.readFile(path.join(sessionRoot, `${created.session.id}.json`), "utf8"));
  assert.ok(!JSON.stringify(persisted).includes(created.token), "persisted sessions must store only a token hash");

  const turnResponse = await sessionByIdRoute.PATCH(new Request(`http://localhost/api/decisions/${created.session.id}`, {
    method: "PATCH", headers: { "Content-Type": "application/json", Authorization: `Bearer ${created.token}` },
    body: JSON.stringify({ expectedRevision: 1, text: "预算上限增加 1000 元" }),
  }), { params: Promise.resolve({ id: created.session.id }) });
  assert.equal(turnResponse.status, 200);
  const turn = await turnResponse.json();
  assert.equal(turn.session.revision, 2);
  assert.equal(turn.advisor.decision.intentRevision, 2);

  const getResponse = await sessionByIdRoute.GET(new Request(`http://localhost/api/decisions/${created.session.id}`, {
    headers: { Authorization: `Bearer ${created.token}` },
  }), { params: Promise.resolve({ id: created.session.id }) });
  assert.equal(getResponse.status, 200, "the same in-memory capability should retrieve the current revision");
  const cancelledResponse = await sessionByIdRoute.DELETE(new Request(`http://localhost/api/decisions/${created.session.id}`, {
    method: "DELETE", headers: { Authorization: `Bearer ${created.token}` },
  }), { params: Promise.resolve({ id: created.session.id }) });
  assert.equal(cancelledResponse.status, 200);
  assert.equal((await cancelledResponse.json()).session.status, "cancelled");
} finally {
  globalThis.fetch = originalFetch;
  if (originalApiKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = originalApiKey;
  if (originalAgentMode === undefined) delete process.env.DEVICE_AGENT_MODE;
  else process.env.DEVICE_AGENT_MODE = originalAgentMode;
  if (originalStoreDir === undefined) delete process.env.DECISION_SESSION_STORE_DIR;
  else process.env.DECISION_SESSION_STORE_DIR = originalStoreDir;
  await fs.rm(sessionRoot, { recursive: true, force: true });
}

console.log("Passed decision-analysis scenarios: authoritative_rebind, same_decision_core, provider_disabled, unknown_id_rejected, session_create, session_turn, session_cancel");
