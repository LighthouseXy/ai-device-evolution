import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadTsModule } from './lib/load-ts-module.mjs';
const { runDecision } = loadTsModule('@/lib/decision-core');
const { buildDecisionCatalog } = loadTsModule('@/lib/decision-domain');
const { runCurrentDeviceUpgrade, runDecisionWhatIf, runDeviceCombination } = loadTsModule('@/lib/decision-advanced');
const sessions = loadTsModule('@/lib/decision-session');
const { singleConditionPatch } = loadTsModule('@/lib/decision-advanced-ui');
const { CandidateEvidence, DecisionGaps, UpgradeExplanation, References } = loadTsModule('@/components/DecisionEvidence');
const { buildDecisionComparison } = loadTsModule('@/lib/decision-comparison');
const now = '2026-10-23T00:00:00.000Z', ids = ['xiaomi-15-2024', 'iphone-17e-2026'];
const render = (component, props) => renderToStaticMarkup(React.createElement(component, props));
const run = (input, options) => runDecision(input, { ...options, now, deviceIds: ids });
const checks = [];
const first = run({ category: 'phone', requiredBrands: ['Xiaomi'], intent: '至少1TB存储，拍照', budget: { min: 3000, max: 6000 } });
const created = await sessions.createDecisionSession(first.input, run);
try {
  let revision = 1;
  for (const minStorageGb of [512, 2048, 256]) {
    const { session } = await sessions.updateOwnedDecisionSession(created.session.id, created.token, revision, { minStorageGb }, run);
    revision++;
    assert.equal(session.revision, revision);
    assert.equal(session.bundle.input.minStorageGb, minStorageGb, 'explicit revision overrides original 1TB text');
    assert.equal(session.bundle.snapshotId, first.snapshotId);
    const html = render(DecisionGaps, { decision: session.bundle });
    assert.match(html, new RegExp(`需求版本 ${revision}`));
    if (minStorageGb === 2048) {
      assert.equal(session.bundle.recommendations.length, 0);
      assert.match(html, /未能同时满足/); assert.match(html, /不会自动放宽/);
    } else {
      assert.ok(session.bundle.recommendations.length);
      const comparison = buildDecisionComparison(session.bundle, ids).find(row => row.key === 'configuration');
      if (comparison) for (const value of comparison.values) {
        const chosen = session.bundle.recommendations.find(row => session.bundle.variants.find(variant => variant.id === row.variantId)?.legacyIds.includes(value.deviceId));
        if (chosen) assert.ok(session.bundle.claims.some(claim => claim.subject.id === chosen.variantId && claim.predicate === 'configuration' && claim.value === value.value));
      }
      assert.deepEqual(session.bundle.recommendations, run({ ...first.input, minStorageGb }).recommendations);
      assert.ok(session.bundle.recommendations.every(row => row.constraintResults.find(c => c.key === 'storage').status !== 'fail'), 'unknown remains unknown, never forced to pass');
    }
  }
  checks.push('multi-turn-1024-512-2048-256-same-snapshot-and-empty-recovery');
  await assert.rejects(sessions.updateOwnedDecisionSession(created.session.id, created.token, revision, { budget: { max: 2000 } }, run), error => error.status === 400);
  const unchanged = await sessions.getOwnedDecisionSession(created.session.id, created.token);
  assert.equal(unchanged.revision, revision); assert.deepEqual(unchanged.input.budget, first.input.budget);
  await assert.rejects(runDecisionWhatIf(unchanged.bundle, { budget: { max: 2000 } }), error => error.status === 400);
  assert.equal(sessions.normalizeDecisionInput({ category: 'phone', budget: { min: 6000, max: 3000 } }), null);
  assert.deepEqual(singleConditionPatch({}, 'budget', '0'), { budget: { max: 0, currency: 'CNY' } });
  assert.equal(singleConditionPatch(first.input, 'budget', '2000'), null);
  checks.push('conflicting-budget-rejected-without-revision-or-bound-swap');
} finally { await sessions.cancelOwnedDecisionSession(created.session.id, created.token); }
const candidate = first.recommendations[0];
assert.ok(candidate);
const candidateHtml = render(CandidateEvidence, { decision: first, candidate });
assert.match(candidateHtml, /存储至少 1024GB/); assert.match(candidateHtml, /需求场景与证据对应/);
assert.match(candidateHtml, /拍照需求/); assert.match(candidateHtml, /已过期|历史/);
assert.match(candidateHtml, /非独立实测/); assert.doesNotMatch(candidateHtml, /匹配率|匹配百分比/);
checks.push('requirement-source-status-time-and-task-evidence');
// Synthetic status probes test rendering only; they are never catalog input or real measurements.
for (const [status, expected] of [['conflicting', '证据冲突'], ['stale', '已过期'], ['missing', '信息缺失'], ['failed', '核验失败']]) {
  const html = render(References, { decision: { sources: [], claims: [{ id: 'fixture', predicate: 'weight', status, evidenceIds: [] }] }, claimIds: ['fixture'] });
  assert.ok(html.includes(expected)); assert.match(html, /缺少可追溯来源/);
}
checks.push('synthetic-conflicting-stale-missing-failed-display-only');
const historical = buildDecisionCatalog(['samsung-galaxy-s26-plus-2026'], now).offers.find(row => row.observedAt && row.originalPriceKind === 'current' && row.condition === 'new');
assert.ok(historical);
const atQuote = historical.observedAt;
const historicalCatalog = buildDecisionCatalog(['samsung-galaxy-s26-plus-2026'], atQuote);
const price = historicalCatalog.offers.find(row => row.id === historical.id).itemPrice.amount;
const boundaryResults = [price - 1, price, price + 1].map(max => runDecision({ category: 'phone', budget: { max } }, { now: atQuote, deviceIds: ['samsung-galaxy-s26-plus-2026'] }));
const constraint = bundle => [...bundle.candidates.map(row => ({ ...row, constraints: row.constraintResults })), ...bundle.excluded].find(row => row.variantId === historical.variantId)?.constraints.find(row => row.key === 'budget');
assert.equal(constraint(boundaryResults[0])?.status, 'fail');
assert.equal(constraint(boundaryResults[1])?.status, 'unknown', 'exact item price is not complete landed cost');
assert.equal(constraint(boundaryResults[2])?.status, 'unknown');
assert.ok(run({ category: 'phone', budget: 0 }).candidates.every(row => row.constraintResults.find(c => c.key === 'budget').status === 'unknown'), 'stale quote cannot prove either pass or fail');
checks.push('historical-clock-budget-price-minus-one-equal-plus-one-and-stale-zero');
const combo = runDeviceCombination([{ deviceId: ids[0] }, { deviceId: 'apple-watch-series-10-2024' }], { now, budgetCents: 0 });
assert.equal(combo.compatibility, 'unknown'); assert.equal(combo.landedTotalCents, null); assert.equal(combo.budgetStatus, 'unknown');
checks.push('unknown-compatibility-and-total-never-invented');
for (const [maxWeightGrams, action] of [[210, 'keep'], [180, 'consider_upgrade']]) {
  const result = await runCurrentDeviceUpgrade({ category: 'phone', currentDeviceIds: ['huawei-mate-50-2022'], maxWeightGrams, requiredBrands: ['Xiaomi'] }, { now });
  assert.equal(result.upgrade.action, action);
  assert.ok(result.upgrade.currentAssessments.every(row => row.claimIds.length));
  for (const row of result.upgrade.resolvedRequirements) {
    assert.ok(row.currentDeviceId); assert.ok(row.candidateVariantId);
    assert.ok(row.claimIds.every(id => result.evidence.claims.some(claim => claim.id === id)));
  }
  const html = render(UpgradeExplanation, { result, label: id => id });
  assert.match(html, /不升级选项/); assert.match(html, /查看来源与时间/);
  assert.doesNotMatch(html, /实测规格/);
  if (action === 'consider_upgrade') assert.match(html, /从不满足变为有证据支持/);
}
const uncertain = await runCurrentDeviceUpgrade({ category: 'phone', currentDeviceIds: [ids[0]], minStorageGb: 1024 }, { now, deviceIds: ids });
assert.equal(uncertain.upgrade.action, 'needs_evidence');
assert.match(render(UpgradeExplanation, { result: uncertain, label: id => id }), /不等于必须换机/);
checks.push('keep-upgrade-and-unknown-with-per-benefit-evidence');
console.log(JSON.stringify({ passed: true, scenarios: checks, priceBoundary: { itemPrice: price, observedAt: atQuote, note: 'historical-clock test, not a current offer' }, networkCalls: 0, modelCalls: 0, scope: 'Node fixed-catalog, state and SSR; no browser or live-market validation' }));
