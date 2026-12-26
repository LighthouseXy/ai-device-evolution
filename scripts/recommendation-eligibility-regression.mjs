import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadTsModule } from './lib/load-ts-module.mjs';
process.env.OPENAI_API_KEY=''; process.env.DEEPSEEK_API_KEY=''; process.env.DEVICE_AGENT_MODE='rules';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'eligibility-session-')); process.env.DECISION_SESSION_STORE_DIR=root;
const {isRecommendationBrandEligible,RECOMMENDATION_POLICY_VERSION,ADVISOR_RESULT_CACHE_KEY}=loadTsModule('@/lib/recommendation-eligibility');
const {allDevices,catalogDevicesFlat,getCatalogDevice}=loadTsModule('@/lib/devices-db');
const {runDecision,validateDecisionClaims}=loadTsModule('@/lib/decision-core');
const {buildDecisionCatalog}=loadTsModule('@/lib/decision-domain');
const {runDeviceAgent}=loadTsModule('@/lib/decision-agent');
const {agentCatalog}=loadTsModule('@/lib/decision-agent-catalog');
const {buildDeviceAdvisorContext,groundDeviceAdvisorOutput,runFallbackDeviceAdvisor}=loadTsModule('@/lib/device-advisor-rules');
const sessions=loadTsModule('@/lib/decision-session');
const net=globalThis.fetch; globalThis.fetch=()=>{throw Error('network forbidden');};
const banned=allDevices.filter(d=>!isRecommendationBrandEligible(d.brand));
const bannedCatalog=catalogDevicesFlat.filter(d=>!isRecommendationBrandEligible(d.brand));
const first=banned.find(d=>d.id==='sony-xperia-5-iv-2022') ?? banned[0]; const id=first.id; const alias=getCatalogDevice(id).id;
let passed=0;
async function test(name,fn){try{await fn();passed++;console.log('PASS',name);}catch(e){process.exitCode=1;console.error('FAIL',name,e.stack);}}
const message=(name,args,i)=>({message:{role:'assistant',content:null,tool_calls:[{id:`c${i}`,type:'function',function:{name,arguments:JSON.stringify(args)}}]}});
try {
 await test('exact directory counts and brand semantics; browsing remains',()=>{
   for(const brand of ['Sony','Meizu','ZUK','Smartisan','Nut','Other']) assert.equal(isRecommendationBrandEligible(brand),false,brand);
   for(const brand of ['Apple','Google','Samsung','Xiaomi','Unknown Example']) assert.equal(isRecommendationBrandEligible(brand),true,brand);
   assert.ok(banned.length>0&&bannedCatalog.length>0); assert.ok(allDevices.some(d=>d.id===id)); assert.ok(catalogDevicesFlat.some(d=>d.id===alias));
   console.log('COUNTS',JSON.stringify({raw:banned.length,catalog:bannedCatalog.length,byBrand:Object.fromEntries([...new Set(banned.map(d=>d.brand))].map(b=>[b,banned.filter(d=>d.brand===b).length])),sampleRaw:id,sampleCanonical:alias}));
 });
 await test('real aliases resolve and forbidden-only scope returns empty',()=>{
   assert.equal(getCatalogDevice(id).id,alias); assert.equal(isRecommendationBrandEligible(getCatalogDevice(alias).brand),false); const otherAlias='xiaomi-band-3-nfc-2018'; assert.equal(getCatalogDevice(otherAlias).id,'xiaomi-band-3-2018'); assert.equal(isRecommendationBrandEligible(getCatalogDevice(otherAlias).brand),true);
   const result=runDecision({category:'phone'},{deviceIds:[id]}); assert.equal(result.candidates.length,0); assert.equal(result.recommendations.length,0); assert.equal(result.alternatives.length,0);
 });
 const result=runDecision({category:'phone'});
 await test('decision candidate, recommendation, alternative exclude Other',()=>{ assert.equal(result.trace.policyVersion,RECOMMENDATION_POLICY_VERSION); for(const row of [...result.candidates,...result.recommendations,...result.alternatives]) assert.ok(isRecommendationBrandEligible(getCatalogDevice(row.deviceId).brand)); assert.ok(result.candidates.length); });
 await test('claim validation resolves true banned identity even forged candidate',()=>{const variant=buildDecisionCatalog([id]).variants[0]; assert.ok(variant); for(const rawId of [id,alias]) {const forged={...result,candidates:[{...result.candidates[0],deviceId:rawId,variantId:variant.id}]}; assert.ok(validateDecisionClaims(forged,{variantId:variant.id,claimIds:[]}).errors.includes('recommendation_ineligible'));} const allowed={...result,candidates:[{...result.candidates[0],deviceId:'xiaomi-band-3-nfc-2018',variantId:'alias-fixture'}]}; assert.equal(validateDecisionClaims(allowed,{variantId:'alias-fixture',claimIds:[]}).valid,true);});
 await test('agent observed candidates exclude Other and rejects forced forbidden variant',async()=>{
   const variant=buildDecisionCatalog([id]).variants[0]; let n=0,observed=false;
   const catalog = agentCatalog(result);
   const model = {provider:'synthetic',model:'synthetic',async complete(messages) {
     if (n++ === 0) return message('update_requirements',{patch:{}},n);
     if (n === 2) return message('retrieve_catalog',{},n);
     const obs = JSON.parse(messages.filter(m => m.role === 'tool').at(-1).content);
     assert.ok(obs.candidates.length);
     for (const candidate of obs.candidates) {
       const row = catalog.resolve(candidate.variantId);
       assert.ok(result.candidates.includes(row));
       assert.equal(candidate.model, row.model);
       assert.ok(isRecommendationBrandEligible(getCatalogDevice(row.deviceId).brand));
     }
     observed = true;
     return message('finish_decision',{selections:[{variantId:variant.id,claimIds:[],reason:'evidence'}]},n);
   }};
   const r=await runDeviceAgent({category:'phone'},{model}); assert.ok(observed); assert.equal(r.trace.agent.mode,'rules_fallback'); assert.equal(r.trace.agent.stopReason,'unexposed_variant'); for(const row of r.recommendations) assert.ok(isRecommendationBrandEligible(getCatalogDevice(row.deviceId).brand));
 });
 await test('model unavailable and legacy context/final exclude forbidden ID',async()=>{const r=await runDeviceAgent({category:'phone'},{model:null}); assert.equal(r.trace.agent.mode,'rules_fallback'); for(const row of r.recommendations) assert.ok(isRecommendationBrandEligible(getCatalogDevice(row.deviceId).brand)); const ctx=buildDeviceAdvisorContext({category:'phone'}); assert.ok(ctx.candidateShortlist.every(c=>isRecommendationBrandEligible(c.brand))); const output=groundDeviceAdvisorOutput({category:'phone'},{answer:'',recommendedDeviceIds:[id],recommendedQuoteIds:['synthetic'],confidence:0.5}); assert.equal(output,null); const fallback=runFallbackDeviceAdvisor({category:'phone'}); assert.ok(fallback.devices.every(d=>isRecommendationBrandEligible(getCatalogDevice(d.deviceId).brand)));});
 await test('stale session policy rejected and current policy accepted',async()=>{const base=runDecision({category:'phone'},{deviceIds:[id]}); const runner=(_i,o)=>({...base,decisionId:o.decisionId,intentRevision:o.revision,trace:{...base.trace,policyVersion:RECOMMENDATION_POLICY_VERSION}}); const created=await sessions.createDecisionSession({category:'phone'},runner); assert.ok(await sessions.getOwnedDecisionSession(created.session.id,created.token)); const old=(_i,o)=>({...runner(_i,o),trace:{...base.trace,policyVersion:'decision-core-2.1.0'}}); await assert.rejects(sessions.createDecisionSession({category:'phone'},old),e=>e.status===410); });
 await test('result cache retains the policy version and separates transferred comparisons', () => {
   const { advisorStateKey, handoffKey } = loadTsModule('@/lib/advisor-handoff');
   assert.equal(ADVISOR_RESULT_CACHE_KEY,'advisor:v3:preferences:result');
   assert.notEqual(ADVISOR_RESULT_CACHE_KEY,'advisor:v2:other-excluded:result');
   assert.notEqual(ADVISOR_RESULT_CACHE_KEY,'advisor:v1:result');
   const panel = fs.readFileSync('src/components/DeviceAdvisorPanel.tsx','utf8');
   assert.match(panel,/useSessionState<[^\n]+>\(scoped\(ADVISOR_RESULT_CACHE_KEY\), null\)/);
   assert.match(panel,/scoped\("advisor:v1:budgetMin"\)/);
   for (const key of [ADVISOR_RESULT_CACHE_KEY, 'advisor:v1:budgetMin']) {
     assert.equal(advisorStateKey('', key), key);
     const scoped = ['a', 'b'].map(token => advisorStateKey(handoffKey(token.repeat(32)), key));
     assert.equal(new Set([key, ...scoped]).size, 3);
     assert.ok(scoped.every(name => name.endsWith(':' + key)));
   }
 });
 console.log(`RESULT ${passed}/8 passed; synthetic model and no network`);
} finally { globalThis.fetch=net; fs.rmSync(root,{recursive:true,force:true}); }
