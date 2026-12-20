import assert from "node:assert/strict";
import fs from "node:fs";
import { loadTsModule } from "./lib/load-ts-module.mjs";
const { runDecision } = loadTsModule("@/lib/decision-core");
const { buildDecisionCatalog } = loadTsModule("@/lib/decision-domain");
const now = "2026-10-23T00:00:00.000Z";
const queries = [
  { id: "phone-camera", input: { category: "phone", useCases: ["拍照"], maxResults: 3 } },
  { id: "phone-game", input: { category: "phone", useCases: ["游戏"], maxResults: 3 } },
  { id: "phone-battery", input: { category: "phone", batteryPriority: "high", maxResults: 3 } },
  { id: "xiaomi-storage", input: { category: "phone", requiredBrands: ["Xiaomi"], minStorageGb: 512, maxResults: 3 } },
  { id: "tablet-reading", input: { category: "tablet", useCases: ["阅读"], maxResults: 3 } },
  { id: "laptop-storage", input: { category: "laptop", useCases: ["存储"], maxResults: 3 } },
];
const catalog = buildDecisionCatalog(undefined, now);
const records = [];
for (const query of queries) {
  const decision = runDecision(query.input, { now });
  const universe = catalog.devices.filter(device => device.category === query.input.category && (!query.input.requiredBrands || query.input.requiredBrands.includes(device.brand)));
  const candidateModels = new Set(decision.candidates.map(row => row.deviceId));
  const selected = decision.recommendations.map(row => row.deviceId);
  assert.equal(new Set(selected).size, selected.length, `${query.id}: selected model diversity`);
  assert.ok(decision.candidates.every(row => row.constraintResults.every(item => item.status !== "fail")), `${query.id}: failed constraints cannot enter candidates`);
  assert.ok(decision.candidates.every(row => universe.some(device => device.id === row.deviceId)), `${query.id}: category/brand scope`);
  assert.ok(decision.recommendations.every(row => row.constraintResults.filter(item => item.status === "unknown").every(item => decision.unresolved.some(gap => gap.id === `gap:${row.variantId}:${item.key}`))), `${query.id}: unknown conditions remain visible`);
  assert.equal(decision.trace.modelCalls, 0); assert.equal(decision.trace.toolCalls, 0);
  if (query.id === "laptop-storage") {
    const scores = decision.recommendations.map(row => row.utility.dimensions.storage ?? 0);
    assert.deepEqual(scores, scores.slice().sort((a, b) => b - a), "storage-only utility ordering uses recorded capacity, not performance claims");
  }
  records.push({ id: query.id, input: query.input, catalogScopeModels: universe.length, retrievedModels: candidateModels.size,
    catalogScopeCoverage: universe.length ? candidateModels.size / universe.length : null, selected,
    selectedUnknownConstraints: decision.recommendations.map(row => ({ model: row.model, unknown: row.constraintResults.filter(item => item.status === "unknown").map(item => item.key) })),
    utilityBasis: decision.recommendations.map(row => ({ model: row.model, dimensions: row.utility.dimensions, basis: row.utility.basis })) });
}
const repeat = runDecision(queries[0].input, { now });
assert.deepEqual(repeat.recommendations.map(row => row.deviceId), records[0].selected, "fixed snapshot repeat is deterministic");
const report = { passed: true, evaluatedAt: now, snapshotId: catalog.snapshotId, policy: repeat.trace.policyVersion, cases: records.length,
  definition: "Coverage denominator is the registered category/brand model scope before other hard constraints. It is a retrieval breadth diagnostic, not relevance recall, satisfaction probability, whole-market coverage or recommendation quality.",
  limits: ["No expert labels or blind review", "No learned ranking, embeddings or measured workload performance", "Unknown evidence remains unknown; breadth can include conditional candidates", "R5 field promotion tests are reused, not rerun"],
  networkCalls: 0, modelCalls: 0, deterministicRepeatPassed: true, records };
const output = JSON.stringify(report, null, 2)+"\n";
const out = process.argv.find(arg => arg.startsWith("--out="))?.slice(6);
if (out) fs.writeFileSync(out, output);
process.stdout.write(output);
