import fs from 'node:fs';
// USD per million tokens converted to integer nano-USD per token. No cache discount.
export const VERIFIED_PRICES = Object.freeze({
  'deepseek:deepseek-flash': { input: 300, output: 1200, contextTokensUpper: 1048576 },
  'deepseek:deepseek-v4-flash': { input: 300, output: 1200, contextTokensUpper: 1048576 },
  'openai:gpt-4.1-mini': { input: 400, output: 1600, contextTokensUpper: 1048576 },
});
export const PRICE_DATE = '2026-10-27';
// Current authorization supersedes historical USD limits; no unverified FX conversion.
export const PAID_VALIDATION_POLICY = Object.freeze({ currency: 'CNY', cumulativeCap: 3, executionEnabled: false, includesPriorCalls: true });
export function createPaidBudget({ provider, model, maxRequests = 18, capUsd = 1, priceDate, now = new Date().toISOString(), ledgerPath }) {
  const price = VERIFIED_PRICES[`${provider}:${model}`];
  if (!price || priceDate !== PRICE_DATE || now.slice(0, 10) !== PRICE_DATE) throw new Error('Unverified or stale provider/model price');
  if (!Number.isInteger(maxRequests) || maxRequests < 1 || maxRequests > 18 || !Number.isFinite(capUsd) || capUsd <= 0 || capUsd > 1) throw new Error('Invalid acceptance budget');
  const cap = BigInt(Math.floor(capUsd * 1e9)); let spent = 0n, count = 0, stopped = false;
  // Exclusive ledger prevents accidental restart from resetting the same validation budget.
  const fd = fs.openSync(ledgerPath, 'wx', 0o600);
  const record = row => { fs.writeSync(fd, JSON.stringify(row) + '\n'); fs.fsyncSync(fd); };
  record({ event: 'budget', provider, model, priceDate, maxRequests, capNanoUsd: String(cap), ratesNanoUsdPerToken: price });
  const reserve = (messages, tools, outputTokens) => {
    if (stopped) throw new Error('Budget stopped');
    if (!Number.isInteger(outputTokens) || outputTokens < 1 || outputTokens > 800) throw new Error('Invalid output budget');
    const bytes = Buffer.byteLength(JSON.stringify({ messages, tools }));
    if (bytes > 32768) throw new Error('Context budget exceeded');
    // The estimate is diagnostic. Reserve the full published model context to bound billing
    // without assuming a tokenizer/framing conversion. Output is additionally reserved.
    const cost = BigInt(price.contextTokensUpper) * BigInt(price.input) + BigInt(outputTokens) * BigInt(price.output);
    if (count >= maxRequests || spent + cost > cap) { stopped = true; throw new Error('Paid acceptance budget exhausted'); }
    const row = { event: 'reserved', request: count + 1, inputSerializedBytes: bytes, inputTokensReserved: price.contextTokensUpper, outputTokensMaximum: outputTokens, reservedNanoUsd: String(cost), cumulativeNanoUsd: String(spent + cost) };
    // Reserve durably before any network action. No refund for cancellation/errors/retries.
    try { record(row); } catch { stopped = true; throw new Error('Budget ledger write failed'); }
    spent += cost; count++; return row;
  };
  return { wrap(modelClient) {
    if (modelClient.provider !== provider || modelClient.model !== model) throw new Error('Provider/model differs from priced approval');
    return { provider, model, async complete(messages, tools, signal, outputTokens) {
      const reservation = reserve(messages, tools, outputTokens);
      const reply = await modelClient.complete(messages, tools, signal, outputTokens);
      if (reply.tokens !== undefined && (!Number.isSafeInteger(reply.tokens) || reply.tokens < 0 || reply.tokens > reservation.inputTokensReserved + outputTokens)) { stopped = true; throw new Error('Provider usage exceeds reserved estimate'); }
      return reply;
    } };
  }, summary: () => ({ requests: count, reservedNanoUsd: String(spent), capNanoUsd: String(cap), stopped }), close() { stopped = true; fs.closeSync(fd); } };
}
