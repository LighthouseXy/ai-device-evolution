import assert from "node:assert/strict";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { loadTsModule } from "./lib/load-ts-module.mjs";

const records = new Map();
const cache = {
  async set(key, value, {ttl, name}) {
    assert.ok(ttl > 0 && ttl <= 7200);
    assert.equal(name, "device-decision");
    records.set(key, value);
  },
  async get(key) { return records.get(key) ?? null; },
};
process.env.VERCEL = "1";
delete process.env.DECISION_SESSION_STORE_DIR;
process.env.VERCEL_DEPLOYMENT_ID = "fixture";
globalThis[Symbol.for("@vercel/request-context")] = { get: () => ({ cache }) };
const { agentCatalog } = loadTsModule("@/lib/decision-agent-catalog");
const { advisorScenarios } = loadTsModule("@/lib/advisor-scenarios");
const { shoppingSummary } = loadTsModule("@/lib/advisor-highlights");
assert.deepEqual(advisorScenarios(["commute", "photography", "navigation", "通勤"]), ["通勤", "拍照", "导航"]);
assert.deepEqual(advisorScenarios("commuting / lightweight / telephoto photography / 视频会议"), ["通勤", "轻便", "长焦拍照", "视频会议"]);
assert.deepEqual(advisorScenarios(["通勤拍照", "导航", "周末长焦拍照", "通勤"]), ["通勤", "拍照", "导航", "周末长焦拍照"]);
const complete = ["通勤拍照", "导航", "会议", "游戏", "阅读", "跑步", "开车", "视频"];
assert.deepEqual(advisorScenarios(complete), complete);
const shopping = {
  input: { intent: "通勤要轻便", batteryPriority: "high" },
  recommendations: [{ model: "甲", claimIds: ["w1", "b1"] }, { model: "乙", claimIds: ["w2", "b2"] }],
  claims: [["w1",190],["w2",191],["b1",6040],["b2",7000]].map(([id,value]) => ({
    id, value, predicate: id[0] === "w" ? "weight" : "batteryCapacity", unit: id[0] === "w" ? "g" : "mAh",
    status: "reported", evidenceIds: ["source"],
  })), sources: [{ id: "source" }],
};
assert.match(shoppingSummary(shopping), /只差 1 克。乙 的电池容量多 960 mAh/);
assert.doesNotMatch(shoppingSummary({ ...shopping, sources: [] }) ?? "", /960/);
const { runDecision } = loadTsModule("@/lib/decision-core");
const { decisionForResponse } = loadTsModule("@/lib/decision-view");
const { buildDecisionComparison } = loadTsModule("@/lib/decision-comparison");
const sessions = loadTsModule("@/lib/decision-session");
const { createdDecisionResponse } = loadTsModule("@/lib/decision-response");
const api = new Request("https://example.test");
const browser = new Request(api, { headers: { "X-Decision-View": "advisor" } });
for (const upgrade of [false, true]) {
  const input = {
    category: "phone", budget: { min: 3000, max: 6500, currency: "CNY" },
    batteryPriority: "high", intent: "通勤拍照和导航，想要轻便、续航好，至少 256GB 存储的手机。",
    ...(upgrade ? { replacementIntent: "upgrade", currentDeviceIds: ["iphone-14-pro"] } : {}),
  };
  const { session, token } = await sessions.createDecisionSession(input, runDecision);
  const id = session.id;
  const [key, value] = [...records].at(-1);
  assert.ok(!value.includes(input.intent) && !value.includes(token) && !key.includes(token));
  assert.equal((await sessions.getOwnedDecisionSessionByDecisionId(id, token)).revision, 1);
  assert.equal(await sessions.getOwnedDecisionSession(id, "x".repeat(43)), null);
  assert.equal(await sessions.getOwnedDecisionSession(id, null), null);
  records.set(key, value.slice(0, 30) + (value[30] === "a" ? "b" : "a") + value.slice(31));
  assert.equal(await sessions.getOwnedDecisionSession(id, token), null);
  records.set(key, value);
  process.env.VERCEL_DEPLOYMENT_ID = "other";
  assert.equal(await sessions.getOwnedDecisionSession(id, token), null);
  process.env.VERCEL_DEPLOYMENT_ID = "fixture";
  const bundle = session.bundle;
  const view = decisionForResponse(browser, bundle);
  const observed = agentCatalog(bundle);
  assert.equal(observed.currentDevices.length, Number(upgrade));
  if (upgrade) {
    const current = observed.currentDevices[0];
    assert.equal(current.model, "iPhone 14 Pro");
    assert.ok(current.facts.some(fact => fact.predicate === "weight" && fact.value === "206" && fact.unit === "g"));
    assert.ok(current.facts.every(fact => !["configuration", "storage", "memory"].includes(fact.predicate)));
    assert.ok(observed.candidates.every(row => row.model !== current.model));
  }
  assert.equal(decisionForResponse(api, bundle), bundle);
  assert.equal(sessions.sessionForResponse(browser, session).bundle, undefined);
  assert.deepEqual(view.recommendations, bundle.recommendations);
  assert.deepEqual(view.assessment, bundle.assessment);
  assert.deepEqual(view.unresolved, bundle.unresolved);
  assert.ok(view.candidates.length < bundle.candidates.length);
  assert.ok(view.recommendations.length > 0);
  const deviceIds = view.recommendations.map(row => view.variants.find(v => v.id === row.variantId).legacyIds[0]);
  assert.deepEqual(buildDecisionComparison(view, deviceIds), buildDecisionComparison(bundle, deviceIds));
  for (const row of view.recommendations) {
    assert.ok(row.claimIds.every(id => view.claims.some(claim => claim.id === id)));
    if (row.offerId) assert.ok(view.offers.some(offer => offer.id === row.offerId));
  }
  const sourceIds = new Set(view.sources.map(source => source.id));
  for (const item of [...view.claims.flatMap(claim => claim.evidenceIds), ...view.unresolved.flatMap(gap => gap.sourceIds)]) {
    if (bundle.sources.some(source => source.id === item)) assert.ok(sourceIds.has(item));
  }
  const bytes = data => Buffer.byteLength(JSON.stringify(data));
  assert.ok(bytes(view) < bytes(bundle) / 4);
  const payload = { token, session:sessions.sessionForResponse(browser, session), advisor:{ decision:view } };
  for (const [accept, codec] of [["gzip, deflate, br","br"],["br;q=0, gzip","gzip"],["gzip;q=0.9, br;q=0.5","gzip"],["br;q=0, gzip;q=0",null],["identity",null]]) {
    const request = new Request(api,{headers:{"X-Decision-View":"advisor","Accept-Encoding":accept}});
    const response = createdDecisionResponse(request,payload);
    assert.equal(response.status,201);
    assert.match(response.headers.get("cache-control"),/private, no-store/);
    assert.match(response.headers.get("vary"),/Accept-Encoding/i);
    assert.equal(response.headers.get("content-encoding"),codec);
    const body = Buffer.from(await response.arrayBuffer());
    const decoded = codec === "br" ? brotliDecompressSync(body) : codec === "gzip" ? gunzipSync(body) : body;
    assert.equal(decoded.toString(),JSON.stringify(payload));
    if(codec)assert.ok(body.length < bytes(payload) / 3);
  }
  const regular = createdDecisionResponse(new Request(api,{headers:{"Accept-Encoding":"br"}}),payload);
  assert.equal(regular.headers.get("content-encoding"),null);
  console.log({ upgrade, full: bytes(bundle), page: bytes(view), encrypted: bytes(value) });
  const patch = { minStorageGb: 512 };
  const updated = await sessions.updateOwnedDecisionSession(id, token, 1, patch, runDecision);
  assert.equal(updated.session.revision, 2);
  assert.equal((await sessions.getOwnedDecisionSession(id, token)).input.minStorageGb, 512);
  await assert.rejects(sessions.updateOwnedDecisionSession(id, token, 1, patch, runDecision), err => err.status === 409);
  // 模拟连续调整时，准备和提交阶段都短暂读到上一版。
  const originalGet = cache.get;
  let reads = 0, runs = 0;
  const runOnce = (...args) => { runs++; return runDecision(...args); };
  cache.get = async () => value;
  await assert.rejects(sessions.updateOwnedDecisionSession(id, token, 2, patch, runOnce, { signal:AbortSignal.abort() }), err => err.status === 408);
  await assert.rejects(sessions.updateOwnedDecisionSession(id, token, 2, patch, runOnce), err => err.status === 409);
  assert.equal(runs, 0);
  cache.get = async k => [1,2,4].includes(++reads) ? value : originalGet(k);
  const revised = await sessions.updateOwnedDecisionSession(id, token, 2, { performancePreference:"portable" }, runOnce);
  assert.equal(revised.session.revision, 3);
  assert.equal(revised.session.input.minStorageGb, 512);
  assert.equal(reads, 5);
  assert.equal(runs, 1);
  cache.get = originalGet;
  await assert.rejects(sessions.updateOwnedDecisionSession(id, token, 2, patch, runOnce), err => err.status === 409);
  assert.equal(runs, 1);
  await sessions.cancelOwnedDecisionSession(id, token);
  await assert.rejects(sessions.updateOwnedDecisionSession(id, token, 3, patch, runOnce), err => err.status === 410);
  assert.equal(runs, 1);
}
console.log("PASS encrypted regional session, ownership, revision, cancellation and browser evidence");
