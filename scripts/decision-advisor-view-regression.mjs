import assert from "node:assert/strict";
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
const { runDecision } = loadTsModule("@/lib/decision-core");
const { decisionForResponse } = loadTsModule("@/lib/decision-view");
const { buildDecisionComparison } = loadTsModule("@/lib/decision-comparison");
const sessions = loadTsModule("@/lib/decision-session");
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
  console.log({ upgrade, full: bytes(bundle), page: bytes(view), encrypted: bytes(value) });
  const patch = { minStorageGb: 512 };
  const updated = await sessions.updateOwnedDecisionSession(id, token, 1, patch, runDecision);
  assert.equal(updated.session.revision, 2);
  assert.equal((await sessions.getOwnedDecisionSession(id, token)).input.minStorageGb, 512);
  await assert.rejects(sessions.updateOwnedDecisionSession(id, token, 1, patch, runDecision), err => err.status === 409);
  await sessions.cancelOwnedDecisionSession(id, token);
  await assert.rejects(sessions.updateOwnedDecisionSession(id, token, 2, patch, runDecision), err => err.status === 410);
}
console.log("PASS encrypted regional session, ownership, revision, cancellation and browser evidence");
