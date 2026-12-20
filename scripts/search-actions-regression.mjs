import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { loadTsModule as load } from "./lib/load-ts-module.mjs";

globalThis.fetch = () => { throw new Error("搜索离线回归禁止联网"); };
const { GET } = load("@/app/api/search-index/route");
const { buildSearch } = load("@/lib/search-actions");
const { catalogDevicesFlat } = load("@/lib/devices-db");
const { advisorSearchDraft, removeSearchMemory, removeSearchStorage } = load("@/lib/advisor-handoff");
const response = GET();
assert.match(response.headers.get("cache-control"), /public/);
const raw = await response.text();
const bytes = gzipSync(raw).byteLength;
assert.ok(bytes < 80 * 1024);
assert.doesNotMatch(raw, /sourceUrl|sourceSnapshotHash|\brawText\b|https?:\/\//);
const index = JSON.parse(raw);
assert.equal(index.items.length, catalogDevicesFlat.length);
const now = Date.parse("2026-12-20T11:00:00Z");
const date = new Date(now).toISOString();
index.items.find(item => item.id === "iphone-17").prices = [
  { value: 6799, storage: "256GB", memory: null, date }, { value: 8799, storage: "512GB", memory: null, date },
];
index.items.find(item => item.id === "oppo-find-x9-2025").prices = [{ value: 5499, storage: "256GB", memory: "12GB", date }];
const search = buildSearch(index);
const first = query => search(query, "phone", now).actions[0];
assert.equal(first("苹果14 Pro").href, "/devices/iphone-14-pro");
assert.ok(search("苹果14 Pro").actions.at(-1).catalog);
assert.equal(first("iPhone 14 Pro 多重").detail, "重量 · 206 g");
assert.equal(first("iPhone 14 Pro 多重").href, "/devices/iphone-14-pro#spec-weight");
assert.equal(first("iPhone 14 Pro 首发价").href, "/devices/iphone-14-pro#launch");
assert.equal(first("iPhone 14 Pro 什么时候发布").href, "/devices/iphone-14-pro#release");
assert.ok(search("iPhone SE 多重").choose);
assert.equal(search("iPhone SE 多重").actions.length, 3);
assert.ok(search("14pro和17pro").choose);
assert.equal(first("iPhone 14 Pro Ultra").type,"catalog");
assert.match(first("iPhone 14 Pro 和 17 Pro").href, /device1=iphone-14-pro&device2=iphone-17-pro&diff=1/);
assert.ok(search("iPhone 17 vs Apple Watch Series 9").choose);
assert.match(first("iPhone Pro 历代重量趋势").href,/series=apple.phone.iphone.pro&metric=weight/);
assert.match(first("苹果手机历代价格").href,/metric=price/);
assert.equal(first("尚无此系列的趋势").href,"/trends");
assert.equal(first("iPhone 17 512GB 价格").href,"/devices/iphone-17#price-512gb");
assert.equal(first("iPhone 17 512G").detail,"512GB 标价 ¥8,799");
assert.equal(first("OPPO Find X9 12+256 多少钱").detail,"12GB+256GB 标价 ¥5,499");
for (const q of ["iPhone 17 1TB 价格", "OPPO Find X9 16+256 多少钱"]) {
  assert.ok(first(q).href.endsWith("#prices"));
  assert.doesNotMatch(first(q).detail, /¥/);
}
const expired = search("iPhone 17 512GB 价格", "phone", now + 7 * 86400_000 + 1);
assert.equal(expired.actions[0].href, "/devices/iphone-17#prices");
assert.doesNotMatch(expired.actions[0].detail, /¥/);

const buy = first("5500 元以内，256GB 拍照手机").task;
assert.equal(buy.intent,"buy");
assert.deepEqual(advisorSearchDraft(buy.search), { budgetMin:0, budgetMax:5500, filters:{minStorageGb:256} });
const notebook = first("32GB内存，1TB存储，预算三千到五千的笔记本").task;
assert.equal(notebook.category, "laptop");
assert.deepEqual(advisorSearchDraft(notebook.search), { budgetMin:3000, budgetMax:5000, filters:{minStorageGb:1024,minMemoryGb:32} });
assert.equal(removeSearchMemory("选购 12+256 手机", 12), "选购 256GB 存储 手机");
assert.equal(removeSearchStorage("选购 12+256 手机", 256), "选购 12GB 内存 手机");
const upgrade = first("我的手机是 iPhone 14 Pro，想换续航好的").task;
assert.equal(upgrade.intent,"upgrade");
assert.equal(upgrade.currentId,"iphone-14-pro");
const offline = buildSearch({ items:[], groups:[] });
assert.equal(offline("苹果14Pro").actions[0].type,"catalog");
assert.equal(offline("预算 3k - 5k 办公笔记本").actions[0].task.search.budgetMax,5000);
console.log("搜索联动通过", index.items.length, "款设备", index.groups.length, "个系列，gzip", bytes, "字节");
