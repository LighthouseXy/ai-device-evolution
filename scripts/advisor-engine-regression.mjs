import assert from "node:assert/strict";
import { loadTsModule as load } from "./lib/load-ts-module.mjs";

const { runDecision, resolveDecisionIntent } = load("@/lib/decision-core");
const { agentCatalog } = load("@/lib/decision-agent-catalog");
const { applyDecisionPatch, parseDecisionPatch } = load("@/lib/decision-session");
const { assessCurrentDeviceUpgrade } = load("@/lib/decision-advanced");
const { upgradeSummary, shoppingSummary, keyFacts } = load("@/lib/advisor-highlights");
globalThis.fetch = async () => { throw Error("Offline decision test attempted network access"); };
const now = "2026-12-25T20:00:00Z";
const base = { category:"phone", market:"CN", conditionPreference:"new_only", budget:{ min:0, max:5500, currency:"CNY" }, minStorageGb:256 };
const run = (intent, changes = {}) => runDecision({ ...base, intent, ...changes }, { now });
const camera = run("拍照和游戏都要，拍照更重要");
const purchase = "在中国大陆买全新手机，预算5500元，存储至少256GB。平时通勤看视频，周末拍小孩和宠物，偶尔打游戏，更看重拍照，哪款适合我？";
const explicitPurchase = run(purchase, { market:undefined, conditionPreference:undefined });
assert.equal(explicitPurchase.input.market, "CN");
assert.equal(explicitPurchase.input.conditionPreference, "new_only");
assert.deepEqual(explicitPurchase.assumptions, []);
assert.deepEqual(explicitPurchase.questions, []);
for (const intent of ["不在中国大陆买手机", "在中国大陆买还是去日本买", "旧手机在中国大陆买的", "在中国大陆买的旧机", "在中国大陆使用"]) {
  assert.equal(resolveDecisionIntent({ intent }).market, undefined);
}
assert.equal(resolveDecisionIntent({ intent:"买全新或者二手都行" }).conditionPreference, undefined);
const corrected = resolveDecisionIntent({ intent:purchase, market:"JP", conditionPreference:"used_ok" });
assert.equal(corrected.market, "JP");
assert.equal(corrected.conditionPreference, "used_ok");
const games = run("拍照和游戏都要，游戏更重要");
const ids = b => b.recommendations.map(row => row.deviceId);
assert.notDeepEqual(ids(camera), ids(games), "Changing an explicit priority should surface a different trade-off");
assert.equal(camera.preference.primary, "camera");
assert.equal(games.preference.primary, "performance");
assert.notDeepEqual(agentCatalog(camera).candidates, agentCatalog(games).candidates);
assert.ok(games.recommendations.some(row => row.utility.basis.some(reason => reason.includes("Hz"))));
assert.ok(camera.recommendations.some(row => row.utility.basis.some(reason => reason.includes("长焦"))));
assert.equal(camera.budget.status,"unknown");
assert.match(shoppingSummary(camera),/标价低 ¥500/);
assert.match(shoppingSummary(games),/持续帧率/);
assert.doesNotMatch(keyFacts(camera,camera.recommendations[0]).join(" " ),/（[^）]*$/);
const explicit = run("不打游戏，主要拍照");
assert.equal(explicit.preference.gaming,false);
assert.equal(explicit.preference.primary,"camera");
assert.equal(run("想换一台180克以内的手机").input.maxWeightGrams,180);
for (const decision of [camera, games, run("演唱会拍远"), run("抓拍小孩和宠物"), run("日常通勤续航"), run("单手握持")]) {
  assert.equal(new Set(ids(decision)).size, ids(decision).length);
  assert.ok(decision.recommendations.every(row => !row.constraintResults.some(c => c.status === "fail")));
  assert.ok(decision.recommendations.every(row => {
    const offer = decision.offers.find(o => o.id === row.offerId);
    return !offer || offer.stale || offer.itemPrice.amount <= 5500;
  }));
  assert.ok(decision.questions.length <= 1);
  assert.ok(decision.recommendations.length > 0);
}
const turn = (input,text) => {
  const parsed = parseDecisionPatch(text, input);
  assert.ok(parsed.patch, JSON.stringify(parsed)); return applyDecisionPatch(input,parsed.patch);
};
const changed = turn(camera.input, "我更重视游戏");
assert.equal(changed.performancePreference, "performance");
assert.equal(changed.minStorageGb, 256);
assert.deepEqual(ids(runDecision(changed, { now })), ids(games));
assert.equal(turn(changed, "预算增加500元").budget.max, 6000);
assert.equal(turn(changed, "更看重续航").performancePreference,"battery");
const noApple = turn({ ...base, budget:{ max:12000 } }, "不考虑苹果");
assert.ok(noApple.excludedBrands.includes("Apple"));
assert.ok(runDecision(noApple,{now}).candidates.every(r=>r.brand!=="Apple"));
const tight = run("游戏优先", { budget:{max:2500} });
assert.equal(tight.budget.status,"unknown");
assert.ok(tight.recommendations.every(row => row.purchaseReadiness!=="unknown_stock"));
const upgrade = run("想换一台轻一点的手机", { currentDeviceIds:["iphone-14-pro"], replacementIntent:"upgrade", minStorageGb:undefined, budget:{max:10000} });
upgrade.assessment = assessCurrentDeviceUpgrade(upgrade);
const next = upgrade.recommendations.find(r=>r.deviceId==="iphone-17");
assert.ok(next);
assert.match(upgradeSummary(upgrade,next,"iPhone 14 Pro").detail,/29 克/);
assert.match(upgradeSummary(upgrade,next,"iPhone 14 Pro").detail,/71.5/);
assert.ok(!ids(upgrade).includes("iphone-14-pro"));
console.log("Advisor priorities, hard limits, follow-up, alternatives and upgrade evidence passed", {camera:ids(camera), games:ids(games)});
