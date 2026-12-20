import assert from "node:assert/strict";
import { loadTsModule as load } from "./lib/load-ts-module.mjs";

const { comparisonView } = load("@/lib/studio-comparison-data");
const { compareHref, seriesHref } = load("@/lib/studio-compare");
const { findChoices } = load("@/lib/compare-choices");
const { catalogDevicesFlat } = load("@/lib/devices-db");
const { deviceCategories } = load("@/lib/device-categories");
const { MAX_COMPARISON_DEVICES } = load("@/lib/comparison-selection");
const { GET } = load("@/app/api/compare-choices/route");
const asOf = "2026-12-19T16:00:00.000Z";
const view = query => comparisonView(query, asOf);
const fromLink = path => view(Object.fromEntries(new URL(path, "https://example.test").searchParams));
const ids = result => result.devices.map(item => item.id);
const rows = result => result.sections.flatMap(group => group.rows);
const row = (result, key) => rows(result).find(item => item.key === key);
const request = params => GET(new Request("https://example.test/api/compare-choices?" + new URLSearchParams(params)));

const pair = view({});
assert.deepEqual(ids(pair), ["iphone-air", "iphone-17-pro"]);
assert.equal(pair.sections.length, 7);
assert.equal(rows(pair).filter(item => new Set(item.values).size > 1).length, 20);
assert.deepEqual(row(pair, "weight").values, ["165 g", "204 g"]);
assert.deepEqual(row(pair, "video").values, ["27 小时", "31 小时"]);
assert.ok(row(pair, "video").evidence.every(source => source?.url.startsWith("https://")));
assert.ok(rows(pair).every(item => item.values.every(value => value && !/undefined|NaN/.test(value))));
assert.equal(view({start:"1"}).devices.length, 0);
assert.deepEqual(ids(fromLink(compareHref([], "phone"))), []);

const pro = {id:"iphone-17-pro", color:"星宇橙色", storage:"512GB"};
const rightOnly = fromLink(compareHref([pro], "phone", false, 1, true));
assert.ok(rightOnly.secondOnly);
assert.equal(rightOnly.devices[0].color, pro.color);
assert.equal(rightOnly.devices[0].storage, pro.storage);
assert.ok(!rightOnly.suggestions.some(item => item.id === pro.id));
const configured = fromLink(compareHref([pair.devices[0], pro], "phone", true));
assert.ok(configured.diff && !configured.secondOnly);
assert.equal(configured.devices[1].starting, true);
assert.deepEqual(row(configured, "configuration").values, ["256 GB", "512 GB"]);
assert.ok(configured.devices[1].quotes.some(quote => quote.kind === "used" && quote.matches && quote.stale));
assert.ok(!pair.devices[1].quotes.some(quote => quote.kind === "used" && quote.matches));
assert.ok(row(configured, "quotes").values.every(value => value === "暂无有效报价"));
assert.equal(view({device1:pro.id, storage1:"128PB", color1:"invalid"}).devices[0].storage, "256GB");

const rejected = view({device1:"iphone-air", device2:"iphone-air", device3:"ipad-a16-2025", device4:"invalid"});
assert.deepEqual(ids(rejected), ["iphone-air"]);
assert.ok(rejected.notice);
const ten = findChoices("phone", "", "", 0, MAX_COMPARISON_DEVICES + 1).choices;
const multiple = fromLink(compareHref(ten, "phone", true, MAX_COMPARISON_DEVICES - 1));
assert.deepEqual(ids(multiple), ten.slice(0, MAX_COMPARISON_DEVICES).map(item => item.id));
assert.equal(multiple.right, MAX_COMPARISON_DEVICES - 1);
assert.ok(rows(multiple).every(item => item.values.length === MAX_COMPARISON_DEVICES));

const recent = view({series:"iPhone::Pro", window:"recent5"});
assert.equal(recent.series.key, "apple.phone.iphone.pro");
assert.equal(recent.devices.length, 5);
const all = fromLink(seriesHref(recent.series, "all", true, 3));
assert.ok(all.diff && all.right === 3);
assert.deepEqual(ids(all).slice(0, 5), ids(recent));
assert.deepEqual(ids(fromLink(seriesHref(recent.series, "recent3"))), ids(recent).slice(0, 3));

let devices = 0;
for (const category of deviceCategories) {
  const sample = view({category});
  assert.equal(sample.devices.length, 2);
  assert.ok(sample.devices.every(item => item.category === category));
  assert.ok(rows(sample).every(item => item.values.length === 2));
  const first = await request({category}).json();
  const second = await request({category, offset:first.choices.length}).json();
  assert.ok(!first.choices.some(item => second.choices.some(other => other.id === item.id)));
  assert.equal(first.total, catalogDevicesFlat.filter(item => item.category === category).length);
  devices += first.total;
}
assert.equal(devices, catalogDevicesFlat.length);
const search = await request({category:"phone", q:"iPhone 17", brand:"Apple"}).json();
assert.equal(search.choices[0].id, "iphone-17");
assert.ok(search.choices.every(item => item.brand === "Apple"));
for (const invalid of [{category:"other"}, {category:"phone", offset:-1}, {category:"phone", q:"x".repeat(101)}]) {
  assert.equal(request(invalid).status, 400);
}
console.log(`产品对比检查通过，覆盖 ${devices} 款机型的分类统计、选位、配置、报价、分享、历代与检索。`);
