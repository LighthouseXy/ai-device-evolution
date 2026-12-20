import assert from "node:assert/strict";
import fs from "node:fs";
import { loadTsModule as load } from "./lib/load-ts-module.mjs";
import { validateHistory, validateObservation, planRefresh, refreshPages } from "./lib/store-price-plan.mjs";
import { storeProvider, readAppleSelection, readOppoSelection, readVivoSelection, verifyApplePage } from "./lib/store-price-sources.mjs";

globalThis.fetch = () => { throw new Error("离线回归禁止联网"); };
const read = name => JSON.parse(fs.readFileSync(name, "utf8"));
const history = read("src/data/store-price-history.json");
const targets = read("scripts/fixtures/store-price-targets.json");
validateHistory(targets, history, Date.now());
const now = Date.parse("2026-12-20T11:00:00Z");
const batch = history.filter(row => Date.parse(row.observedAt) <= now);
assert.equal(batch.length, 27);
const all = targets.filter(target => batch.some(row => row.sourceUrl === target.sourceUrl));
const hour = 3600_000, day = 24 * hour;
const { isPriceStale } = load("@/lib/price-freshness");
const { getCatalogDevice } = load("@/lib/devices-db");
const { cardListing, priceOverview, currentListing } = load("@/lib/price-overview");
const { buildDecisionCatalog } = load("@/lib/decision-domain");
const { comparisonView } = load("@/lib/studio-comparison-data");
const { runDecision } = load("@/lib/decision-core");
const { buildDeviceAdvisorContext } = load("@/lib/device-advisor-rules");
const [apple] = all;
const when = Date.parse(batch[0].observedAt);
const plan = (at, options = {}) => planRefresh(all, batch, at, options);
assert.equal(plan(now).pending.length, 0);
const firstCheck = Math.min(...batch.map(row => Date.parse(row.observedAt))) + 6 * day;
assert.equal(plan(now).nextCheckAt, new Date(firstCheck).toISOString());
assert.equal(plan(firstCheck - 1).pages.size, 0);
assert.ok(plan(firstCheck).pending.length > 0);
assert.deepEqual(await refreshPages(plan(now), {}), { requests: 0, added: [], errors: [] });
assert.equal(planRefresh(all, [], now).pages.size, 4);
assert.equal(plan(now + 6 * day).pages.size, 4);
assert.equal(plan(now + 7 * day, { limit: 30 }).pages.size, 17);
assert.equal(plan(now + 7 * day, { limit: 30 }).pending.filter(p => p.provider === "vivo").length, 1);
assert.throws(() => plan(now, { limit: 31 }));
assert.throws(() => plan(now, { limit: 0 }));
assert.throws(() => plan(now, { deviceId: "missing" }));
assert.throws(() => planRefresh([apple, apple], [], now));
assert.throws(() => storeProvider({ ...apple, sourceUrl: apple.sourceUrl.replace(".cn/", ".cn.example.org/") }));
for (const [kind, days] of [["current",7],["used",3]]) {
  assert.ok(isPriceStale(undefined, kind, now));
  assert.ok(isPriceStale(batch[0].observedAt, kind, when - 1));
  assert.equal(isPriceStale(batch[0].observedAt, kind, when + days * day), false);
  assert.equal(isPriceStale(batch[0].observedAt, kind, when + days * day + 1), true);
}
for (const [patch, previous] of [[{ color: "错误" }], [{ condition: "全新，限时秒杀" }], [{ sourceSnapshotHash: "" }],
  [{ value: -1 }], [{ value: 10999 }, { ...batch[0], observedAt: "2026-12-13T00:00:00Z" }],
  [{ observedAt: "2099-01-01T00:00:00Z" }], [{}, batch[0]]]) {
  assert.throws(() => validateObservation({ ...batch[0], ...patch }, apple, now, previous));
}

// 合成的离线商品页包含相同家族的多个配置，并区分商城标价、折抵价及错配商品。
const selector = row => '<a href="' + row.sourceUrl + '" data-slot-name="productSelection"><span class="dimensionColor">' +
  row.color + '</span><span class="dimensionCapacity">' + row.storage.slice(0,-2) + '<small>' + row.storage.slice(-2) +
  '</small></span><span class="current_price">RMB ' + row.value.toLocaleString("en-US") + '</span></a>';
const html = batch.filter(row => storeProvider(row) === "Apple").map(selector).join("");
verifyApplePage('<link rel="canonical" href="' + apple.sourceUrl + '"><meta property="og:title" content="购买 iPhone 17 256GB 白色">', apple);
assert.throws(() => verifyApplePage(html, apple));
assert.equal(readAppleSelection(html, apple), 6799);
assert.throws(() => readAppleSelection(html + html, apple));
assert.throws(() => readAppleSelection(html.replace("白色", "售罄"), apple));
assert.throws(() => readAppleSelection(html, { ...apple, storage: "128GB" }));
const oppo = all.find(t => t.sourceUrl.endsWith("36847.html"));
const response = 'window.__NUXT__=(function(a,b,c,d,e,f,g,h,i,j){return {goodsSpuName:a,goodsSkuId:b,name:c,variants:[{key1:d,key2:e,key3:f,key4:null,skuId:b,stock:g}],priceTag:{skuId:b,price:"5499",marketPrice:null,buyPrice:"4999",prefix:null,currencyTag:h,goodsDetailPricePrefix:i}}}("OPPO Find X9",36847,"OPPO Find X9 绒光钛 12GB+256GB 官方标配","绒光钛","12GB+256GB","官方标配",true,"￥","商城价",null));</script>';
assert.equal(readOppoSelection(response, oppo), 5499);
for (const mutation of [response.replace("true","false"),response.replace("商城价","秒杀价"),
  response.replace("skuId:b,price", "skuId:123,price"), response.replace("36847", "36848"), response.replace("￥","$")]) {
  assert.throws(() => readOppoSelection(mutation, oppo));
}
const vivo = all.find(t => storeProvider(t) === "vivo");
const body = "\nvivo X500 12GB+512GB 晴天\n￥5999.00\n版本\n已选： 12GB+512GB 晴天 1件\n加入购物车立即购买";
assert.equal(readVivoSelection(body, vivo), 5999);
for (const text of ["已下架", "秒杀中", "暂时缺货"]) assert.throws(() => readVivoSelection(body + text, vivo));

const due = now + 6 * day;
const failures = {};
let calls = 0;
const failed = await refreshPages(plan(due), failures, () => { calls++; throw new Error("offline"); }, () => due);
assert.equal(calls, 4);
assert.equal(failed.errors.length, 4);
assert.equal(failed.added.length, 0);
assert.equal(Object.keys(failures).length, 4);
const retry = plan(due + 5 * hour, { failures, limit: 30 });
for (const [key, {retryAfter}] of Object.entries(failures)) {
  assert.equal(retryAfter, due + 6 * hour);
  assert.ok(!retry.pages.has(key));
  assert.ok(plan(retryAfter, { failures, limit: 30 }).pages.has(key));
}
const apples = all.filter(t => storeProvider(t) === "Apple");
calls = 0;
const clock = () => due;
const success = await refreshPages(planRefresh(apples, batch, due), {}, async () => {
  calls++;
  return { html, observedAt: new Date(due).toISOString() };
}, clock);
assert.deepEqual(success.errors, []);
assert.equal(calls, 3);
assert.equal(success.added.length, 12);
assert.equal(planRefresh(apples, [...batch, ...success.added], due).pages.size, 0);
const damaged = await refreshPages(planRefresh(apples.slice(0,2), batch, due), {}, async () => ({
  html: selector(batch[0]), observedAt: new Date(due).toISOString(),
}), clock);
assert.equal(damaged.added.length, 0);
assert.equal(damaged.errors.length, 1);

const ids = [...new Set(all.map(target => target.deviceId))];
assert.equal(ids.length, 12);
const active = buildDecisionCatalog(ids, new Date(now).toISOString());
const offers = active.offers.filter(offer => offer.priceKind === "current");
assert.equal(offers.length, 27);
assert.equal(offers.filter(o => active.variants.find(v => v.id === o.variantId)?.identityStatus === "exact").length, 15);
assert.ok(offers.every(offer => offer.landedTotal === null && offer.completeness === "incomplete"));
for (const row of batch) {
  assert.ok(offers.some(o => o.rawDeviceId === row.deviceId && o.observedAt === row.observedAt &&
    o.configurationText.includes(row.color) && o.itemPrice.amount === row.value && o.configuration.storage === row.storage));
}
for (const id of ids) {
  const device = getCatalogDevice(id);
  const list = priceOverview(device, now).listings;
  assert.equal(list.length, batch.filter(row => row.deviceId === id).length);
  assert.equal(cardListing(device, now).amount, list[0].value);
  assert.equal(currentListing(list, now + 7 * day), undefined);
}
for (const [id, storage, amount] of [["iphone-17", 256, 6799], ["iphone-17", 512, 8799],
  ["oppo-find-x10-e-2026", 256, 4999], ["oppo-find-x10-e-2026", 512, 5499]]) {
  const result = runDecision({ category: "phone", minStorageGb: storage, budget: { max: 10000 }, intent: "想要轻便" },
    { deviceIds:[id], now:new Date(now).toISOString() });
  const chosen = result.offers.find(o => o.id === result.recommendations[0].offerId);
  assert.equal(chosen.itemPrice.amount, amount);
  assert.equal(chosen.configuration.storage, storage + "GB");
  assert.equal(result.budget.status, "unknown");
}
const legacy = buildDeviceAdvisorContext({ category: "phone", budget: { min: 5999, max: 5999 } }, now);
const picked = legacy.candidateShortlist.find(item => item.deviceId === "oppo-find-x9-pro-2025");
assert.equal(picked.facts.storage, "256GB");
assert.match(picked.facts.priceCondition, /未登录、未下单/);
const compare = (at, color2) => comparisonView({ mode: "cross", category: "phone", device1: "oppo-find-x9-2025",
  device2: "iphone-17", storage2: "256GB", color2 }, new Date(at).toISOString())
  .sections.flatMap(s => s.rows).find(row => row.key === "quotes").values;
assert.deepEqual(compare(now), ["256GB ¥5,499 / 512GB ¥5,999", "其他配置有报价"]);
assert.equal(compare(now,"白色")[1], "¥6,799");
assert.deepEqual(compare(Date.parse("2026-12-20T08:00:00Z"), "白色"), ["暂无有效报价","暂无有效报价"]);
console.log("报价维护和展示通过，27 条近期记录，重复刷新 0 次请求，12 条苹果记录共用 3 页，单轮上限与失败冷却生效");
