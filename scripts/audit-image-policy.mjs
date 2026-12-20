import fs from "node:fs/promises";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { loadTsModule } from "./lib/load-ts-module.mjs";
import { getSourceSnapshot } from "./lib/source-snapshot.mjs";
import { readReviewedZolColorImages, readZolColorImages } from "./lib/device-images.mjs";

// 只检查证据登记，不把 HTTP/解码成功当作型号、配色或视角人工验收。
const { catalogDevicesFlat } = loadTsModule("@/lib/devices-db");
const { getDeviceImage, getDeviceImageGallery } = loadTsModule("@/lib/device-images");
const { reviewedDeviceViews, selectedDevicePhoto } = loadTsModule("@/lib/device-image-view");
const checkedAt = new Date().toISOString();
const outputPath = (flag, fallback) => {
  const at = process.argv.indexOf(flag), value = at < 0 ? fallback : process.argv[at + 1];
  assert.ok(typeof value === "string" && value.startsWith("/tmp/") && value.endsWith(".json"), "审计输出仅写入/tmp JSON");
  return value;
};
const issues = new Map();
const issueId = row => createHash("sha256").update(JSON.stringify([row.modelId, row.color, row.issue])).digest("hex").slice(0, 20);
function addIssue(device, color, issue, photo, gallery, evidence = {}, priority = "P2") {
  const row = { modelId: device.id, model: device.model, category: device.category,
    sku: photo?.sku ?? null, material: photo?.material ?? null, color,
    issue, priority, status: "needs_review", targetRegion: "cn", sourceRegion: photo?.region ?? "unknown",
    page: `/devices/${device.id}${color ? `#color=${encodeURIComponent(color)}` : ""}`,
    sourceUrl: photo?.sourceUrl ?? gallery?.sourceUrl ?? null,
    imageUrl: photo?.url ?? null, sourceSnapshotHash: photo?.sourceSnapshotHash ?? gallery?.sourceSnapshotHash ?? null,
    observedAt: checkedAt, evidence };
  row.issueId = issueId(row);
  assert.ok(!issues.has(row.issueId), "同型号/配色/问题类型不重复计数");
  issues.set(row.issueId, row);
}
const fields = {
  phone: ["chip", "screenSize", "resolution", "batteryCapacity", "mainCamera"],
  tablet: ["chip", "screenSize", "resolution", "storage"],
  laptop: ["chip", "screenSize", "resolution", "memory", "storage"],
  watch: ["screenSize", "batteryLife", "waterResistance"],
  band: ["screenSize", "batteryLife", "waterResistance"],
};
const rows = catalogDevicesFlat.map(device => {
  const primary = getDeviceImage(device.id);
  const gallery = getDeviceImageGallery(device.id);
  const colors = gallery?.colors ?? [];
  if (!primary) addIssue(device, null, "missing_default", undefined, gallery, {}, "P1");
  if (!colors.length) addIssue(device, null, "no_color_information", primary, gallery);
  for (const color of colors) {
    const views = reviewedDeviceViews(color), photos = [color.image, ...Object.values(color.views ?? {})].filter(Boolean);
    const photo = selectedDevicePhoto(color) ?? (color.image?.adoptedAssetId && (color.image.region === "global" || color.image.referenceOnly) ? color.image : undefined);
    if (!photo || photo.region === "global" || photo.referenceOnly) addIssue(device, color.name, "missing_color", undefined, gallery, {}, "P1");
    if (photo && photo.viewScope !== "front_back" && !(views.front && views.back)) {
      addIssue(device, color.name, photo.viewScope === "detail" ? "detail_only" : ["front", "back", "top", "side"].includes(photo.viewScope) ? "single_view" : "view_unverified", photo, gallery,
        { viewScope: photo.viewScope ?? null, note: "未登记正反视角不等于图片错误或已确认单面。" });
    }
    if (photos.some(image => image.region === "global")) addIssue(device, color.name, "region_requires_review", photos.find(image => image.region === "global"), gallery, {}, "P1");
    else if (photos.some(image => !image.region || image.region === "unknown")) addIssue(device, color.name, "region_unregistered", photo ?? photos[0], gallery);
  }
  return {
    id: device.id, model: device.model, category: device.category,
    defaultCollection: primary?.colorScope === "all_colors" ? "recorded" : primary ? "unverified" : "missing",
    colors: colors.map(color => {
      const views = reviewedDeviceViews(color);
      const photo = selectedDevicePhoto(color);
      return { name: color.name, separatePair: Boolean(views.front && views.back),
        frontBack: !photo ? "missing" : (color.image?.region !== "global" && color.image?.viewScope === "front_back") || (views.front && views.back) ? "recorded" : "unverified" };
    }),
    fieldsToReview: (fields[device.category] ?? []).filter(key => device.specs[key] == null),
  };
});
const summary = {
  models: rows.length,
  defaultCollectionsRecorded: rows.filter(row => row.defaultCollection === "recorded").length,
  missingDefaultImages: rows.filter(row => row.defaultCollection === "missing").length,
  colors: rows.reduce((sum, row) => sum + row.colors.length, 0),
  frontBackRecorded: rows.reduce((sum, row) => sum + row.colors.filter(color => color.frontBack === "recorded").length, 0),
  missingColorImages: rows.reduce((sum, row) => sum + row.colors.filter(color => color.frontBack === "missing").length, 0),
  separatePairsRecorded: rows.reduce((sum, row) => sum + row.colors.filter(color => color.separatePair).length, 0),
};
const stored = JSON.parse(await fs.readFile("src/data/device-image-galleries.json", "utf8"));
const reviewed = JSON.parse(await fs.readFile("scripts/fixtures/reviewed-color-views.json", "utf8"));
const bindingIssues = [], replay = new Map();
for (const [id, gallery] of Object.entries(stored)) {
  for (const color of gallery.colors) {
    const image = color.image;
    const productId = image?.sourceUrl.match(/^https:\/\/detail\.zol\.com\.cn\/picture_index_\d+\/index\d+_\d+_p(\d+)\.shtml$/)?.[1];
    if (!productId) continue;
    try {
      if (!replay.has(image.sourceUrl)) replay.set(image.sourceUrl, getSourceSnapshot(image.sourceUrl, { offline: true }));
      const page = await replay.get(image.sourceUrl);
      if (page.sha256 !== image.sourceSnapshotHash) throw new Error("stored_snapshot_not_current");
      const review = reviewed[id];
      const images = review?.zolBindings && review.sourceUrl === image.sourceUrl && review.colors[color.name]
        ? readReviewedZolColorImages(page.html, review)
        : readZolColorImages(page.html, { productId, includeAlternates: true });
      if (!images.some(photo => photo.name === color.name && photo.url === image.url)) {
        bindingIssues.push({ id, color: color.name, status: "requires_review", url: image.url, sourceUrl: image.sourceUrl });
      }
    } catch (error) {
      // 未缓存、历史快照与具体SKU缺失不能自动等同于错图，也不删除既有用户数据。
      bindingIssues.push({ id, color: color.name, status: "unverified", reason: error.message });
    }
  }
}
summary.colorBindingRequiresReview = bindingIssues.filter(issue => issue.status === "requires_review").length;
summary.colorBindingUnverified = bindingIssues.filter(issue => issue.status === "unverified").length;
for (const binding of bindingIssues) {
  const device = catalogDevicesFlat.find(device => device.id === binding.id);
  if (!device) continue;
  const gallery = getDeviceImageGallery(device.id), photo = gallery?.colors.find(color => color.name === binding.color)?.image;
  addIssue(device, binding.color, "color_binding_unverified", photo, gallery, binding, "P1");
}
const availabilityIndex = process.argv.indexOf("--availability");
if (availabilityIndex >= 0) {
  const availability = JSON.parse(await fs.readFile(process.argv[availabilityIndex + 1], "utf8"));
  const observations = new Map(availability.results.map(row => [row.url, row]));
  for (const device of catalogDevicesFlat) {
    const gallery = getDeviceImageGallery(device.id);
    const slots = [{ name: null, photos: [getDeviceImage(device.id)] }, ...(gallery?.colors ?? []).map(color => ({ name: color.name, photos: [color.image, ...Object.values(color.views ?? {})] }))];
    for (const slot of slots) {
      const failed = slot.photos.filter(Boolean).map(photo => ({ photo, observation: observations.get(photo.url) })).filter(row => row.observation && row.observation.status !== "decoded");
      if (!failed.length) continue;
      const confirmed = failed.find(row => [404, 410].includes(row.observation.httpStatus));
      addIssue(device, slot.name, confirmed ? "unable_to_load" : "load_unverified", (confirmed ?? failed[0]).photo, gallery,
        { observations: failed.map(row => row.observation), note: "超时、403或网络失败只记待验证，不直接认定永久失效。" }, "P1");
    }
  }
}
const reviews = JSON.parse(await fs.readFile("scripts/fixtures/device-image-issues.json", "utf8"));
assert.equal(reviews.schemaVersion, 1);
const reviewIds = new Set();
for (const review of reviews.reviews) {
  assert.ok(catalogDevicesFlat.some(device => device.id === review.modelId));
  assert.ok(["needs_review", "resolved", "not_found", "evidence_insufficient", "source_unreachable"].includes(review.status));
  assert.ok(review.issue && review.observedAt && review.evidence && review.sourceUrl);
  const id = issueId(review);
  assert.ok(!reviewIds.has(id), "人工问题记录不能重复"); reviewIds.add(id);
  assert.ok(review.status !== "resolved" || !issues.has(id), "仍能检测到的问题不能标作已解决");
  issues.set(id, { ...issues.get(id), ...review, issueId: id });
}
const issueRows = [...issues.values()].sort((a, b) => (a.priority ?? "P2").localeCompare(b.priority ?? "P2") || a.issueId.localeCompare(b.issueId));
const issueSummary = { total: issueRows.length, active: issueRows.filter(row => row.status !== "resolved").length,
  byType: Object.fromEntries([...new Set(issueRows.map(row => row.issue))].map(type => [type, issueRows.filter(row => row.issue === type && row.status !== "resolved").length])),
  affectedSlots: new Set(issueRows.filter(row => row.status !== "resolved").map(row => JSON.stringify([row.modelId, row.color]))).size };
assert.equal(new Set(issueRows.map(row => row.issueId)).size, issueRows.length);
await fs.writeFile(outputPath("--issues-output", "/tmp/device-image-issues.json"), JSON.stringify({ schemaVersion: 1, checkedAt, baseline: summary, summary: issueSummary,
  caveat: "不同问题可影响同一配色，问题数不能相加当缺图数；无观测的加载状态不推定正常。", issues: issueRows }, null, 2) + "\n");
const output = outputPath("--output", "/tmp/device-image-policy-audit.json");
await fs.writeFile(output, `${JSON.stringify({ summary,
  caveat: "recorded 表示已有视角证据；unverified 不代表图片一定错误。字段缺口仅待人工判断适用性，不自动填值。", rows, bindingIssues }, null, 2)}\n`);
console.log(JSON.stringify({ output, ...summary }));
