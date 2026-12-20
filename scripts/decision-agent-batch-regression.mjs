import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { loadTsModule } from './lib/load-ts-module.mjs';
const { runDeviceAgent } = loadTsModule('@/lib/decision-agent');
const { AgentStop } = loadTsModule('@/lib/decision-agent-model');
// Derived trace facts only; the real provider response, tool names and arguments were not retained.
const derivedRealTrace = { modelCalls: 3, completedTools: ['update_requirements', 'retrieve_catalog'], stopReason: 'invalid_tool_batch', adapterAcceptedCallCount: [2, 3] };
console.log('DERIVED REAL TRACE', JSON.stringify(derivedRealTrace));
console.log('All tool calls below are synthetic protocol fixtures, not the real provider response.');
const input = { category: 'phone', requiredBrands: ['Xiaomi'], minStorageGb: 512, budget: { min: 3000, max: 10000, currency: 'CNY' } };
const mk = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const msg = calls => ({ message: { role: 'assistant', content: null, tool_calls: calls } });
const originalFetch = globalThis.fetch; globalThis.fetch = () => { throw Error('Network forbidden'); };
let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log('PASS', name); } catch (e) { process.exitCode = 1; console.error('FAIL', name, e.stack); } }
async function run(makeBatch, { limit, cancel, repeat } = {}) {
  let round = 0, seen = false, batchIds = [];
  const controller = new AbortController();
  const model = { provider:'synthetic', model:'synthetic', async complete(messages) {
    if (round++ === 0) return msg([mk('update', 'update_requirements', {patch:{}})]);
    if (round === 2) return msg([mk('catalog', 'retrieve_catalog', {})]);
    const catalog = messages.filter(m => m.role === 'tool').map(m => JSON.parse(m.content)).find(o => o.candidates);
    const row = catalog.candidates.find(c => c.claims.length); assert.ok(row);
    const ctx = { row, catalog, mk };
    if (round === 3) { const calls = makeBatch(ctx); batchIds = calls.map(c => c.id); if (cancel) controller.abort(); return msg(calls); }
    if (repeat) return msg(makeBatch(ctx));
    const toolMessages = messages.filter(m => m.role === 'tool');
    assert.deepEqual(toolMessages.slice(-batchIds.length).map(m => m.tool_call_id), batchIds);
    seen = true;
    return msg([mk('finish', 'finish_decision', {selections:[{variantId:row.variantId, claimIds:[row.claims[0].id], reason:'evidence'}]})]);
  }};
  const result = await runDeviceAgent(input, { model, ...(limit ? {limits:{toolCalls:limit}} : {}), signal:controller.signal });
  return { result, seen };
}
const reads = ({row,catalog}) => [mk('e','get_evidence',{claimIds:[row.claims[0].id]}), mk('c','check_constraints',{variantIds:[row.variantId]}), mk('p','check_constraints',{variantIds:[catalog.candidates[1].variantId]})];
try {
  for (const n of [1,2,3]) await test(`${n} read tools return ordered observations and model finishes`, async () => { const {result,seen} = await run(ctx => reads(ctx).slice(0,n)); assert.equal(result.trace.agent.mode,'model',JSON.stringify(result.trace.agent)); assert.equal(result.trace.agent.stopReason,'decision'); assert.ok(seen); assert.deepEqual(result.trace.agent.events.filter(e=>e.stage==='tool_batch').map(e=>e.status), ['received_1','received_1',`received_${n}`,'received_1']); });
  for (const [name, factory, reason] of [
    ['control plus read', ctx => [mk('u','update_requirements',{patch:{minStorageGb:256}}), reads(ctx)[0]], 'invalid_tool_batch'],
    ['finish plus unknown', () => [mk('f','finish_decision',{selections:[]}),mk('x','unknown',{})], 'invalid_tool_batch'],
    ['duplicate id', ctx => [reads(ctx)[0], {...reads(ctx)[1],id:'e'}], 'repeated_call_id'],
    ['repeat fingerprint', ctx => [reads(ctx)[0], {...reads(ctx)[0],id:'other'}], 'repeated_tool_loop'],
    ['invalid arguments', ctx => [reads(ctx)[0],mk('bad','check_constraints',{variantIds:[ctx.row.variantId],extra:true})], 'invalid_tool_arguments'],
    ['unbound source', ctx => [reads(ctx)[0],mk('bad','read_registered_sources',{sourceIds:['not-registered']})], 'source_not_bound_to_gap'],
    ['more than three', ctx => [...reads(ctx),mk('extra','get_evidence',{claimIds:[ctx.row.claims[0].id]})], 'invalid_tool_batch'],
  ]) await test(`${name} rejected with visible fallback`, async () => { const {result} = await run(factory); assert.equal(result.trace.agent.mode,'rules_fallback'); assert.equal(result.trace.agent.stopReason,reason); if (name === 'control plus read' || name === 'finish plus unknown') { const events=result.trace.agent.events; const batch=events.findIndex(e=>e.stage==='tool_batch' && e.status==='received_2'); const stop=events.findIndex(e=>e.stage==='stop' && e.status==='invalid_tool_batch'); assert.ok(batch >= 0 && batch < stop); assert.deepEqual(Object.keys(events[batch]).sort(), ['seq','stage','status']); } assert.match(result.explanation,/规则降级/); assert.equal(result.input.minStorageGb,512); });
  await test('large three-tool observations hit default context limit visibly', async () => { const {result} = await run(ctx => [reads(ctx)[0], reads(ctx)[1], mk('compare','compare_candidates',{variantIds:ctx.catalog.candidates.slice(0,2).map(c=>c.variantId)})]); assert.equal(result.trace.agent.stopReason,'context_budget'); assert.equal(result.trace.agent.mode,'rules_fallback'); });
  await test('repeated batch across model turns rejected', async () => { const {result} = await run(ctx => reads(ctx).slice(0,2), {repeat:true}); assert.equal(result.trace.agent.stopReason,'repeated_call_id'); assert.equal(result.trace.agent.mode,'rules_fallback'); });
  await test('batch budget prechecked before any batch tool', async () => { const {result} = await run(ctx => reads(ctx).slice(0,2), {limit:3}); assert.equal(result.trace.agent.stopReason,'tool_budget'); assert.equal(result.trace.toolCalls,2); });
  await test('cancelled before batch prevents execution', async () => { await assert.rejects(run(ctx => reads(ctx).slice(0,2), {cancel:true}), e => e instanceof AgentStop && e.reason === 'cancelled'); });
  await test('CNY cumulative pause rejects execute before env or network and preserves ledger', () => {
    const runner = new URL('./decision-agent-paid-acceptance.mjs', import.meta.url);
    const source = fs.readFileSync(runner, 'utf8');
    assert.ok(source.indexOf('!PAID_VALIDATION_POLICY.executionEnabled') < source.indexOf('loadEnvConfig('));
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'cny-pause-'));
    const ledger = path.join(cwd, 'synthetic-ledger.jsonl'); fs.writeFileSync(ledger, 'synthetic historical reservation\n');
    const hash = () => createHash('sha256').update(fs.readFileSync(ledger)).digest('hex');
    const before = hash();
    try {
      const child = spawnSync(process.execPath, [runner.pathname, '--execute', '--approved-cap-usd=1', '--limited'], {cwd, env:{}, encoding:'utf8'});
      assert.notEqual(child.status, 0); assert.match(child.stderr, /cumulative cap CNY 3 including prior calls/);
      assert.equal(hash(), before); assert.deepEqual(fs.readdirSync(cwd), ['synthetic-ledger.jsonl']);
    } finally { fs.rmSync(cwd, {recursive:true, force:true}); }
  });
  console.log(`RESULT ${passed}/15 passed; offline synthetic model; no network or real credentials`);
} finally { globalThis.fetch = originalFetch; }
