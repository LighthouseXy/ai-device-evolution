import assert from "node:assert/strict";
import { loadTsModule } from "./lib/load-ts-module.mjs";

process.env.NODE_ENV = "production";
const { getDeviceDisplayGallery } = loadTsModule("@/lib/device-display-images");
const { getDeviceImage } = loadTsModule("@/lib/device-images");
const { cachedDeviceImageUrl } = loadTsModule("@/lib/device-image-byte-cache");
const { catalogDevicesFlat } = loadTsModule("@/lib/devices-db");
const missing = [];
let colors = 0;
for (const { id } of catalogDevicesFlat) {
  const image = getDeviceImage(id);
  const gallery = getDeviceDisplayGallery(id);
  if (!image) missing.push(id);
  if (image) assert.equal(cachedDeviceImageUrl(image), image.url);
  for (const color of gallery?.colors ?? []) {
    if (color.image?.adoptedAssetId?.startsWith("color-")) colors++;
  }
  JSON.stringify([image, gallery], (key, value) => {
    if (key === "url") assert.equal(new URL(value).protocol, "https:", id);
    if (typeof value === "string") assert.ok(!value.startsWith("/images/researched/"), id + " " + key);
    return value;
  });
}
assert.deepEqual(missing, []);
const watchId = "samsung-galaxy-watch5-40-2022";
const watch = getDeviceImage(watchId);
assert.equal(watch.sku, "SM-R900NZAACHC");
assert.equal(watch.region, "cn");
assert.equal(watch.name, "哥特太空");
assert.equal(new URL(watch.url).hostname, "images.samsung.com.cn");
assert.match(watch.sourceUrl, /watch5-40mm-graphite-bluetooth-sm-r900nzaachc/);
const watchColors = getDeviceDisplayGallery(watchId).colors;
assert.equal(watchColors.find(color => color.name === watch.name)?.image?.url, watch.url);
for (const [name, sku] of [["哥特太空", "SM-R900NZAACHC"], ["繁樱花园", "SM-R900NZDACHC"], ["幽紫秘境", "SM-R900NZSACHC"]]) {
  const color = watchColors.find(color => color.name === name)?.image;
  assert.equal(color.sku, sku);
  assert.ok(color.url.includes(sku.toLowerCase()));
  assert.ok(color.sourceUrl.includes(sku.toLowerCase()));
}
assert.equal(colors, 476);
console.log({ models: catalogDevicesFlat.length, colors, missing });
