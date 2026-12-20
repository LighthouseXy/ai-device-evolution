import assert from "node:assert/strict";
import fs from "node:fs";
import { loadTsModule } from "./lib/load-ts-module.mjs";

process.env.DEVICE_AGENT_MODE = "rules";
delete process.env.DECISION_SESSION_STORE_DIR;
globalThis.fetch = async () => { throw new Error("Offline checks cannot request external data"); };
const { POST: create } = loadTsModule("@/app/api/decisions/route");
const { POST: compare } = loadTsModule("@/app/api/comparisons/route");
const { buildDecisionCatalog } = loadTsModule("@/lib/decision-domain");
const { resolveDecisionIntent, runDecision } = loadTsModule("@/lib/decision-core");
const { runDeviceAgent } = loadTsModule("@/lib/decision-agent");
const { planDecisionResearch } = loadTsModule("@/lib/decision-research");
const { getDevicesByComparisonGroupKeyFlat } = loadTsModule("@/lib/devices-db");
const { parseDecisionPatch } = loadTsModule("@/lib/decision-session");
const { runDecisionWhatIf } = loadTsModule("@/lib/decision-advanced");
const now = "2026-12-13T08:00:00+08:00";
const post = body => new Request("http://localhost/api", {
  method: "POST", headers: { "content-type": "application/json", "X-Decision-View": "advisor" },
  body: JSON.stringify(body),
});

const measured = [];
for (const intent of ["只看苹果", "只看华为", "至少24GB内存，至少1TB存储", "只看 Google 品牌"]) {
  const response = await create(post({ input: { intent, category: "all", budget: { min: 3000, max: 10000 }, useCases: ["办公", "追剧"] } }));
  assert.equal(response.status, 201, intent);
  const body = await response.text();
  assert.ok(Buffer.byteLength(body) < 2 * 1024 * 1024);
  const { session, advisor: { decision } } = JSON.parse(body);
  assert.ok(!("bundle" in session) && decision.recommendations.length > 0);
  assert.ok(decision.exclusionSummary.count > 1000 && decision.excluded.length === 6);
  assert.equal(decision.trace.modelCalls, 0);
  const claims = new Set(decision.claims.map(row => row.id));
  for (const item of decision.excluded) for (const c of item.constraints) assert.ok(c.claimIds.every(id => claims.has(id)));
  if (intent === "只看 Google 品牌") {
    assert.deepEqual(decision.input.requiredBrands, ["Google"]);
    assert.equal(decision.input.requiredSoftware, undefined);
    assert.ok(decision.candidates.every(candidate => candidate.brand === "Google"));
  }
  if (intent === "只看苹果") {
    const preview = await runDecisionWhatIf(decision, { minStorageGb: 512 }, { advisorView: true });
    const full = await runDecisionWhatIf(decision, { minStorageGb: 512 });
    const ids = new Set([...decision.candidates, ...preview.decision.candidates].map(row => row.deviceId));
    assert.deepEqual(preview.changedConstraints, full.changedConstraints.filter(row => ids.has(row.deviceId)));
    assert.deepEqual(preview.decision.recommendations, full.decision.recommendations);
    assert.equal(preview.snapshotId, decision.snapshotId);
    assert.ok(Buffer.byteLength(JSON.stringify(preview)) < 4 * 1024 * 1024);
  }
  measured.push({ intent, bytes: Buffer.byteLength(body), excluded: decision.exclusionSummary.count });
}
for (const intent of ["仅考虑谷歌手机", "只看 Google 品牌", "只看索尼手机", "只看魅族"]) {
  assert.deepEqual(resolveDecisionIntent({ intent }).requiredBrands, parseDecisionPatch(intent, {}).patch.requiredBrands);
}
assert.deepEqual(resolveDecisionIntent({ intent: "需要 Google 服务" }).requiredSoftware, ["Google"]);
assert.equal(runDecision({ category: "phone", intent: "只看索尼手机" }, { now }).recommendations.length, 0);

const meizu = getDevicesByComparisonGroupKeyFlat("meizu.cn.phone.魅族.standard").map(row => row.id);
assert.equal(meizu.length, 16);
for (const deviceIds of [meizu, ["sony-xperia-5-iv-2022", "iphone-17e-2026"]]) {
  const response = await compare(post({ deviceIds }));
  assert.equal(response.status, 200);
  const { comparison, decision } = await response.json();
  assert.ok(comparison.length > 0);
  assert.equal(decision.recommendations.length, 0);
  for (const field of comparison) {
    assert.deepEqual(field.values.map(row => row.deviceId), deviceIds);
    for (const row of field.values) assert.ok(row.sourceIds.every(id => decision.sources.some(source => source.id === id)));
  }
  for (const id of deviceIds) assert.ok(comparison.some(field => field.values.some(row => row.deviceId === id && row.value !== null)), id);
}
const observations = JSON.parse(fs.readFileSync("src/data/apple-store-observations.json", "utf8"));
const scope = [...new Set(observations.map(row => row.deviceId))];
const offersAt = time => buildDecisionCatalog(scope, time).offers.filter(offer => !offer.stale && offer.priceKind === "current");
assert.equal(offersAt("2026-10-23T00:00:00Z").length, 0);
const offers = offersAt(now);
assert.equal(offers.length, 12);
for (const row of observations) {
  assert.equal(new URL(row.sourceUrl).hostname, "www.apple.com.cn");
  assert.ok(offers.some(offer => offer.rawDeviceId === row.deviceId && offer.itemPrice.amount === row.value
    && offer.configuration?.storage === row.storage && offer.configurationText.includes(row.color) && offer.observedAt === row.observedAt));
}
assert.equal(offersAt("2026-12-20T03:53:00+08:00").length, 12);
assert.equal(offersAt("2026-12-20T03:53:00.001+08:00").length, 0);
assert.equal(offersAt("2026-10-23T00:00:00Z").length, 0);
const cheap = runDecision({ category: "phone", intent: "拍照", budget: { max: 2000 } }, { now });
assert.equal(cheap.recommendations[0].deviceId, "redmi-k80-2024");
assert.equal(cheap.budget.status, "unknown");
assert.equal(cheap.recommendations[0].purchaseReadiness, "needs_refresh");

// Select a different model from the rule winner and check evidence at the exact variant level.
const options = { deviceIds: ["iphone-17e-2026", "redmi-k80-2024"], now: "2026-10-23T00:00:00Z" };
const input = { category: "phone", maxResults: 1, budget: { max: 10000 } };
const winner = runDecision(input, options).recommendations[0];
let calls = 0;
function call(name, args) {
  return { message: { role: "assistant", content: null, tool_calls: [{ id: String(++calls), type: "function", function: { name, arguments: JSON.stringify(args) } }] } };
}
const model = { provider: "synthetic", model: "offline", async complete(messages) {
  if (calls === 0) return call("update_requirements", { patch: {} });
  if (calls === 1) return call("retrieve_catalog", {});
  const rows = JSON.parse(messages.at(-1).content).candidates;
  const alternate = rows.find(row => row.model !== winner.model && row.claims.length);
  return call("finish_decision", { selections: [{ variantId: alternate.variantId, claimIds: [alternate.claims[0].id], reason: "evidence" }] });
} };
const decision = await runDeviceAgent(input, { ...options, model });
const [selected] = decision.recommendations;
assert.equal(decision.trace.agent.mode, "model");
assert.notEqual(selected.deviceId, winner.deviceId);
const gaps = decision.unresolved.filter(gap => gap.deviceId);
assert.equal(new Set(gaps.map(gap => gap.id)).size, gaps.length);
assert.ok(gaps.every(gap => gap.deviceId === selected.deviceId && gap.id.includes(selected.variantId)));
const sources = new Map(decision.sources.map(source => [source.id, { id: source.id, url: source.sourceUrl }]));
const plan = planDecisionResearch(gaps, sources, 4);
assert.ok(plan.length && plan.every(item => item.deviceId === selected.deviceId));
console.log(JSON.stringify({ measured, coveredOffers: offers.length, selected: selected.model, researchTasks: plan.length }));
