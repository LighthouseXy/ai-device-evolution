import assert from "node:assert/strict";
import { loadTsModule } from "./lib/load-ts-module.mjs";

const { POST } = loadTsModule("@/app/api/device-advisor/route");
const { buildDeviceAdvisorContext, groundDeviceAdvisorOutput } = loadTsModule("@/lib/device-advisor");
const { runDecision, validateDecisionClaims } = loadTsModule("@/lib/decision-core");
const request = body => new Request("http://localhost/api/device-advisor", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const originalFetch = globalThis.fetch;
const saved = process.env.OPENAI_API_KEY;
const previousAgentMode = process.env.DEVICE_AGENT_MODE;
process.env.DEVICE_AGENT_MODE = "rules"; // Explicit fallback boundary test; model reachability is covered by decision-agent-regression.
let calls = 0;
process.env.OPENAI_API_KEY = "offline-regression-only";
globalThis.fetch = async () => { calls++; throw new Error("Unexpected network call"); };
try {
  const response = await POST(request({ category: "phone", intent: "iPhone 17e", maxResults: 1, specs: { power: "10000瓦" }, price: 1, approval: true }));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.decision.schemaVersion, "2");
  assert.equal(result.source, "rules");
  assert.equal(result.decision.trace.modelCalls, 0);
  assert.equal(result.decision.recommendations[0].deviceId, "iphone-17e-2026");
  assert.doesNotMatch(result.answer, /10000瓦|(?:¥|￥)1(?:\D|$)/);
  const selected = result.decision.recommendations[0];
  const selectedOffer = result.decision.offers.find(row => row.id === selected.offerId);
  assert.ok(selectedOffer?.observedAt);
  const age = Date.parse(result.decision.evaluatedAt) - Date.parse(selectedOffer.observedAt);
  assert.equal(selected.purchaseReadiness, age > 7 * 86400000 ? "needs_refresh" : "unknown_stock");
  assert.equal(calls, 0);
  for (const budget of [{ max: -1 }, { min: 5000, max: 1000 }, { max: 5000, currency: "USD" }, { max: 100.001 }]) {
    assert.equal((await POST(request({ category: "phone", budget }))).status, 400);
  }
  assert.equal((await POST(request({ category: "phone", maxResults: 0 }))).status, 400);
  const big = new Request("http://localhost/api/device-advisor", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ intent: "a".repeat(33000) }) });
  assert.equal((await POST(big)).status, 413);

  // Reproduce the audit's synthetic validator probes, never real model outputs.
  const input = { category: "phone", budget: { min: 5299, max: 5299 }, maxResults: 1 };
  const candidate = buildDeviceAdvisorContext(input).candidateShortlist.find(row => row.quotes.some(quote => quote.referencePrice === 5299));
  assert.ok(candidate, "probe retains an actually bound 5299 yuan snapshot");
  const quote = candidate.quotes.find(item => item.referencePrice === 5299);
  const selection = { recommendedDeviceIds: [candidate.deviceId], recommendedQuoteIds: [quote.quoteId], confidence: 0.99 };
  for (const answer of [`${candidate.model} 只要1元`, `${candidate.model} 支持10000瓦充电`]) {
    assert.equal(groundDeviceAdvisorOutput(input, { ...selection, answer }), null);
  }
  const lowBudget = { category: "phone", budget: { max: 1 }, maxResults: 1 };
  const over = buildDeviceAdvisorContext(lowBudget).candidateShortlist.find(row => row.referencePrice > 1);
  assert.ok(over);
  assert.equal(groundDeviceAdvisorOutput(lowBudget, { answer: `${over.model} 预算内`, recommendedDeviceIds: [over.deviceId], recommendedQuoteIds: [over.quotes[0].quoteId], confidence: 1 }), null);

  const decision = runDecision({ category: "phone" }, { now: "2026-09-27T00:00:00.000Z", deviceIds: ["iphone-17e-2026"] });
  const row = decision.candidates.find(candidate => candidate.offerId);
  assert.ok(row);
  const offer = decision.offers.find(offer => offer.id === row.offerId);
  assert.equal(validateDecisionClaims(decision, { variantId: row.variantId, offerId: offer.id, claimIds: [offer.claimId] }).valid, true);
  assert.equal(validateDecisionClaims(decision, { variantId: row.variantId, offerId: offer.id, claimIds: [offer.claimId], price: 1 }).valid, false);
  assert.equal(validateDecisionClaims(decision, { variantId: row.variantId, claimIds: [offer.claimId] }).valid, false, "price claims require their selected offer");
  console.log("Passed public decision API boundaries and synthetic price/spec/budget/claim probes; zero model/network calls.");
} finally {
  globalThis.fetch = originalFetch;
  if (previousAgentMode === undefined) delete process.env.DEVICE_AGENT_MODE; else process.env.DEVICE_AGENT_MODE = previousAgentMode;
  if (saved === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = saved;
}
