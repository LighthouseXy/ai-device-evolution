import assert from "node:assert/strict";
import { loadTsModule } from "./lib/load-ts-module.mjs";

const { catalogDevicesFlat, getCatalogFamilyOptions } = loadTsModule("@/lib/devices-db");
const { compareCatalogEntries, getCatalogListing } = loadTsModule("@/lib/catalog-list");
const { createSearchResolver } = loadTsModule("@/lib/search-intent");
const entries = catalogDevicesFlat.map(device => ({
  ...device, seriesLabel: device.series,
  searchNames: device.editions?.flatMap(edition => [edition.label, edition.device.model]) ?? [],
})).sort(compareCatalogEntries);
const resolve = createSearchResolver(entries);
for (const device of entries) {
  const result = resolve(device.model);
  assert.equal(result.kind, "catalog", device.model);
  assert.deepEqual(result.ids, [device.id], device.model);
}
const check = (query, expected) => {
  const result = resolve(query);
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(result[key], value, query + " " + key);
  assert.ok(result.suggestions.length <= 6);
};
const pro = "iphone-14-pro";
for (const query of ["iPhone14Pro", "苹果 14 Pro", "IP１４ＰＲＯ"]) check(query, { kind: "catalog", ids: [pro] });
check("苹果14PM", { ids: [pro + "-max"] });
check("iPhone 14 Pro Max 重量", { kind: "spec", ids: [pro + "-max"], metric: "weight" });
check("iPhone 14 Pro 多重", { kind: "spec", ids: [pro], metric: "weight" });
check("iPhone SE 2022", { ids: ["iphone-se-3-2022"] });
check("iPhone SE 多重", { ids: [], kind: "catalog" });
assert.equal(resolve("iPhone SE 多重").suggestions.length, 3);
for (const sep of [" 和 ", "VS", "对比", " / "]) {
  check("iPhone 14 Pro" + sep + "iPhone 17 Pro", { kind: "compare", ids: [pro, "iphone-17-pro"] });
}
check("三星S24+ vs 华为Mate60Pro+", { kind: "compare", ids: ["samsung-galaxy-s24-plus-2024", "huawei-mate-60-pro-plus-2023"] });
check("5500 元以内，256GB 拍照手机", { kind: "buy", budgetMax: 5500, storageGB: 256, category: "phone", metric: "camera" });
check("4000 到 6000 元的平板", { kind: "buy", budgetMin: 4000, budgetMax: 6000, category: "tablet" });
check("我用 iPhone 14 Pro 想换轻一点的", { kind: "upgrade", ids: [pro], metric: "weight" });
check("iPhone Pro 历代重量趋势", { kind: "trend", metric: "weight" });
for (const q of ["", "苹果", "华为", "A17 Pro", "骁龙", "手机", "iPhone 14 Pro Ultra", "iPhone SE 2025"]) {
  check(q, { kind: "catalog", ids: [] });
}
const same = entries.slice(0, 2).map(device => ({ ...device, model: "Test 10" }));
assert.deepEqual(createSearchResolver(same)("Test 10 多重").ids, []);
for (const q of ["苹果 14 Pro", "iPhone SE 2022", "小米14", "三星S24+", "华为 Mate60Pro"]) {
  const listing = getCatalogListing(entries, getCatalogFamilyOptions(), new URLSearchParams({ q }));
  assert.equal(listing.devices[0]?.id, resolve(q).ids[0], q);
}
for (const [q, id, storageGB] of [
  ["OPPO Find X9 Ultra 256GB 价格", "oppo-find-x9-ultra-2026", 256],
  ["iPhone 17 512G 多少钱？", "iphone-17", 512],
  ["iPhone 17 Pro，1TB 的价格", "iphone-17-pro", 1024],
]) check(q, { ids: [id], kind: "spec", metric: "price", storageGB, budgetMax: undefined });
check("iPhone 14 Pro 和 17 Pro", { kind: "compare", ids: [pro, "iphone-17-pro"] });
check("小米 17 和 17 Pro", { kind: "compare", ids: ["xiaomi-17-2025", "xiaomi-17-pro-2025"] });
check("14pro和17pro", { kind: "catalog", ids: [] });
for (const q of ["5000预算拍照", "5千以内拍照手机", "5k以内的拍照手机", "预算 5000 左右"]) {
  check(q, { kind: "buy", budgetMax: 5000 });
}
check("预算三千左右的手机", { kind: "buy", budgetMax: 3000 });
check("预算四千五，256G，拍照手机", { kind: "buy", budgetMax: 4500, storageGB: 256 });
check("iPhone 14 Pro 比 iPhone 17 Pro 轻吗", { kind: "compare", ids: [pro, "iphone-17-pro"] });
check("iPhone 14 Pro VS 17 Pro 差异", { kind: "compare", ids: [pro, "iphone-17-pro"] });
check("预算 6000 买电脑", { kind: "buy", category: "laptop" });
check("32GB 内存 1TB 存储，预算8000的笔记本", { kind: "buy", memoryGB: 32, storageGB: 1024, budgetMax: 8000 });
check("OPPO Find X9 12+256 多少钱", { kind: "spec", memoryGB: 12, storageGB: 256, metric: "price", ids: ["oppo-find-x9-2025"] });
check("iPhone 14 Pro 屏幕刷新率", { kind: "spec", metric: "refresh", ids: [pro] });
check("预算 3k-5k", { kind: "buy", budgetMin: 3000, budgetMax: 5000 });
check("5000元以上的笔记本", { kind: "buy", budgetMin: 5000, budgetMax: undefined, category: "laptop" });
check("5500 元以内、256 GB", { kind: "buy", budgetMax: 5500, storageGB: 256 });
for (const q of ["预算 256 GB", "1TB", "预算 5000mAh", "预算 2024年", "预算 13英寸", "2020-2025", "iPhone 17 512G"]) {
  check(q, { budgetMax: undefined, budgetMin: undefined });
}
for (const q of ["iPhone14 Pro 换 iPhone17 Pro 值得吗", "我现在用 iPhone 14 Pro，想换轻一点的"]) {
  check(q, { kind: "upgrade", ids: [pro] });
}
console.log("Search intent passed for", entries.length, "catalog models and mixed queries");
