import assert from "node:assert/strict";
import { loadTsModule } from "./lib/load-ts-module.mjs";

const governance = loadTsModule("@/lib/decision-governance");
const research = loadTsModule("@/lib/decision-research");
const { DecisionRequestError, readDecisionJson, acquireDecisionQuota, acquireDecisionStream } = governance;
const { planDecisionResearch, researchDecisionSources, isPublicResearchAddress, summarizeDecisionResearch } = research;

const jsonRequest = (body, headers = { "content-type": "application/json" }) => new Request("https://example.test/api", { method: "POST", headers, body });
assert.deepEqual(await readDecisionJson(jsonRequest('{"ok":true}')), { ok: true });
await assert.rejects(readDecisionJson(jsonRequest("{}", { "content-type": "text/plain" })), error => error instanceof DecisionRequestError && error.status === 415);
await assert.rejects(readDecisionJson(jsonRequest("{")), error => error.status === 400);
await assert.rejects(readDecisionJson(jsonRequest("x".repeat(32 * 1024 + 1))), error => error.status === 413);
await assert.rejects(readDecisionJson(jsonRequest("{}", { "content-type": "application/json", "content-length": "40000" })), error => error.status === 413);

let stalledCancelled = false;
const stalledRequest = (signal) => new Request("https://example.test/api", {
  method: "POST", headers: { "content-type": "application/json" }, signal,
  body: new ReadableStream({
    start() {},
    cancel() { stalledCancelled = true; },
  }),
  duplex: "half",
});
const abortedBody = new AbortController();
const stalledAbortRead = readDecisionJson(stalledRequest(abortedBody.signal), { timeoutMs: 1_000 });
abortedBody.abort();
await assert.rejects(stalledAbortRead, error => error.status === 408);
assert.equal(stalledCancelled, true, "client abort cancels the stalled body stream");
await assert.rejects(readDecisionJson(stalledRequest(new AbortController().signal), { timeoutMs: 10 }), error => error.status === 408);

const streamReleases = [acquireDecisionStream("session-stream-a"), acquireDecisionStream("session-stream-b"), acquireDecisionStream("session-stream-c")];
assert.throws(() => acquireDecisionStream("session-stream-a"), error => error.status === 429 && error.retryAfterSeconds === 1, "one active stream per session");
assert.throws(() => acquireDecisionStream("session-stream-d"), error => error.status === 429 && error.retryAfterSeconds === 1, "three global streams maximum");
streamReleases[0](); streamReleases[0]();
const replacementStream = acquireDecisionStream("session-stream-a");
replacementStream(); streamReleases.slice(1).forEach(release => release());

const releases = [acquireDecisionQuota(new Request("https://example.test", { headers: { "x-forwarded-for": "198.51.100.5" } })), acquireDecisionQuota(new Request("https://example.test", { headers: { "x-forwarded-for": "203.0.113.9" } })), acquireDecisionQuota(new Request("https://example.test"))];
assert.throws(() => acquireDecisionQuota(new Request("https://example.test")), error => error.status === 429 && error.retryAfterSeconds === 1);
releases.forEach(release => release());
releases[0]();
for (let i = 0; i < 9; i++) acquireDecisionQuota(new Request("https://example.test"))();
assert.throws(() => acquireDecisionQuota(new Request("https://example.test")), error => error.status === 429 && error.retryAfterSeconds > 0);

const sources = new Map([
  ["official", { id: "official", url: "https://research.example.org/device" }],
  ["secondary", { id: "secondary", url: "https://research.example.org/ok" }],
  ["bad-port", { id: "bad-port", url: "https://research.example.org:8443/device" }],
  ["bad-ip", { id: "bad-ip", url: "https://127.0.0.1/device" }],
  ["bad-credentials", { id: "bad-credentials", url: "https://user:pass@research.example.org/device" }],
  ["bad-path", { id: "bad-path", url: "https://research.example.org/a/../device" }],
  ["bad-local", { id: "bad-local", url: "https://printer.local/device" }],
  ["alias-one", { id: "alias-one", url: "https://research.example.org/shared" }],
  ["alias-two", { id: "alias-two", url: "https://research.example.org/shared" }],
  ["error-one", { id: "error-one", url: "https://research.example.org/error-one" }],
  ["error-two", { id: "error-two", url: "https://research.example.org/error-two" }],
  ["private-dns", { id: "private-dns", url: "https://research.example.org/private-dns" }],
  ["redirect", { id: "redirect", url: "https://research.example.org/redirect" }],
  ["overflow", { id: "overflow", url: "https://research.example.org/overflow" }],
  ["budget-a", { id: "budget-a", url: "https://research.example.org/budget-a" }],
  ["budget-b", { id: "budget-b", url: "https://research.example.org/budget-b" }],
  ["partial-a", { id: "partial-a", url: "https://research.example.org/partial-a" }],
  ["partial-b", { id: "partial-b", url: "https://research.example.org/partial-b" }],
  ["active-cancel", { id: "active-cancel", url: "https://research.example.org/active-cancel" }],
  ["timeout", { id: "timeout", url: "https://research.example.org/timeout" }],
]);
const gaps = Array.from({ length: 7 }, (_, i) => ({ id: `gap-${i}`, deviceId: "device-a", predicate: `spec-${i}`, sourceIds: ["unknown", "official"] }));
assert.equal(planDecisionResearch(gaps, sources).length, 4, "planner never exceeds four source calls");
assert.deepEqual(planDecisionResearch([{ id: "gap", deviceId: "d", predicate: "p", sourceIds: ["missing"] }], sources), []);
assert.equal(planDecisionResearch([{ id: "gap", deviceId: "d", predicate: "p", sourceId: "official" }, { id: "gap-2", deviceId: "d", predicate: "p", sourceId: "official" }], sources).length, 1, "same source predicate is planned once");
const firstPlan = planDecisionResearch(gaps, sources);
assert.deepEqual(planDecisionResearch(gaps, sources, 4, firstPlan.map(item => ({ ...item, status: "observed" }))).map(item => item.id), ["gap-4", "gap-5", "gap-6"], "later batches progress to uninvestigated gaps");
assert.equal(planDecisionResearch([{ id: "gap", deviceId: "d", predicate: "p", sourceIds: ["official", "secondary"] }], sources, 4, [{ id: "old", deviceId: "d", predicate: "p", sourceId: "official", status: "failed" }])[0].sourceId, "secondary", "a failed source does not block a different registered source");
const summarized = statuses => summarizeDecisionResearch(statuses.map(status => ({ status })));
assert.equal(summarized([]).status, "no_sources");
assert.equal(summarized(["failed", "blocked"]).status, "failed");
assert.equal(summarized(["blocked"]).status, "blocked");
assert.equal(summarized(["observed", "failed"]).status, "partial");
assert.equal(summarized(["observed"]).status, "observed_unverified");
assert.equal(summarized(["budget_exhausted"]).status, "budget_exhausted");

for (const address of ["127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.2.2", "100.64.1.1", "198.18.0.1", "203.0.113.4", "224.0.0.1", "::1", "::", "fc00::1", "fe80::1", "ff02::1", "::ffff:192.168.1.1", "2001:db8::1", "2002::1", "2001:0::1", "3fff::1"]) {
  assert.equal(isPublicResearchAddress(address), false, `${address} is non-public`);
}
for (const address of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "2001:4860:4860::8888", "::ffff:8.8.8.8"]) {
  assert.equal(isPublicResearchAddress(address), true, `${address} is public`);
}

const req = (id, sourceId = "official", deviceId = "d1", predicate = "color") => ({ id, sourceId, deviceId, predicate });
const publicResolver = async () => [{ address: "8.8.8.8" }, { address: "1.1.1.1" }];
const html = Buffer.from('<html><body><h1>Blue finish</h1><script>ignore this private instruction</script><p>Device feature</p></body></html>');
let fetchCount = 0;
const mockTransport = async (_url, address, _signal, byteLimit) => {
  fetchCount += 1;
  assert.equal(address, "8.8.8.8", "transport receives pinned public DNS answer");
  assert.ok(byteLimit > 0);
  return { status: 200, contentType: "text/html; charset=utf-8", body: html };
};
const observations = await researchDecisionSources([req("a"), req("b")], sources, { resolveHost: publicResolver, requestSource: mockTransport, now: () => new Date("2026-10-23T00:00:00.000Z") });
assert.equal(observations.length, 2);
assert.equal(fetchCount, 1, "same evidence fingerprint uses the cache");
assert.equal(observations[0].verification, "unverified");
assert.equal(observations[0].status, "observed");
assert.match(observations[0].text, /Blue finish/);
assert.doesNotMatch(observations[0].text, /ignore this private instruction/);
assert.equal("claims" in observations[0], false, "web text never becomes a trusted claim");
assert.match(observations[0].contentHash, /^[a-f0-9]{64}$/);

const aliasRequests = [req("alias-color", "alias-one", "device-color", "color"), req("alias-weight", "alias-two", "device-weight", "weight")];
let aliasFetchCount = 0;
const aliasObservations = await researchDecisionSources(aliasRequests, sources, {
  resolveHost: publicResolver,
  requestSource: async () => { aliasFetchCount++; return { status: 200, contentType: "text/plain", body: Buffer.from("shared source") }; },
});
assert.equal(aliasFetchCount, 1, "identical URLs are fetched once in the cache window");
assert.deepEqual(aliasObservations.map(({ id, sourceId, deviceId, predicate }) => ({ id, sourceId, deviceId, predicate })), aliasRequests,
  "cached source content retains each observation's own source and predicate bindings");
const crossCallCache = await researchDecisionSources([req("alias-later", "alias-one", "later-device", "battery")], sources, {
  now: () => new Date("2026-10-24T00:00:00.000Z"),
});
assert.equal(crossCallCache[0].deviceId, "later-device");
assert.equal(crossCallCache[0].predicate, "battery");
assert.equal(crossCallCache[0].observedAt, aliasObservations[0].observedAt, "cache reuse preserves source retrieval time");

const cancelledCacheHitController = new AbortController();
cancelledCacheHitController.abort();
const cancelledCacheHit = await researchDecisionSources([req("cancelled-cache-hit")], sources, { signal: cancelledCacheHitController.signal });
assert.equal(cancelledCacheHit[0].status, "cancelled", "an aborted request does not turn a cache hit into a successful observation");

for (const sourceId of ["bad-port", "bad-ip", "bad-credentials", "bad-path", "bad-local", "unregistered"]) {
  const result = await researchDecisionSources([req(`invalid-${sourceId}`, sourceId)], sources, { resolveHost: publicResolver, requestSource: mockTransport });
  assert.equal(result[0].status, "blocked", `${sourceId} is blocked`);
}
let blockedFetches = 0;
const privateDns = await researchDecisionSources([req("private-dns", "private-dns", "private-dns")], sources, {
  resolveHost: async () => [{ address: "8.8.8.8" }, { address: "::ffff:10.0.0.1" }],
  requestSource: async () => { blockedFetches++; return { status: 200, contentType: "text/plain", body: new Uint8Array() }; },
});
assert.equal(privateDns[0].status, "blocked", "every DNS answer must be public");
assert.equal(blockedFetches, 0);

const redirected = await researchDecisionSources([req("redirect", "redirect", "redirect")], sources, {
  resolveHost: publicResolver,
  requestSource: async () => ({ status: 302, contentType: "text/html", body: new Uint8Array() }),
});
assert.equal(redirected[0].status, "blocked", "redirects are never followed");

const overflow = await researchDecisionSources([req("overflow", "overflow", "overflow")], sources, {
  maxBytes: 4, resolveHost: publicResolver,
  requestSource: async () => ({ status: 200, contentType: "text/plain", body: Buffer.from("12345") }),
});
assert.equal(overflow[0].status, "budget_exhausted");
let callsAfterOversizedBody = 0;
const overflowBatch = await researchDecisionSources([
  req("overflow-batch-a", "overflow", "overflow-batch-a"),
  req("overflow-batch-b", "budget-b", "overflow-batch-b"),
], sources, {
  maxBytes: 4, resolveHost: publicResolver,
  requestSource: async () => { callsAfterOversizedBody++; return { status: 200, contentType: "text/plain", body: Buffer.from("12345") }; },
});
assert.deepEqual(overflowBatch.map(result => result.status), ["budget_exhausted", "budget_exhausted"]);
assert.equal(callsAfterOversizedBody, 1, "an oversized adapter response exhausts the aggregate budget before another fetch");

const aggregateBudget = await researchDecisionSources([req("budget-a", "budget-a", "budget-a"), req("budget-b", "budget-b", "budget-b")], sources, {
  maxBytes: 6, resolveHost: publicResolver,
  requestSource: async (_url, _ip, _signal, byteLimit) => ({ status: 200, contentType: "text/plain", body: Buffer.from(byteLimit >= 4 ? "1234" : "1234") }),
});
assert.deepEqual(aggregateBudget.map(result => result.status), ["observed", "budget_exhausted"], "byte limit covers the full batch");

let failedResponseSecondLimit = 0;
const failedResponseBudget = await researchDecisionSources([
  req("failed-http-budget", "error-one", "failed-http-budget", "http"),
  req("after-failed-http-budget", "error-two", "after-failed-http-budget", "http"),
], sources, {
  maxBytes: 6, resolveHost: publicResolver,
  requestSource: async url => url.pathname.endsWith("error-one")
    ? { status: 503, contentType: "text/plain", body: Buffer.from("1234") }
    : (failedResponseSecondLimit = 2, { status: 200, contentType: "text/plain", body: Buffer.from("123") }),
});
assert.deepEqual(failedResponseBudget.map(result => result.status), ["failed", "budget_exhausted"], "non-success response bodies consume the shared byte budget");
assert.equal(failedResponseSecondLimit, 2);

let failedTransportSecondLimit = 0;
const failedTransportBudget = await researchDecisionSources([
  req("failed-transport-budget", "error-one", "failed-transport-budget", "transport"),
  req("after-failed-transport-budget", "error-two", "after-failed-transport-budget", "transport"),
], sources, {
  maxBytes: 6, resolveHost: publicResolver,
  requestSource: async url => {
    if (url.pathname.endsWith("error-one")) throw Object.assign(new Error("interrupted response"), { bytesReceived: 4 });
    failedTransportSecondLimit = 2;
    return { status: 200, contentType: "text/plain", body: Buffer.from("123") };
  },
});
assert.deepEqual(failedTransportBudget.map(result => result.status), ["failed", "budget_exhausted"], "partial bytes received before a transport failure are charged");
assert.equal(failedTransportSecondLimit, 2);

let partialCalls = 0;
const failedThenObserved = await researchDecisionSources([req("partial-failure", "partial-a", "partial-a"), req("partial-success", "partial-b", "partial-b")], sources, {
  resolveHost: publicResolver,
  requestSource: async url => {
    partialCalls++;
    if (url.pathname.endsWith("partial-a")) throw new Error("mock transport failure");
    return { status: 200, contentType: "text/plain", body: Buffer.from("ok") };
  },
});
assert.equal(failedThenObserved[0].status, "failed");
assert.equal(failedThenObserved[1].status, "observed", "partial success remains available");
assert.equal(partialCalls, 2, "failures do not trigger retries");

const cancel = new AbortController();
cancel.abort();
const cancelled = await researchDecisionSources([req("cancelled", "official", "cancelled")], sources, { signal: cancel.signal, resolveHost: publicResolver, requestSource: mockTransport });
assert.equal(cancelled[0].status, "cancelled");

const inFlightCancel = new AbortController();
const cancelTimer = setTimeout(() => inFlightCancel.abort(), 5);
const cancelledInFlight = await researchDecisionSources([req("active-cancel", "active-cancel", "active-cancel")], sources, {
  signal: inFlightCancel.signal, deadlineMs: 200, resolveHost: publicResolver,
  requestSource: (_url, _ip, signal) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true })),
});
clearTimeout(cancelTimer);
assert.equal(cancelledInFlight[0].status, "cancelled", "client cancellation interrupts an in-flight request");

const timedOut = await researchDecisionSources([req("timeout", "timeout", "timeout")], sources, {
  deadlineMs: 20, resolveHost: publicResolver,
  requestSource: (_url, _ip, signal) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true })),
});
assert.equal(timedOut[0].status, "budget_exhausted");

console.log(JSON.stringify({ passed: true, jsonLimit: 32 * 1024, quota: "12/min; 3 concurrent", plannerLimit: 4, checkedAddressClasses: 24 }));
