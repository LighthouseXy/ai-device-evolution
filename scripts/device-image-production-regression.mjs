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
assert.deepEqual(missing, ["samsung-galaxy-watch5-40-2022"]);
assert.equal(colors, 476);
console.log({ models: catalogDevicesFlat.length, colors, missing });
