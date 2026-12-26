import assert from "node:assert/strict";
import { loadTsModule as load } from "./lib/load-ts-module.mjs";

delete process.env.DEVICE_AGENT_MODE;
delete process.env.DECISION_SESSION_STORE_DIR;
process.env.AI_PROVIDER = "openai";
process.env.OPENAI_API_KEY = "offline-simulation";
const { POST: create } = load("@/app/api/decisions/route");
const { PATCH: patch } = load("@/app/api/decisions/[id]/route");
const { POST: compare } = load("@/app/api/comparisons/route");
const { getOwnedDecisionSession } = load("@/lib/decision-session");
const { runAdvisorDecision, advisorRunnerFor } = load("@/lib/decision-agent");
const { AgentStop } = load("@/lib/decision-agent-model");

let calls = 0, mode = "choose";
const sizes = [];
globalThis.fetch = async (url, init) => {
  assert.equal(url,"https://api.openai.com/v1/chat/completions");
  const request = JSON.parse(init.body);
  calls++;
  sizes.push(Buffer.byteLength(init.body));
  assert.ok(request.max_completion_tokens <= 450);
  assert.ok(request.tools.every(t=>["finish_decision","request_clarification","update_requirements"].includes(t.function.name)));
  assert.doesNotMatch(init.body, /sourceUrl|rawText|tokenHash|http[s]?:\/\//);
  const offer = JSON.parse(request.messages.at(-1).content);
  const candidates = offer.candidates;
  let name = "finish_decision", args;
  if (mode === "timeout") return new Promise(()=>{});
  if (mode === "bad-patch" || mode === "loop" || mode === "refine" && request.messages.length === 2) {
    name = "update_requirements";
    args = { patch: mode === "bad-patch" ? { budget: {max:90000} } : { performancePreference:"camera" } };
  } else if (mode === "clarify") {
    name = "request_clarification"; args = {topic:"software"};
  } else {
    const row=candidates.find(row => row.claims.length);
    args = { selections:[{ variantId:row.variantId, claimIds:[mode==="bad"?"unlisted":row.claims[0].id], reason:row.claims[0].reason }] };
  }
  return Response.json({choices:[{message:{role:"assistant",content:null,tool_calls:[{id:"test"+calls,type:"function",function:{name,arguments:JSON.stringify(args)}}]}}],usage:{total_tokens:360}});
};
const body = (payload, token) => new Request("https://localhost/api/decisions", {
  method:token?"PATCH":"POST", body:JSON.stringify(payload),headers:{"Content-Type":"application/json","X-Decision-View":"advisor",...(token?{"Authorization":"Bearer "+token}:{})} });
const input = {category:"phone", budget:{min:0,max:5500,currency:"CNY"}, market:"CN", minStorageGb:256, intent:"拍照和游戏都要，拍照更重要"};
const complex = {...input,intent:"经常在傍晚记录宠物的生活，还要带到工作室录一整天，应该怎么取舍？"};
const initial = await create(body({input}));
assert.equal(initial.status,201);
const owned = await initial.json();
const ctx = {params:Promise.resolve({id:owned.session.id})};
const update = async (expectedRevision,change) => {
  const response=await patch(body({expectedRevision,...change}, owned.token),ctx);
  assert.equal(response.status,200);return response.json();
};
const a = await update(1,{text:"游戏优先"});
assert.equal(a.advisor.decision.preference.primary,"performance");
const b = await update(2,{patch:{market:"CN"}});
assert.equal(b.session.revision,3);
const c = await update(3,{text:"预算增加500元"});
assert.equal(c.session.input.budget.max,6000);
const d = await update(4,{text:"不考虑苹果"});
assert.equal(d.session.input.minStorageGb,256);
assert.deepEqual(d.session.input.excludedBrands,["Apple"]);
assert.equal((await getOwnedDecisionSession(owned.session.id,owned.token)).modelCallBudgetUsed,0);
assert.equal((await compare(body({deviceIds:["iphone-14-pro","iphone-17"]}))).status,200);
assert.equal(calls,0);
assert.equal((await patch(body({expectedRevision:1,text:"预算增加500元"},owned.token),ctx)).status,409);
const ask = await update(5,{text:"预算增加500元，预算减少300元"});
assert.ok(ask.needsClarification);
assert.equal(ask.session.revision,5);
assert.equal(calls,0);
const limited = (value) => advisorRunnerFor(new Request("https://localhost/api/decisions", {
  headers: { "X-Decision-Model-Limit": value },
}));
assert.throws(()=>limited("3"), /上限/);
assert.throws(()=>limited("-1"), /上限/);
assert.equal((await limited("0")(complex, {})).trace.modelCalls, 0);
assert.equal((await limited("2")(complex, {modelRemaining:0})).trace.modelCalls, 0);
assert.equal(calls, 0);
const picked = await (await create(body({input:complex}))).json();
assert.equal(calls,1);
assert.equal(picked.advisor.source,"ai");
assert.equal(picked.advisor.decision.trace.agent.reportedTokens,360);
assert.ok(picked.advisor.decision.recommendations.every(r=>r.rationaleClaimIds.every(id=>r.claimIds.includes(id))));
mode="refine";
const capped = await limited("1")(complex,{});
assert.equal(capped.trace.modelCalls,1);
assert.equal(capped.trace.agent.stopReason,"model_call_budget");
const refined=await runAdvisorDecision(complex);
assert.equal(refined.trace.modelCalls,2);
assert.equal(refined.trace.agent.mode,"model");
assert.equal(refined.input.minStorageGb,256);
assert.equal(refined.preference.primary,"camera");
const turn=await update(5,{text:"平时更在意能否记录孩子成长的瞬间"});
assert.equal(turn.advisor.decision.trace.modelCalls,2);
assert.equal((await getOwnedDecisionSession(owned.session.id,owned.token)).modelCallBudgetUsed,2);
mode="bad";
const bad=await runAdvisorDecision(complex);
assert.equal(bad.trace.agent.mode,"rules_fallback");
assert.equal(bad.trace.agent.stopReason,"unsupported_selection");
mode="bad-patch";
const rejected=await runAdvisorDecision(complex);
assert.equal(rejected.trace.agent.mode,"rules_fallback");
assert.equal(rejected.input.budget.max,5500);
mode="loop";
const loop=await runAdvisorDecision(complex);
assert.equal(loop.trace.modelCalls,2);
assert.equal(loop.trace.agent.mode,"rules_fallback");
mode="clarify";
const question=await runAdvisorDecision(complex);
assert.equal(question.questions.length,1);
assert.equal(question.status,"needs_input");
assert.equal(question.recommendations.length,0);
mode="timeout";
const timed=await runAdvisorDecision(complex, {limits:{modelTimeoutMs:30}});
assert.equal(timed.trace.agent.stopReason,"model_timeout");
const signal=AbortSignal.abort();
await assert.rejects(runAdvisorDecision(input,{signal}),AgentStop);
console.log(JSON.stringify({passed:true,networkCalls:0,formAndFourEditsAndCompare:0,normalModelCalls:1,revisedModelCalls:2,firstRequestBytes:sizes[0],mockCalls:calls}));
