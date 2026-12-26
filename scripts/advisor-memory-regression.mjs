import assert from "node:assert/strict";
import { loadTsModule as load } from "./lib/load-ts-module.mjs";

const { createAdvisorReuse } = load("@/lib/advisor-reuse");
const { advisorPreference, applicableFilters, preferenceKey, readPreference } = load("@/lib/advisor-memory");
const { nextPriceChange } = load("@/lib/price-freshness");
const { runDecision, decisionToAdvisorOutput } = load("@/lib/decision-core");
const { decisionForResponse } = load("@/lib/decision-view");
const now = Date.parse("2026-12-25T20:00:00Z");
const input = {
  category:"phone", conditionPreference:"new_only", batteryPriority:"balanced", budget:{ min:0,max:5500,currency:"CNY" },
  intent:"拍照优先，不考虑苹果", minStorageGb:256, useCases:["游戏","私密场景"],
};
const bundle = runDecision(input,{ now:new Date(now).toISOString() });
const request = new Request("https://example.test", {headers:{"X-Decision-View":"advisor"}});
const result = decisionToAdvisorOutput(decisionForResponse(request,bundle));
const session = { id:"a", token:"secret", revision:1, expiresAt:now + 7200000 };
const cache = createAdvisorReuse();
cache.save("a",session,result,input,now);
assert.equal(cache.find("a",{...input,budget:{currency:"CNY",max:5500,min:0}},now+1)?.session,session);
assert.equal(cache.find("a",bundle.input,now)?.result,result);
assert.equal(cache.find("other",input,now)?.session,null);
assert.equal(createAdvisorReuse().find("a",input,now),undefined);
for (const patch of [{budget:{max:5600}}, {minStorageGb:512}, {category:"tablet"}, {intent:"拍照优先，考虑苹果"},
  {excludedBrands:["Xiaomi"]}, {currentDeviceIds:["iphone-14-pro"],replacementIntent:"upgrade"},
  {comparisonItems:[{id:"iphone-17",storage:"256GB"}]}, {useCases:["学习"]}, {batteryPriority:"high"}]) {
  assert.ok(!cache.find("a",{...input,...patch},now));
}
assert.ok(!cache.find("a",input,now+600000));
for (const patch of [{trace:{...result.decision.trace,policyVersion:"old"}},
  {trace:{...result.decision.trace,agent:{mode:"rules_fallback"}}}, {intentRevision:2},
  {status:"needs_input"}, {evaluatedAt:"invalid"}]) {
  cache.save("a",session,{...result,decision:{...result.decision,...patch}},input,now);
  assert.ok(!cache.find("a",input,now));
}
for (const skew of [-3600000,-1504,0,3600000]) {
  const start = now + skew;
  const local = createAdvisorReuse();
  local.save("a",session,result,input,start);
  assert.ok(local.find("a",input,start+2200));
  assert.ok(!local.find("a",input,start+600000));
  local.save("a",session,result,input,start);
  assert.ok(!local.find("a",input,start-1000));
  local.save("a",{...session,expiresAt:now+2000},result,input,start);
  assert.ok(!local.find("a",input,start+2000));
  local.save("a",session,{...result,decision:{...result.decision,nextPriceChangeAt:now+1000}},input,start);
  assert.ok(!local.find("a",input,start+1000));
}
for (const [originalPriceKind,days] of [["used",3],["current",7]]) {
  const offer = {originalPriceKind,observedAt:new Date(now-days*86400000).toISOString(),stale:false,id:"omitted-price"};
  const view = decisionForResponse(request,{...bundle,offers:[...bundle.offers,offer]});
  assert.equal(nextPriceChange([offer],now),now+1);
  assert.equal(view.nextPriceChangeAt,now+1);
  assert.ok(!view.offers.includes(offer));
  cache.save("a",session,{...result,decision:view},input,now);
  assert.ok(cache.find("a",input,now));
  assert.ok(!cache.find("a",input,now+1));
}
for (let i=0;i<4;i++) cache.save("a",{...session,id:String(i)},result,{...input,intent:String(i)},now);
assert.ok(!cache.find("a",{...input,intent:"0"},now));
cache.forget("3");
assert.ok(!cache.find("a",{...input,intent:"3"},now));
cache.clear("a");
assert.ok(!cache.find("a",bundle.input,now));
const p = advisorPreference({...input, comparisonItems:[{id:"secret"}],requiredSoftware:["secret"],token:"secret"});
const key = preferenceKey("phone",false), raw=JSON.stringify(p);
assert.deepEqual(p.scenarios,["游戏","拍照"]);
for (const [intent, expected] of [["想换轻一点的手机",["减轻重量"]],["经常单手握持",["单手握持"]],
  ["不想要更轻的，不打游戏，不拍照",[]],["不玩游戏，通勤办公",["办公","通勤"]]]) {
  assert.deepEqual(advisorPreference({...input,intent,useCases:[]}).scenarios,expected);
}
assert.deepEqual(advisorPreference({...input,intent:"想换轻一点",useCases:["单手握持"]}).scenarios,["单手握持"]);
assert.equal(p.filters.performancePreference,"camera");
assert.deepEqual(p.filters.excludedBrands,["Apple"]);
assert.doesNotMatch(raw,/私密场景|secret|拍照优先|软件|token|intent|comparisonItems/);
assert.deepEqual(readPreference(raw,key),p);
assert.equal(applicableFilters({intent:"只看苹果，游戏更重要"},p).excludedBrands,undefined);
assert.equal(applicableFilters({intent:"只看苹果，游戏更重要"},p).performancePreference,undefined);
assert.equal(readPreference(raw,preferenceKey("tablet",false)),null);
assert.equal(readPreference(raw,preferenceKey("phone",true)),null);
for (const bad of ["{","[]","x".repeat(4097),...[
  {budgetMin:-1},{budgetMax:1e11},{budgetMax:"7000"},{token:"secret"},{currentId:"secret"},
  {filters:{intent:"secret"}},{scenarios:["secret"]},{filters:{requiredBrands:["secret"]}},
].map(change=>JSON.stringify({...p,...change}))]) assert.equal(readPreference(bad,key),null);
const old = advisorPreference({...input,replacementIntent:"upgrade",currentDeviceIds:["iphone-14-pro"]});
assert.equal(readPreference(JSON.stringify(old),preferenceKey("phone",true)).currentId,"iphone-14-pro");
console.log("顾问复用与本机偏好通过，覆盖报价边界、过期、版本、作用域、容量、隐私和无效数据。");
