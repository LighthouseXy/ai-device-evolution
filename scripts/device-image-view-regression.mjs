import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { loadTsModule } from "./lib/load-ts-module.mjs";
import { getSourceSnapshot } from "./lib/source-snapshot.mjs";
import { readReviewedProductImage, safeImageUrl } from "./lib/device-images.mjs";
import "./samsung-image-review-regression.mjs";

const { reviewedDeviceViews, selectedDevicePhoto } = loadTsModule("@/lib/device-image-view");
const { getDeviceImageGallery, getDeviceImage } = loadTsModule("@/lib/device-images");
const device = JSON.parse(await fs.readFile("src/data/devices-db.json", "utf8")).devices.find(row => row.id === "samsung-galaxy-s23-2023");
const fixture = JSON.parse(await fs.readFile("scripts/fixtures/reviewed-separate-views.json", "utf8"));
const color = getDeviceImageGallery(device.id).colors.find(color => color.name === "鲜柠绿");
for (const [side, candidate] of Object.entries(fixture[device.id][color.name])) {
  const page = await getSourceSnapshot(candidate.sourceUrl, { offline: true });
  assert.equal(page.sha256, candidate.sourceSnapshotHash);
  assert.equal(safeImageUrl(candidate.url), candidate.url);
  assert.equal(readReviewedProductImage(page.html, device, candidate).url, candidate.url);
  assert.equal(color.views[side].url, candidate.url);
  assert.equal(color.views[side].region, "cn");
  for (const key of ["color", "region", "sku", "viewScope", "separateView", "url", "sourceUrl"]) {
    assert.throws(() => readReviewedProductImage(page.html, device, { ...candidate, [key]: "wrong" }));
  }
  assert.throws(() => readReviewedProductImage(page.html.replaceAll(candidate.anchor, ""), device, candidate));
}
assert.equal(selectedDevicePhoto(color), color.views.front);
assert.equal(selectedDevicePhoto(color, "back"), color.views.back);
assert.equal(selectedDevicePhoto(color, "reference"), color.image);
assert.equal(selectedDevicePhoto({ name: "缺图色" }), undefined, "缺色不借默认图片");
assert.equal(selectedDevicePhoto({ name: "旧单图", image: color.image }), color.image);
const onlyFront = { ...color, image: undefined, views: { front: color.views.front } };
assert.equal(selectedDevicePhoto(onlyFront), color.views.front);
assert.equal(selectedDevicePhoto(onlyFront, "back"), undefined, "缺背面不静默回退正面");
assert.deepEqual(reviewedDeviceViews({ ...color, views: { front: { ...color.views.front, region: "global" } } }), {});
assert.deepEqual(reviewedDeviceViews({ ...color, views: { front: { ...color.views.front, region: undefined } } }), {});
assert.deepEqual(reviewedDeviceViews({ ...color, views: { ...color.views, back: { ...color.views.back, sku: "other" } } }), {});
for (const key of ["sku", "name", "modelName"]) {
  assert.deepEqual(reviewedDeviceViews({ ...color, views: Object.fromEntries(Object.entries(color.views).map(([side, image]) => [side, { ...image, [key]: "" }])) }), {});
}
for (const [key, value] of [["name", "另一配色"], ["material", "另一材质"], ["modelName", "另一型号"]]) {
  assert.deepEqual(reviewedDeviceViews({ ...color, views: { ...color.views, back: { ...color.views.back, [key]: value } } }), {});
}
const stored = loadTsModule("@/data/device-image-galleries.json");
const testId = "regression-only-image-binding";
try {
  stored[testId] = { colors: [{ ...color, image: undefined, views: { ...color.views, back: { ...color.views.back, sku: "other" } } }] };
  assert.equal(getDeviceImage(testId), undefined, "默认图不能绕过独立视角配对检查");
  stored[testId].colors = [onlyFront];
  assert.equal(getDeviceImage(testId), color.views.front, "准确SKU的独立正面仍可作参考图");
} finally { delete stored[testId]; }
assert.equal(selectedDevicePhoto({ name: "全球色", image: { ...color.image, region: "global" } }), undefined);
console.log("image views passed: source/SKU/region replay, front/back switch, legacy image, missing view and foreign-region isolation");
