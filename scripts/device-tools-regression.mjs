import assert from "node:assert/strict";
import { loadTsModule } from "./lib/load-ts-module.mjs";

let requests = 0;
globalThis.fetch = () => { requests++; throw new Error("禁止联网"); };
const { callDeviceTool, DEVICE_TOOLS, DEVICE_TOOL_VERSION } = loadTsModule("@/lib/device-tools");
assert.equal(DEVICE_TOOL_VERSION, "1.0.0");
assert.equal(new Set(DEVICE_TOOLS.map(item => item.name)).size, 6);
for (const tool of DEVICE_TOOLS) {
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.equal(callDeviceTool(tool.name, {}).error.code, "INVALID_INPUT");
}
function read(name, args) {
  const result = callDeviceTool(name, args);
  assert.equal(result.ok, true, JSON.stringify(result.error));
  const json = JSON.stringify(result);
  assert.ok(Buffer.byteLength(json) < 100 * 1024);
  assert.doesNotMatch(json, /"rawText"|"provenance"|"trace"|"sessionId"|private_marker/);
  const data = result.data;
  const sources = new Set(data.sources?.map(row => row.id));
  for (const row of data.sources ?? []) assert.match(row.sourceUrl, /^https?:\/\//);
  for (const item of [...data.facts ?? [], ...data.claims ?? [], ...data.differences?.flatMap(row => row.values) ?? []])
    for (const ref of item.sourceIds) assert.ok(sources.has(ref), ref);
  for (const item of [...data.offers ?? [], ...data.recommendations?.flatMap(row => row.offer ? [row.offer] : []) ?? []])
    if (item.sourceId) assert.ok(sources.has(item.sourceId), item.sourceId);
  if (data.recommendations) {
    assert.equal(data.modelCalls, 0);
    const claims = new Map(data.claims.map(item => [item.id, item]));
    const upgrade = data.upgrade;
    const checks = [...data.recommendations.flatMap(row => row.constraints), ...upgrade?.currentAssessments ?? [],
      ...upgrade?.resolvedRequirements ?? [], ...upgrade?.groundedBenefits ?? [], ...upgrade?.comparableFacts ?? []];
    for (const row of checks) for (const id of row.claimIds) assert.ok(claims.has(id), id);
    for (const row of data.recommendations) {
      for (const id of row.rationaleClaimIds) {
        const item = claims.get(id);
        assert.ok(item && ["verified", "reported"].includes(item.status) && item.sourceIds.length);
        assert.equal(item.subject.id, item.subject.type === "variant" ? row.variantId : row.deviceId);
      }
      if (row.offer) assert.equal(row.offer.variantId, row.variantId);
      assert.ok(Array.isArray(row.utility.basis) && Array.isArray(row.tradeoffs));
    }
  }
  return data;
}
const deviceId = "iphone-17";
for (const [name, args, code = "INVALID_INPUT"] of [
  ["get_session", {}, "UNKNOWN_TOOL"], ["get_device_specs", { deviceId: "private_marker" }, "UNKNOWN_DEVICE"],
  ["search_devices", { query: "  " }], ["search_devices", { query: "a", limit: 13 }],
  ["recommend_devices", { category: "phone", excludedBrands: ["Apple", "Apple"] }],
  ["recommend_devices", { category: "phone", requiredBrands: ["Apple"], excludedBrands: ["Apple"] }],
  ["recommend_devices", { category: "phone", excludedBrands: ["unknown"] }],
  ["recommend_devices", { category: "phone", useCases: "续航" }],
  ["recommend_devices", { category: "phone", useCases: ["\0"] }],
  ["recommend_devices", { category: "phone", intent: "a\nb" }],
  ["evaluate_upgrade", { category: "phone", currentDeviceIds: [deviceId], batteryPriority: "low" }],
  ["recommend_devices", { category: "phone", budget: NaN }], ["recommend_devices", { category: "phone", maxResults: 4 }],
  ["recommend_devices", { category: "phone", sessionId: "private_marker" }],
  ["recommend_devices", { category: "phone", excludedDeviceIds: ["unknown"] }, "UNKNOWN_DEVICE"],
  ["get_device_prices", { deviceId, market: "US" }], ["get_device_prices", { deviceId, now: "2026-12-20" }],
  ["evaluate_upgrade", { category: "tablet", currentDeviceIds: [deviceId] }],
  ["compare_devices", { deviceIds: [deviceId, deviceId] }],
  ["search_devices", JSON.parse('{"query":"test","__proto__":{}}')],
]) assert.deepEqual(callDeviceTool(name, args), { ok: false, version: DEVICE_TOOL_VERSION, error: { code } });
const found = read("search_devices", { query: "iPhone 17", limit: 1 });
assert.equal(found.devices[0].deviceId, deviceId);
assert.equal(found.devices.length, 1);
assert.equal(read("search_devices", { query: "Sony", limit: 1 }).devices[0].recommendationEligible, false);
const details = read("get_device_specs", { deviceId });
assert.ok(details.facts.some(item => item.predicate === "chip"));
assert.ok(details.sources.some(item => item.verifiedAt));
assert.ok(read("compare_devices", { deviceIds: [deviceId, "iphone-16"] }).differences.length);
const offers = read("get_device_prices", { deviceId }).offers;
assert.ok(offers.some(item => item.priceKind === "historical" && item.stale && item.observedAt));
for (const item of offers.filter(item => item.observedAt && item.priceKind !== "launch")) {
  assert.ok(Date.parse(item.freshUntil) > Date.parse(item.observedAt));
}
const variantId = details.configurations.find(row => row.configuration?.storage === "256GB").variantId;
const scoped = read("get_device_prices", { deviceId, variantId }).offers;
assert.ok(scoped.length && scoped.every(row => row.variantId === variantId && row.configuration.storage === "256GB"));
assert.equal(callDeviceTool("get_device_prices", { deviceId: "iphone-16", variantId }).error.code, "UNKNOWN_VARIANT");
const advice = read("recommend_devices", { category: "phone", requiredBrands: ["Apple"], excludedDeviceIds: [deviceId],
  intent: "通勤 private_marker", minStorageGb: 256, budget: 7000 });
assert.ok(advice.recommendations.length && advice.recommendations.every(row => row.deviceId !== deviceId && row.brand === "Apple"
  && row.constraints.every(item => item.status !== "fail")));
assert.ok(advice.recommendations.some(row => row.constraints.some(item => item.status === "unknown")));
assert.ok(advice.exclusions.count > 0);
assert.ok(advice.recommendations.every(row => row.rationaleClaimIds.length === 0));
const camera = read("recommend_devices", { category: "phone", excludedBrands: ["Apple"], useCases: ["演唱会拍远", "游戏"],
  performancePreference: "camera" });
assert.equal(camera.preference.primary, "camera");
assert.equal(camera.preference.cameraUse, "zoom");
assert.ok(camera.exclusions.keys.includes("excludedBrand"));
assert.ok(camera.recommendations.length && camera.recommendations.every(row => row.brand !== "Apple"));
assert.ok(camera.recommendations.some(row => camera.claims.find(item => item.id === row.rationaleClaimIds[0])?.predicate === "telephoto"));
assert.ok(camera.recommendations.every(row => row.tradeoffs.length));
const upgrade = read("evaluate_upgrade", { category: "phone", currentDeviceIds: ["iphone-14-pro"], maxWeightGrams: 180,
  excludedBrands: ["Samsung"], batteryPriority: "high", useCases: ["出差"] });
assert.equal(upgrade.preference.primary, "battery");
assert.ok(upgrade.recommendations.length && upgrade.recommendations.every(row => row.brand !== "Samsung"));
assert.ok(upgrade.recommendations.some(row => ["batteryCapacity", "batteryLife"].includes(
  upgrade.claims.find(item => item.id === row.rationaleClaimIds[0])?.predicate)));
assert.equal(upgrade.upgrade.currentAssessments[0].deviceId, "iphone-14-pro");
assert.ok(upgrade.recommendations.every(row => row.deviceId !== "iphone-14-pro"));
assert.equal(requests, 0);
console.log("六项设备工具通过目录、证据、报价时效、配置隔离、推荐排除、升级与隐私检查");
