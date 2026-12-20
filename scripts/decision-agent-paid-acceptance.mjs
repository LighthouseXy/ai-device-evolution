// Explicit opt-in only. Never run --execute before the human approves the paid validation.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadTsModule } from './lib/load-ts-module.mjs';
import { createPaidBudget, PRICE_DATE, VERIFIED_PRICES, PAID_VALIDATION_POLICY } from './lib/decision-paid-budget.mjs';
if (process.argv.includes('--execute') && !PAID_VALIDATION_POLICY.executionEnabled) throw new Error('Paid validation suspended: cumulative cap CNY 3 including prior calls; verified FX and remaining budget unavailable');
const require = createRequire(import.meta.url);
require('@next/env').loadEnvConfig(process.cwd(), false, { info() {}, error() {} });
const { configuredAgentModel, readAgentResponse } = loadTsModule('@/lib/decision-agent-model');
const { runDeviceAgent, DEVICE_AGENT_TOOLS } = loadTsModule('@/lib/decision-agent');
const client = configuredAgentModel();
if (!client) throw new Error('No configured model; paid validation refused');
const price = VERIFIED_PRICES[`${client.provider}:${client.model}`];
if (!price) throw new Error('Configured model has no verified price; paid validation refused');
const args = process.argv.slice(2), execute = args.includes('--execute');
const allowed = new Set(['--execute', '--approved-cap-usd=1', '--limited']);
const limited = args.includes('--limited'), maxRequests = limited ? 3 : 18;
if (args.some(a => !allowed.has(a))) throw new Error('Unknown argument');
console.log(JSON.stringify({ mode: execute ? 'execute' : 'preflight-only', authorization: PAID_VALIDATION_POLICY, provider: client.provider, model: client.model, priceDate: PRICE_DATE, maxRequests, capUsd: 1, hardBatchReservationUsd: maxRequests * (price.contextTokensUpper * price.input + 800 * price.output) / 1e9, credentialsPrinted: false }));
if (execute) {
  if (!args.includes('--approved-cap-usd=1')) throw new Error('Explicit paid approval flag required');
  if (maxRequests * (price.contextTokensUpper * price.input + 800 * price.output) > 1e9) throw new Error('Full three-scenario worst-case reservation exceeds approved cap; no request sent');
  const evidence = path.resolve('docs/research/decision-core-20261023');
  // Fixed ledger: intentional new paid batch requires review, never auto-generate a reset budget.
  const budget = createPaidBudget({ provider: client.provider, model: client.model, maxRequests, priceDate: PRICE_DATE, ledgerPath: path.join(evidence, 'r9-paid-acceptance-ledger.jsonl') });
  const usageReceipts = [], originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url) !== 'https://api.deepseek.com/chat/completions' && String(url) !== 'https://api.openai.com/v1/chat/completions') throw new Error('Unapproved validation endpoint');
    const response = await originalFetch(url, { ...init, redirect: 'error' });
    const row = { request: usageReceipts.length + 1, httpStatus: response.status };
    try {
      const body = await readAgentResponse(response.clone(), 48 * 1024, AbortSignal.timeout(10000));
      const choice = body?.choices?.[0], calls = choice?.message?.tool_calls;
      const knownTools = new Set(DEVICE_AGENT_TOOLS.map(t => t.function.name));
      row.responseShape = { toolCallCount: Array.isArray(calls) ? calls.length : null,
        tools: Array.isArray(calls) ? calls.slice(0, 3).map(c => knownTools.has(c?.function?.name) ? c.function.name : 'unrecognized') : [],
        truncated: choice?.finish_reason === 'length' };
      const u = body?.usage;
      if (u) {
        row.usage = Object.fromEntries(['prompt_tokens', 'completion_tokens', 'total_tokens', 'prompt_cache_hit_tokens', 'prompt_cache_miss_tokens'].filter(k => Number.isSafeInteger(u[k]) && u[k] >= 0).map(k => [k, u[k]]));
        if (row.usage.prompt_tokens !== undefined && row.usage.completion_tokens !== undefined) row.usageCostPeakNoCacheUpperUsd = (row.usage.prompt_tokens * price.input + row.usage.completion_tokens * price.output) / 1e9;
      }
    } catch { row.usageUnavailable = true; }
    usageReceipts.push(row); return response;
  };
  const model = budget.wrap(client), receipts = [];
  let success = false;
  try {
    let input = { category: 'phone', requiredBrands: ['Xiaomi'], minStorageGb: 512, budget: { min: 3000, max: 10000, currency: 'CNY' } };
    for (const [name, turnText] of [['initial', undefined], ['correction', '存储改为256GB'], ['clarification', '这些条件有冲突时请先问我哪项必须保留']]) {
      const bundle = await runDeviceAgent(input, { model, turnText, researchRemaining: 0 });
      receipts.push({ name, mode: bundle.trace.agent?.mode, stopReason: bundle.trace.agent?.stopReason, modelCalls: bundle.trace.modelCalls, toolCalls: bundle.trace.toolCalls, events: bundle.trace.agent?.events, minStorageGb: bundle.input.minStorageGb, selectedVariants: bundle.recommendations.map(r => r.variantId) });
      if (bundle.trace.agent?.mode !== 'model') throw new Error('Model did not complete acceptance scenario');
      if (name === 'correction' && bundle.input.minStorageGb !== 256) throw new Error('Correction not applied');
      input = bundle.input;
    }
    success = true;
  } catch { process.exitCode = 1; }
  finally {
    globalThis.fetch = originalFetch;
    const report = { success, scope: limited ? 'limited maximum 3 real requests; not full three-scenario acceptance' : 'three scenarios', receipts, usageReceipts, budget: budget.summary(), note: 'Reservations retained for failed/cancelled requests; no automatic retries. Full published context reserved per request; diagnostic estimate never authorizes spending. Provider contract/usage correctness remains an external assumption.' };
    budget.close(); fs.writeFileSync(path.join(evidence, 'r9-paid-acceptance-result.json'), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
    console.log(JSON.stringify(report));
  }
}
