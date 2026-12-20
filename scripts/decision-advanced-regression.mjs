import assert from "node:assert/strict";
import { loadTsModule } from "./lib/load-ts-module.mjs";

const { allDevices } = loadTsModule("@/lib/devices-db");
const { buildDecisionCatalog } = loadTsModule("@/lib/decision-domain");
const { runDecision } = loadTsModule("@/lib/decision-core");
const { runDecisionWhatIf, runDeviceCombination, runCurrentDeviceUpgrade, DecisionAdvancedInputError } = loadTsModule("@/lib/decision-advanced");
const { POST: combinationsPost } = loadTsModule("@/app/api/combinations/route");
const { POST: upgradesPost } = loadTsModule("@/app/api/upgrades/route");

const now = "2026-10-23T12:00:00.000Z";
const fullCatalog = buildDecisionCatalog(undefined, now);
const phone = allDevices.find(device => device.category === "phone");
const watch = allDevices.find(device => device.category === "watch");
assert.ok(phone && watch, "the supported five categories include phone and watch fixtures");

const unknownCombo = runDeviceCombination([{ deviceId: phone.id }, { deviceId: watch.id }], { now, budgetCents: 2_000_000 });
assert.equal(unknownCombo.compatibility, "unknown", "USB-C or category pairing alone must not prove a device relationship");
assert.ok(unknownCombo.relationships.every(pair => pair.status === "unknown"), "unproven relationships stay unknown");
assert.equal(unknownCombo.budgetStatus, "unknown", "missing exact configurations or current component prices cannot pass a budget");

const conditionClash = runDeviceCombination([
  { deviceId: phone.id, condition: "used" }, { deviceId: watch.id, condition: "used" },
], { now, budgetCents: 10_000_000 });
assert.equal(conditionClash.status, "incomplete", "a new offer cannot be substituted for a requested used condition");
assert.equal(conditionClash.budgetStatus, "unknown");

const pricedVariants = fullCatalog.variants.map(variant => ({ variant, offer: fullCatalog.offers.find(offer => offer.variantId === variant.id && offer.priceKind === "current" && offer.condition === "new" && !offer.stale && offer.itemPrice.currency === "CNY") }))
  .filter(item => item.offer);
const pricedPair = pricedVariants.find((item, index) => pricedVariants.slice(index + 1).some(next => next.variant.deviceId !== item.variant.deviceId));
const secondPriced = pricedPair && pricedVariants.find(item => item.variant.deviceId !== pricedPair.variant.deviceId);
if (pricedPair && secondPriced) {
  const hardBudget = runDeviceCombination([
    { deviceId: pricedPair.variant.legacyIds[0], variantId: pricedPair.variant.id },
    { deviceId: secondPriced.variant.legacyIds[0], variantId: secondPriced.variant.id },
  ], { now, budgetCents: 0 });
  assert.equal(hardBudget.itemPricesStatus, "complete", "all known current component prices form an item subtotal");
  assert.equal(hardBudget.status, "incomplete", "unknown fees and compatibility prevent a complete combination decision");
  assert.equal(hardBudget.budgetStatus, "fail", "a known subtotal above the hard budget fails");
  const withinBudget = runDeviceCombination([
    { deviceId: pricedPair.variant.legacyIds[0], variantId: pricedPair.variant.id },
    { deviceId: secondPriced.variant.legacyIds[0], variantId: secondPriced.variant.id },
  ], { now, budgetCents: 99_999_999 });
  assert.equal(withinBudget.budgetStatus, "unknown", "a subtotal below budget cannot pass while landed fees are unknown");
  assert.equal(withinBudget.landedTotalCents, null);
}

const launchOnly = fullCatalog.devices.find(device => {
  const offers = fullCatalog.offers.filter(offer => offer.rawDeviceId === device.raw.id);
  return offers.some(offer => offer.priceKind === "launch") && !offers.some(offer => offer.priceKind === "current");
});
if (launchOnly) {
  const other = fullCatalog.devices.find(device => device.id !== launchOnly.id && device.category !== launchOnly.category);
  if (other) {
    const launchCombo = runDeviceCombination([{ deviceId: launchOnly.raw.id }, { deviceId: other.raw.id }], { now, budgetCents: 99_999_999 });
    assert.equal(launchCombo.references.find(row => row.deviceId === launchOnly.id)?.itemPriceCents ?? null, null, "launch MSRP is never used as an actual component price");
    assert.equal(launchCombo.itemSubtotalCents, null);
  }
}

const baseline = runDecision({ category: "phone", market: "CN", budget: { max: 0, currency: "CNY" }, maxResults: 3 }, { now, decisionId: "advanced-regression" });
const moreBudget = await runDecisionWhatIf(baseline, { budget: 1_000_000 }, {});
assert.equal(moreBudget.snapshotId, baseline.snapshotId, "counterfactuals use the same catalog snapshot");
assert.equal(moreBudget.evaluatedAt, baseline.evaluatedAt, "counterfactuals use the original evaluation time");
const budgetFlips = moreBudget.changedConstraints.filter(item => item.key === "budget");
assert.ok(budgetFlips.every(item => !(item.from === "pass" && item.to === "fail")), "increasing a budget cannot turn a previous pass into a failure");
assert.ok(baseline.candidates.some(candidate => candidate.constraintResults.some(item => item.key === "budget")), "the monotonicity check covers budget constraints");
assert.ok(baseline.candidates.flatMap(candidate => candidate.constraintResults.filter(item => item.key === "budget")).every(item => item.status !== "pass"), "no missing current quote is presented as an affordability pass");
const rangedBaseline = runDecision({ category: "phone", budget: { min: 500, max: 1_000, currency: "CNY" } }, { now, decisionId: "advanced-budget-range" });
const rangedWhatIf = await runDecisionWhatIf(rangedBaseline, { budget: { max: 2_000 } });
assert.deepEqual(rangedWhatIf.decision.input.budget, { min: 500, max: 2_000, currency: "CNY" }, "partial budget patches preserve the saved minimum and currency");

if (baseline.recommendations[0]) {
  const excludedId = baseline.recommendations[0].deviceId;
  const excluded = await runDecisionWhatIf(baseline, { excludedDeviceIds: [excludedId] });
  assert.ok(excluded.decision.excluded.some(item => item.deviceId === excludedId), "an explicit exclusion remains a hard constraint");
  assert.ok(excluded.changedConstraints.some(item => item.key === "excluded" && item.to === "fail"), "the counterfactual reports the changed exclusion constraint");
}

const upgrade = await runCurrentDeviceUpgrade({ category: "phone", market: "CN", currentDeviceIds: [phone.id], maxResults: 1 }, { now });
assert.equal(upgrade.upgrade.repairEvidence, "unresolved", "repairability is not inferred without device-specific evidence");
assert.ok(upgrade.upgrade.comparableFacts.every(fact => fact.claimIds.every(id => fullCatalog.claims.some(claim => claim.id === id))), "upgrade comparisons retain server claim references");
assert.ok(!("improvementPercent" in upgrade.upgrade), "upgrade summaries never invent an improvement percentage");
assert.equal(upgrade.upgrade.action, "needs_evidence", "an upgrade request without explicit hard requirements does not invent a keep/upgrade verdict");
const groundedKeep = await runCurrentDeviceUpgrade({ category: "phone", market: "CN", currentDeviceIds: ["huawei-mate-50-2022"], maxWeightGrams: 210 }, { now });
assert.equal(groundedKeep.upgrade.action, "keep", "a current device meeting a supported hard requirement can receive a qualified keep result");
const groundedUpgrade = await runCurrentDeviceUpgrade({ category: "phone", market: "CN", currentDeviceIds: ["huawei-mate-50-2022"], maxWeightGrams: 180, requiredBrands: ["Xiaomi"], performancePreference: "portable", maxResults: 3 }, { now });
assert.equal(groundedUpgrade.upgrade.action, "consider_upgrade", "a supported hard failure plus an eligible evidence-backed candidate can support considering an upgrade");
assert.ok(groundedUpgrade.upgrade.groundedBenefits.length === 0 || groundedUpgrade.upgrade.groundedBenefits.every(item => item.claimIds.every(id => groundedUpgrade.evidence.claims.some(claim => claim.id === id))), "grounded metric claims are included in the upgrade evidence");

const unknownCurrentCapacity = await runCurrentDeviceUpgrade({ category: "phone", currentDeviceIds: ["xiaomi-15-2024"], minStorageGb: 1024 }, {
  now, deviceIds: ["xiaomi-15-2024", "xiaomi-15-pro-2024"],
});
assert.equal(unknownCurrentCapacity.upgrade.action, "needs_evidence", "a low-capacity edition cannot prove that the user's unspecified current configuration needs replacing");
assert.equal(unknownCurrentCapacity.upgrade.currentAssessments[0].status, "unknown");
assert.ok(unknownCurrentCapacity.upgrade.currentAssessments[0].variantCount > 1);
const everyCurrentCapacityMeets = await runCurrentDeviceUpgrade({ category: "phone", currentDeviceIds: ["xiaomi-15-2024"], minStorageGb: 128 }, {
  now, deviceIds: ["xiaomi-15-2024", "xiaomi-15-pro-2024"],
});
assert.equal(everyCurrentCapacityMeets.upgrade.action, "keep", "a requirement supported by every possible current configuration can support keeping the device");

await assert.rejects(runDecisionWhatIf(baseline, { price: 1, offers: [{ amount: 1 }] }), DecisionAdvancedInputError, "client-supplied price and offer facts are rejected");
await assert.rejects(runDecisionWhatIf(baseline, { snapshotId: "forged" }), DecisionAdvancedInputError, "clients cannot replace snapshot identity");

const jsonRequest = (url, value) => new Request(`http://localhost${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
const forgedCombination = await combinationsPost(jsonRequest("/api/combinations", { references: [{ deviceId: phone.id, offerId: "forged" }, { deviceId: watch.id }] }));
assert.equal(forgedCombination.status, 400, "the combination API rejects client-supplied offer fields");
const combinationResponse = await combinationsPost(jsonRequest("/api/combinations", { references: [{ deviceId: phone.id }, { deviceId: watch.id }], budgetCents: 2_000_000 }));
assert.equal(combinationResponse.status, 200);
assert.match(combinationResponse.headers.get("cache-control") ?? "", /no-store/);
const unknownCurrent = await upgradesPost(jsonRequest("/api/upgrades", { input: { category: "phone", currentDeviceIds: ["forged-device-id"] } }));
assert.equal(unknownCurrent.status, 400, "the upgrade API rejects unregistered current device IDs");
const upgradeResponse = await upgradesPost(jsonRequest("/api/upgrades", { input: { category: "phone", currentDeviceIds: [phone.id], maxResults: 1 } }));
assert.equal(upgradeResponse.status, 200);
assert.match(upgradeResponse.headers.get("cache-control") ?? "", /no-store/);

console.log(JSON.stringify({ passed: true, snapshotId: baseline.snapshotId, unknownComboStatus: unknownCombo.compatibility, conditionComboStatus: conditionClash.status, launchOnlyTested: Boolean(launchOnly) }));
