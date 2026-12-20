import assert from "node:assert/strict";
import { loadTsModule } from "./lib/load-ts-module.mjs";

const { prepareAdvisorHandoff, handoffKey } = loadTsModule("@/lib/advisor-handoff");
const stored = new Map();
globalThis.window = { sessionStorage: { setItem: (key, value) => stored.set(key, value) } };
const currentId = "iphone-17-pro";
const item = { id: "iphone-17e-2026", storage: "256GB", color: "浅粉色" };
const task = { intent: "upgrade", category: "phone", items: [{ id: currentId }, item], currentId, query: "通勤续航", onlySelected: true };
const href = prepareAdvisorHandoff(task);
assert.match(href, /^\/advisor\?intent=upgrade&handoff=[a-f0-9]{32}$/);
const key = handoffKey(new URL(href, "https://example.test").searchParams.get("handoff"));
assert.deepEqual(JSON.parse(stored.get(key)), { ...task, items: [item] });
assert.notEqual(prepareAdvisorHandoff(task), href);
window.sessionStorage.setItem = () => { throw new Error("unavailable"); };
assert.ok(!prepareAdvisorHandoff(task).includes(currentId));
delete globalThis.window;

const { normalizeDecisionInput, applyDecisionPatch, createDecisionSession } = loadTsModule("@/lib/decision-session");
const { runDecision } = loadTsModule("@/lib/decision-core");
const options = { deviceIds: [item.id, currentId, "iphone-17"], now: "2026-12-14T00:00:00Z" };
const input = { category: "phone", currentDeviceIds: [currentId], replacementIntent: "upgrade", comparisonItems: [item], onlySelected: true, budget: { max: 6000, currency: "CNY" } };
assert.equal(normalizeDecisionInput({ ...input, comparisonItems: [] }), null);
assert.equal(normalizeDecisionInput({ ...input, comparisonItems: [{ ...item, storage: 256 }] }), null);
const adjusted = applyDecisionPatch(input, { batteryPriority: "high" });
assert.deepEqual(adjusted.comparisonItems, [item]);
assert.equal(adjusted.onlySelected, true);
const { session } = await createDecisionSession(adjusted, (value, opts) => runDecision(value, { ...opts, ...options }), options);
const result = session.bundle;
assert.deepEqual(result.assessment.upgrade.currentDeviceIds, [currentId]);
assert.deepEqual([...new Set(result.candidates.map(row => row.deviceId))], [item.id]);
assert.match(result.recommendations[0].priceText, /浅粉色.*256GB/);
const low = runDecision({ ...input, budget: { max: 4000 } }, options);
assert.equal(low.recommendations.length, 0);
const expanded = runDecision({ ...input, onlySelected: false }, options);
assert.ok(expanded.candidates.some(row => row.deviceId !== item.id));
assert.ok(expanded.candidates.every(row => row.deviceId !== currentId));
const { runDeviceAgent } = loadTsModule("@/lib/decision-agent");
const selected = ["iphone-air", "iphone-17-pro"];
const fallback = await runDeviceAgent({
  category: "phone", intent: "平时通勤想要轻一点，周末经常拍远处的风景。",
  comparisonItems: selected.map(id => ({ id, storage: "256GB" })), onlySelected: true,
}, { ...options, deviceIds: selected, model: null });
assert.deepEqual(new Set(fallback.candidates.map(row => row.deviceId)), new Set(selected));
assert.equal(fallback.trace.modelCalls, 0);
const wrongColor = runDecision({ ...input, comparisonItems: [{ ...item, color: "其他颜色" }] }, options);
assert.ok(wrongColor.candidates.length && wrongColor.candidates.every(row => !row.offerId));
console.log("顾问转入、换机、配置、预算与范围回归通过");
