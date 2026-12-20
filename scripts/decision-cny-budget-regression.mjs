import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspectHistoricalReservations, assessCny, CNY_POLICY, createCnyPlanningLedger } from './lib/decision-cny-budget.mjs';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cny-budget-test-'));
const ledger = path.join(dir, 'ledger.jsonl');
const write = rows => fs.writeFileSync(ledger, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
let passed=0;
async function test(name, fn) { try { await fn(); passed++; console.log('PASS',name); } catch(e) { process.exitCode=1; console.error('FAIL',name,e.stack); } }
try {
  write([{event:'budget'}, {event:'reserved',request:1,reservedNanoUsd:'315532800'}, {event:'reserved',request:2,reservedNanoUsd:'315532800'}]);
  const initial = inspectHistoricalReservations(ledger);
  await test('history survives reopening unchanged and remains pending', () => { assert.deepEqual(inspectHistoricalReservations(ledger),initial); assert.equal(initial.reservations.length,2); assert.ok(initial.reservations.every(r=>r.status==='pending_verification')); });
  await test('unknown history cannot be released even at zero or after cancellation', () => { for (const history of [initial.reservations, [{status:'cancelled',verifiedCnyMicroFen:0}], [{status:'pending_verification',verifiedCnyMicroFen:0}]]) { const r=assessCny({history,additionalReserveMicroFen:0}); assert.equal(r.mayReserve,false); assert.equal(r.reason,'historical_amount_unverified'); assert.equal(r.executionAllowed,false); } });
  await test('three yuan inclusive boundary and excess', () => { const history=[{status:'settled_verified',verifiedCnyMicroFen:200000000}]; for (const [amount,allowed] of [[100000000,true],[100000001,false]]) { const r=assessCny({history,additionalReserveMicroFen:amount}); assert.equal(r.mayReserve,allowed); assert.equal(r.executionAllowed,false); } });
  await test('simulated settled values assess only, never enable execution', () => { assert.equal(CNY_POLICY.executionEnabled,false); for (const history of [[],[{status:'settled_verified',verifiedCnyMicroFen:0}]]) { const r=assessCny({history,additionalReserveMicroFen:0}); assert.equal(r.mayReserve,true); assert.equal(r.executionAllowed,false); assert.equal(r.reason,'real_execution_disabled'); } });
  await test('negative, invalid and unsafe amounts rejected or stay pending', () => { for (const extra of [-1,1.5,NaN,Number.MAX_SAFE_INTEGER+1]) assert.throws(()=>assessCny({history:[],additionalReserveMicroFen:extra}),/Invalid budget input/); for(const capFen of [-1,0,301,NaN,Number.MAX_SAFE_INTEGER+1]) assert.throws(()=>assessCny({history:[],additionalReserveMicroFen:0,capFen}),/Invalid budget input/); for(const v of [-1,Number.MAX_SAFE_INTEGER+1]) assert.equal(assessCny({history:[{status:'settled_verified',verifiedCnyMicroFen:v}],additionalReserveMicroFen:0}).mayReserve,false); });
  await test('sum uses exact arithmetic without overflow', () => { const r=assessCny({history:[{status:'settled_verified',verifiedCnyMicroFen:Number.MAX_SAFE_INTEGER},{status:'settled_verified',verifiedCnyMicroFen:Number.MAX_SAFE_INTEGER}],additionalReserveMicroFen:Number.MAX_SAFE_INTEGER}); assert.equal(r.projectedMicroFen,(BigInt(Number.MAX_SAFE_INTEGER)*3n).toString()); assert.equal(r.mayReserve,false); });
  await test('malformed historical ledger rejected', () => { for (const rows of [[{event:'not-budget'}],[{event:'budget'},{event:'reserved',request:2,reservedNanoUsd:'1'}],[{event:'budget'},{event:'reserved',request:1,reservedNanoUsd:'-1'}],[{event:'budget'},{event:'other',request:1,reservedNanoUsd:'1'}]]) { write(rows); assert.throws(()=>inspectHistoricalReservations(ledger)); } fs.writeFileSync(ledger,'not json\n'); assert.throws(()=>inspectHistoricalReservations(ledger)); });
  await test('planning ledger persists reservations and never refunds failures', () => {
    const p=path.join(dir,'plan.jsonl'); const b=createCnyPlanningLedger({history:[],ledgerPath:p});
    assert.equal(b.reserve(100000000).mayReserve,true); assert.equal(b.reserve(200000000).mayReserve,true);
    const rejected=b.reserve(1); assert.equal(rejected.mayReserve,false); assert.equal(rejected.reservedMicroFen,'300000000'); assert.equal(rejected.settledMicroFen,'0');
    assert.equal(typeof b.refund,'undefined'); b.close(); assert.throws(()=>b.reserve(1),/unavailable/);
    const rows=fs.readFileSync(p,'utf8').trim().split('\n').map(JSON.parse); assert.equal(rows.filter(r=>r.event==='reserved').length,2);
    assert.throws(()=>createCnyPlanningLedger({history:[],ledgerPath:p}),/EEXIST/);
  });
  await test('pending history cannot be admitted by planning ledger', () => { const p=path.join(dir,'pending.jsonl'); const b=createCnyPlanningLedger({history:initial.reservations,ledgerPath:p}); assert.equal(b.reserve(0).mayReserve,false); b.close(); assert.equal(fs.readFileSync(p,'utf8').trim().split('\n').length,1); });
  for (const method of ['writeSync','fsyncSync']) await test(`${method} failure permanently stops ledger`, () => {
    const p=path.join(dir,method+'.jsonl'); const b=createCnyPlanningLedger({history:[],ledgerPath:p}); const original=fs[method];
    try { fs[method]=()=>{throw new Error('synthetic failure');}; assert.throws(()=>b.reserve(1),/write failed/); }
    finally { fs[method]=original; }
    assert.throws(()=>b.reserve(1),/unavailable/); b.close(); assert.throws(()=>createCnyPlanningLedger({history:[],ledgerPath:p}),/EEXIST/);
  });
  console.log(`RESULT ${passed}/11 passed; synthetic files only; no network or credentials`);
} finally { fs.rmSync(dir,{recursive:true,force:true}); }
