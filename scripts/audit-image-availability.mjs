import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import sharp from "sharp";
import { safeImageUrl } from "./lib/device-images.mjs";
import { assertValidatedLocalImage } from "./lib/validated-local-image.mjs";

// 复用 Next.js 已安装的 sharp；图片只在内存中解码，不另存素材、不刷新参数来源。
const value = (flag, fallback) => { const at = process.argv.indexOf(flag); return at < 0 ? fallback : process.argv[at + 1]; };
const output = value("--output", "/tmp/device-image-availability-2026-10-06.json");
const limit = Number(value("--limit", "30"));
assert.ok(output.startsWith("/tmp/") && output.endsWith(".json"));
assert.ok(Number.isInteger(limit) && limit > 0 && limit <= 5000);
const read = async (file) => JSON.parse(await fs.readFile(file, "utf8"));
const images = await read("src/data/device-images.json");
const primaryImageIds = new Map(Object.entries(images).map(([id, image]) => [image, id]));
const galleries = await read("src/data/device-image-galleries.json");
const category = value("--category", "");
const requestedIds = value("--ids", "").split(",").filter(Boolean);
const devices = (await read("src/data/devices-db.json")).devices;
for (const id of requestedIds) assert.ok(devices.some(device => device.id === id), `未知图片核验型号：${id}`);
const ids = category || requestedIds.length ? new Set(devices.filter(device => (!category || category.split(",").includes(device.category))
  && (!requestedIds.length || requestedIds.includes(device.id))).map(device => device.id)) : null;
const urls = new Map();
for (const asset of await read("src/data/adopted-image-assets.json")) {
  if (ids && !ids.has(asset.modelId)) continue;
  for (const image of [asset.image, ...Object.values(asset.views ?? {})]) {
    assert.match(image.url, /^\/images\/researched\/[a-z0-9/-]+\.(?:jpg|png)$/);
    urls.set(image.url, { url: image.url, models: [image.modelName], localFile: `public${image.url}`, expectedSha256: image.viewEvidence.imageSha256 });
  }
}
for (const image of [...Object.entries(images).filter(([id]) => !ids || ids.has(id)).map(([, image]) => image),
  ...Object.entries(galleries).filter(([id]) => !ids || ids.has(id)).flatMap(([, gallery]) => gallery.colors.flatMap(color => [color.image, ...Object.values(color.views ?? {})]).filter(Boolean))]) {
  const entry = urls.get(image.url) ?? { url: image.url, models: [] };
  if (/^\/images\/researched\/(?:validated(?:110|148)|scope8)-20261021\//.test(image.url)) {
    const approved = assertValidatedLocalImage(primaryImageIds.get(image), image);
    entry.localFile = `public${image.url}`;
    entry.expectedSha256 = approved.selectedImage.sha256;
  } else assert.equal(safeImageUrl(image.url), image.url);
  if (!entry.models.includes(image.modelName)) entry.models.push(image.modelName);
  urls.set(image.url, entry);
}
let prior;
try { prior = await read(output); } catch (error) { if (error.code !== "ENOENT") throw error; }
const results = new Map((prior?.results ?? []).filter((entry) => urls.has(entry.url)).map((entry) => [entry.url, entry]));
const pending = [...urls.values()].filter((entry) => !results.has(entry.url)
  || (process.argv.includes("--retry-unverified") && results.get(entry.url).status === "unverified")).slice(0, limit);
for (let i = 0; i < pending.length; i += 3) {
  await Promise.all(pending.slice(i, i + 3).map(async (entry) => {
    const result = { ...entry, checkedAt: new Date().toISOString() };
    try {
      let bytes;
      if (entry.localFile) {
        bytes = await fs.readFile(entry.localFile);
        assert.equal(createHash("sha256").update(bytes).digest("hex"), entry.expectedSha256);
        result.source = "local_public_asset";
        result.contentType = entry.localFile.endsWith(".png") ? "image/png" : "image/jpeg";
      } else {
        const response = await fetch(entry.url, { signal: AbortSignal.timeout(10000), redirect: "error" });
        result.httpStatus = response.status; result.contentType = response.headers.get("content-type");
        assert.ok(response.ok, `HTTP ${response.status}`);
        // 部分官网 AVIF 使用通用二进制 MIME；是否为图片仍由实际解码确认。
        assert.ok(/^(?:image\/|application\/octet-stream(?:;|$))/.test(result.contentType ?? ""), "响应不是图片或二进制素材");
        const chunks = [];
        let size = 0;
        for await (const chunk of response.body) {
          size += chunk.length; assert.ok(size <= 15 * 1024 * 1024, "图片超过15MiB验收上限"); chunks.push(chunk);
        }
        bytes = Buffer.concat(chunks);
      }
      assert.ok(bytes.length <= 15 * 1024 * 1024, "图片超过15MiB验收上限");
      const image = sharp(bytes, { failOn: "error", limitInputPixels: 40_000_000 });
      const metadata = await image.metadata();
      await image.resize(1, 1).png().toBuffer();
      assert.ok(metadata.width > 0 && metadata.height > 0);
      Object.assign(result, { status: "decoded", bytes: bytes.length, width: metadata.width, height: metadata.height, format: metadata.format });
    } catch (error) { Object.assign(result, { status: "unverified", error: error.message }); }
    results.set(entry.url, result);
  }));
  if (i % 30 === 0) console.log(`图片实际加载 ${Math.min(i + 3, pending.length)}/${pending.length}`);
}
const rows = [...results.values()];
const summary = { totalUniqueUrls: urls.size, checked: rows.length, decoded: rows.filter((row) => row.status === "decoded").length,
  unverified: rows.filter((row) => row.status !== "decoded").length, unchecked: urls.size - rows.length };
await fs.writeFile(output, `${JSON.stringify({ asOf: new Date().toISOString(), summary,
  caveat: "HTTP与解码通过不等于型号/配色人工核实，也不等于获得图片使用许可；未验证和超时不能计为可用。", results: rows }, null, 2)}\n`);
console.log(JSON.stringify({ output, ...summary }));
