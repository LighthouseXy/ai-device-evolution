import assert from "node:assert/strict";
import { loadTsModule } from "./lib/load-ts-module.mjs";

const { advisorSearchDraft, prepareAdvisorHandoff, handoffKey, removeSearchBudget, removeSearchStorage } = loadTsModule("@/lib/advisor-handoff");
const { normalizeDeviceAdvisorInput } = loadTsModule("@/lib/device-advisor-normalize");
const { resolveDecisionIntent } = loadTsModule("@/lib/decision-core");

const defaults = { budgetMin: 3000, budgetMax: 10000, filters: {} };
assert.deepEqual(advisorSearchDraft(), defaults);
assert.deepEqual(advisorSearchDraft({ storageGB: -1, budgetMax: Infinity }), defaults);
assert.deepEqual(advisorSearchDraft({ budgetMax: 1999 }), { ...defaults, budgetMin: 0, budgetMax: 1999 });
assert.deepEqual(advisorSearchDraft({ budgetMin: 3000, budgetMax: 6000 }), { ...defaults, budgetMax: 6000 });
assert.equal(advisorSearchDraft({ budgetMin: 12000 }).budgetMax, 12000);

const records = new Map();
globalThis.window = { sessionStorage: { setItem: (key, value) => records.set(key, value) } };
function transfer(task) {
  const url = new URL(prepareAdvisorHandoff({ category: "phone", onlySelected: false, items: [], ...task }), "https://local.test");
  assert.deepEqual([...url.searchParams.keys()], ["intent", "handoff"]);
  const saved = JSON.parse(records.get(handoffKey(url.searchParams.get("handoff"))));
  const { budgetMin, budgetMax, filters } = advisorSearchDraft(saved.search);
  return resolveDecisionIntent(normalizeDeviceAdvisorInput({
    ...filters, category: saved.category, intent: saved.query,
    budget: { min: budgetMin, max: budgetMax, currency: "CNY" },
    ...(saved.intent === "upgrade" ? { replacementIntent: "upgrade", currentDeviceIds: [saved.currentId] } : {}),
  }));
}
const query = "5500 元以内，256GB 拍照手机";
const buy = transfer({ intent: "buy", query, search: { budgetMax: 5500, storageGB: 256 } });
assert.equal(buy.intent, query);
assert.equal(buy.minStorageGb, 256);
assert.equal(buy.minMemoryGb, undefined);
assert.deepEqual(buy.budget, { min: 0, max: 5500, currency: "CNY" });
const upgrade = transfer({ intent: "upgrade", query: "在用 iPhone 13，想换续航好的手机", currentId: "iphone-13", search: {} });
assert.deepEqual(upgrade.currentDeviceIds, ["iphone-13"]);
assert.equal(upgrade.requiredBrands, undefined);
assert.equal(records.size, 2);
assert.equal(removeSearchStorage(query, 256), "5500 元以内，拍照手机");
assert.equal(removeSearchBudget(query, { budgetMax: 5500 }), "256GB 拍照手机");
assert.equal(removeSearchBudget("预算 3k-5k，1 TB 剪辑", { budgetMin: 3000, budgetMax: 5000 }), "1 TB 剪辑");
assert.equal(removeSearchBudget("预算三千五，256GB", { budgetMax: 3500 }), "256GB");
assert.equal(removeSearchBudget(query, { budgetMax: 6000 }), query);
for (const phrase of ["存储至少 256GB", "最低 256G 的硬盘"]) {
  const intent = removeSearchStorage(phrase + " 拍照手机", 256);
  assert.equal(intent, "拍照手机");
  assert.equal(resolveDecisionIntent({ intent }).minStorageGb, undefined);
}
const { advisorTextFilters } = loadTsModule("@/lib/advisor-handoff");
assert.equal(advisorTextFilters("预算5500元，256GB，拍照和游戏都要").budgetMax, 5500);
assert.equal(advisorTextFilters("在用 iPhone 14 Pro 128GB，想换 256GB").storageGB, 256);
assert.equal(advisorTextFilters("旧机 128GB，平时通勤").storageGB, undefined);
assert.equal(advisorTextFilters("重量180克以内，12+256").budgetMax, undefined);
assert.equal(advisorTextFilters("重量180克以内，12+256").memoryGB, 12);
assert.equal(advisorTextFilters("128GB 或者 256GB").storageGB, undefined);
assert.equal(advisorTextFilters("旧机折抵2000元").budgetMax, undefined);
console.log("顾问搜索预填、会话隔离和决策输入检查通过");
