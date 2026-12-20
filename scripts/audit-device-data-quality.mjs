import { expansionEvidence } from "./lib/brand-expansion-evidence.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createHash } from "node:crypto";
import { loadTsModule } from "./lib/load-ts-module.mjs";
import { parseAppleMemory } from "./lib/apple-memory.mjs";
import { findBuiltInPortEvidence } from "./lib/apple-ports.mjs";
import { isValidObservationDate } from "./lib/price-date.mjs";

// 离线收到的官方配色快照没有原始抓取时间；严格验包，不能伪造 fetchedAt。
function receivedPaletteSnapshot(field, key) {
  if (key !== "colors" || !field?.paletteEvidence) return false;
  const proof = field.paletteEvidence;
  assert.equal(field.sourceType, "official");
  assert.equal(proof.verifiedAt, field.verifiedAt);
  assert.ok(proof.snapshotFile.startsWith("docs/research/") && !proof.snapshotFile.split("/").includes(".."));
  const bytes = fs.readFileSync(proof.snapshotFile);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), field.sourceSnapshotHash);
  assert.ok(Array.isArray(field.value) && field.value.length && field.value.every(color => bytes.toString().includes(color)));
  return true;
}

const { getPriceConfiguration, getDeviceConfigurations, isNewDevicePrice } = loadTsModule("./src/lib/device-configurations.ts");
const { allDevicesFlat } = loadTsModule("./src/lib/devices-db.ts");
const flatById = new Map(allDevicesFlat.map((device) => [device.id, device]));
const pendingOriginalEvidence = new Map();

assert.equal(parseAppleMemory(["16GB 统一内存", "可选配：", "24GB 或 32GB"]).value, "16GB / 24GB / 32GB");
assert.equal(findBuiltInPortEvidence(["使用转换器可支持进行 VGA、HDMI、DVI 和雷雳 2 输出 (转换器需单独购买)"], "hasHDMI"), null);
assert.equal(findBuiltInPortEvidence(["HDMI 視訊輸出，使用 USB-C Digital AV 多連接埠轉接器 (另售)"], "hasHDMI"), null);
assert.equal(findBuiltInPortEvidence(["HDMI 端口"], "hasHDMI"), "HDMI 端口");
assert.equal(findBuiltInPortEvidence(["SDXC 卡插槽"], "hasSDXC"), "SDXC 卡插槽");
assert.equal(parseAppleMemory(["Apple M3 Pro 芯片", "18GB 统一内存", "36GB (M3 Pro 机型或 M3 Max 机型) 或 48GB、64GB 或 128GB (M3 Max 机型)"], "pro").value, "18GB / 36GB");
assert.equal(parseAppleMemory(["Apple M1 Pro 芯片", "16GB 统一内存", "32GB (M1 Pro 或 M1 Max 机型) 或 64GB (M1 Max 机型)"], "max").value, "32GB / 64GB");

const { devices: allDevices } = JSON.parse(fs.readFileSync("src/data/devices-db.json", "utf8"));
const sourceRegistry = JSON.parse(fs.readFileSync("src/data/device-sources.json", "utf8"));
const manifest = JSON.parse(fs.readFileSync("src/data/device-data-manifest.json", "utf8"));
const priceObservations = JSON.parse(fs.readFileSync("src/data/price-observations.json", "utf8"));
const allSourceRows = sourceRegistry.devices;
assert.deepEqual(
  allSourceRows.map((row) => row.id).sort(),
  allDevices.map((device) => device.id).sort(),
  "统一来源登记必须与主数据设备一一对应",
);
const allRegistryById = new Map(allSourceRows.map((row) => [row.id, row]));
const allDevicesById = new Map(allDevices.map((device) => [device.id, device]));
const trustedHostsByType = new Map(
  ["official", "reference"].map((sourceType) => [
    sourceType,
    new Set(manifest.publishers.filter((publisher) => publisher.sourceType === sourceType).flatMap((publisher) => publisher.hosts)),
  ]),
);
const crossBrandRequiredFields = {
  phone: ["chip", "memory", "storage", "launchPrice", "displayType", "port", "rearCamera", "frontCamera"],
  tablet: ["chip", "memory", "storage", "launchPrice", "screenSize", "displayType", "resolution", "port"],
  laptop: ["chip", "memory", "storage", "launchPrice", "screenSize", "displayType", "resolution"],
  watch: ["displayType", "resolution", "batteryLife", "waterResistance", "compatibility"],
  band: ["screenSize", "displayType", "resolution", "batteryLife", "waterResistance", "compatibility"],
};
const crossBrandCoverage = {};
const allNeedsReview = allSourceRows.filter((row) => row.sourceStatus === "needs_review").map((row) => row.id);

const checkSupplement = expansionEvidence(allDevices, allRegistryById);
for (const device of allDevices) {
  if (device.configurations?.length) {
    const configurations = getDeviceConfigurations(flatById.get(device.id));
    const validKeys = new Set(configurations.map((item) => item.key));
    const identities = new Set();
    for (const configuration of device.configurations) {
      assert.ok(validKeys.has(`${configuration.memory}|${configuration.storage}`), `${device.id}: 配置矩阵包含无效的内存或存储`);
      for (const key of ["cpuCores", "gpuCores"]) if (configuration[key] !== undefined) assert.ok(Number.isInteger(configuration[key]) && configuration[key] > 0, `${device.id}: 非法核心数`);
      const identity = JSON.stringify([configuration.memory, configuration.storage, configuration.chip, configuration.cpuCores, configuration.gpuCores]);
      assert.ok(!identities.has(identity), `${device.id}: 配置矩阵重复`);
      identities.add(identity);
    }
  }
  const registry = allRegistryById.get(device.id);
  assert.ok(registry, `${device.id}: 缺少统一来源登记`);
  assert.equal(registry.brand, device.brand, `${device.id}: 来源登记品牌与主数据不一致`);
  assert.equal(registry.market, device.market, `${device.id}: 来源登记市场与主数据不一致`);
  assert.equal(registry.modelName, device.modelName, `${device.id}: 来源登记型号与主数据不一致`);
  assert.equal(registry.releaseYear, device.releaseYear, `${device.id}: 来源登记年份与主数据不一致`);
  assert.ok(["verified", "needs_review"].includes(registry.sourceStatus), `${device.id}: 来源登记状态非法`);
  const registeredUrls = new Set([
    registry.officialSpecUrl,
    registry.supportUrl,
    registry.newsroomUrl,
    ...(registry.referenceUrls ?? []),
  ].filter(Boolean));
  assert.ok(registeredUrls.size > 0, `${device.id}: 来源登记缺少 URL`);
  if (registry.sourcePageType === "wearable_spec_snapshots") {
    assert.ok(["watch", "band"].includes(device.category), `${device.id}: 穿戴数据类别不符`);
    const minYear = device.brand === "Apple" ? 2016 : ["Xiaomi", "Redmi", "Samsung"].includes(device.brand) ? 2017 : 2022;
    assert.ok(device.releaseYear >= minYear && device.releaseYear <= 2026, `${device.id}: 超出穿戴品牌年份范围`);
    const release = registry.releaseEvidence;
    assert.ok(release?.rawText && registeredUrls.has(release.sourceUrl), `${device.id}: 缺少本型号发布年原文`);
    assert.equal(Number(release.value), device.releaseYear);
    assert.match(release.sourceSnapshotHash, /^[a-f0-9]{64}$/);
    for (const [key, field] of Object.entries(device.specs)) {
      assert.ok(field.rawText && (field.fetchedAt || receivedPaletteSnapshot(field, key)), `${device.id}: 参数必须来自已采集原文`);
      assert.match(field.sourceSnapshotHash, /^[a-f0-9]{64}$/);
    }
    assert.equal(device.configurations, undefined, `${device.id}: 不得把穿戴版型编造为内存存储矩阵`);
    const gaps = registry.fieldGaps ?? [];
    assert.equal(new Set(gaps.map(g => g.field)).size, gaps.length);
    for (const gap of gaps) assert.ok(crossBrandRequiredFields[device.category].includes(gap.field) && gap.reason && device.specs[gap.field]?.value == null);
  }
  if (registry.sourcePageType === "brand_expansion_spec_snapshots") {
    assert.ok(["Google", "Sony", "Meizu", "Smartisan", "ZUK"].includes(device.brand));
    assert.ok(device.releaseYear >= 2017 && device.releaseYear <= 2026);
    const release = registry.releaseEvidence;
    assert.equal(release?.value, device.releaseYear);
    assert.ok(release.rawText && registeredUrls.has(release.sourceUrl));
    assert.match(release.sourceSnapshotHash, /^[a-f0-9]{64}$/);
    const gaps = registry.fieldGaps ?? [];
    assert.equal(new Set(gaps.map(gap => gap.field)).size, gaps.length);
    for (const gap of gaps) assert.ok(crossBrandRequiredFields[device.category].includes(gap.field)
      && gap.reason && device.specs[gap.field]?.value == null);
    for (const [key, field] of Object.entries(device.specs)) {
      if (checkSupplement(device, key, field)) continue;
      assert.ok(field.rawText && field.fetchedAt && registeredUrls.has(field.sourceUrl));
      assert.match(field.sourceSnapshotHash, /^[a-f0-9]{64}$/);
    }
  }
  if (registry.sourcePageType === "expanded_core_spec_snapshots") {
    assert.ok(device.configurations?.length, `${device.id}: 扩容设备必须有逐 SKU 配置证据`);
    const minYear = ["Xiaomi", "Samsung", "Google", "Sony", "Meizu", "ZUK", "Smartisan", "Nut"].includes(device.brand) ? 2017 : 2022;
    assert.ok(device.releaseYear >= minYear && device.releaseYear <= 2026, `${device.id}: 超出品牌收录年份范围`);
    const release = registry.releaseEvidence;
    assert.ok(release?.rawText && registeredUrls.has(release.sourceUrl), `${device.id}: 缺少登记的发布时间原文`);
    assert.match(release.sourceSnapshotHash, /^[a-f0-9]{64}$/, `${device.id}: 发布时间缺少快照哈希`);
    assert.equal(Number(String(release.value).slice(0, 4)), device.releaseYear);
    if (device.releaseDate) assert.equal(release.value, device.releaseDate);
    const gaps = registry.fieldGaps ?? [];
    assert.equal(new Set(gaps.map((gap) => gap.field)).size, gaps.length, `${device.id}: 缺口重复登记`);
    for (const gap of gaps) {
      assert.ok([...crossBrandRequiredFields[device.category], "screenSize", "resolution", "gpu", "weight", "batteryCapacity", "batteryLife", "wifi", "rearCamera", "frontCamera"].includes(gap.field), `${device.id}: 未知字段缺口`);
      assert.ok(!["memory", "storage"].includes(gap.field), `${device.id}: 不能在配置缺失时发布型号`);
      assert.ok(gap.reason?.trim() && device.specs?.[gap.field]?.value == null, `${device.id}.${gap.field}: 缺口说明与实际字段不一致`);
    }
    for (const field of registry.withheldSpecifications ?? []) {
      assert.ok(gaps.some((gap) => gap.field === field.key && gap.reason === field.reason), `${device.id}: 隔离字段必须有匹配的缺口原因`);
      assert.ok(field.rawText && registeredUrls.has(field.sourceUrl), `${device.id}: 隔离字段缺少原始证据`);
      assert.match(field.sourceSnapshotHash, /^[a-f0-9]{64}$/, `${device.id}: 隔离字段缺少快照哈希`);
      assert.equal(device.specs[field.key], undefined, `${device.id}: 隔离字段不得仍参与展示和推荐`);
    }
    for (const [key, field] of [...Object.entries(device.specs), ...device.configurations.map((configuration) => ["configuration", configuration.evidence])]) {
      if (checkSupplement(device, key, field)) continue;
      assert.ok(field?.rawText && registeredUrls.has(field.sourceUrl), `${device.id}: 具体字段或配置缺少登记的原文`);
      assert.match(field.sourceSnapshotHash, /^[a-f0-9]{64}$/, `${device.id}: 缺少具体来源快照哈希`);
      assert.ok((field.fetchedAt || receivedPaletteSnapshot(field, key)) && field.verifiedAt, `${device.id}: 缺少采集与核验时间`);
    }
    if (device.specs.launchPrice) assert.ok(getPriceConfiguration(flatById.get(device.id), device.specs.launchPrice),
      `${device.id}: 扩容首发价与具体配置不符`);
  }

  for (const [fieldName, field] of Object.entries(device.specs ?? {})) {
    assert.ok(registeredUrls.has(field.sourceUrl), `${device.id}.${fieldName}: sourceUrl 未登记`);
    assert.ok(trustedHostsByType.get(field.sourceType)?.has(new URL(field.sourceUrl).hostname), `${device.id}.${fieldName}: 来源域名与类型不匹配`);
    if (field.evidenceKind === "summary") {
      assert.ok(field.summaryText && !field.rawText, `${device.id}.${fieldName}: 整理描述不能冒充原文`);
      if (checkSupplement(device, fieldName, field)) {
        if (fieldName === "launchPrice" && field.value === null) continue;
      } else pendingOriginalEvidence.set(device.id, (pendingOriginalEvidence.get(device.id) ?? 0) + 1);
    } else {
      assert.ok(field.rawText, `${device.id}.${fieldName}: 缺少原始证据`);
    }
    if (fieldName === "batteryLife") assert.doesNotMatch(String(field.value), /mAh|毫安时|Wh|瓦时/i, `${device.id}: 电池容量不能放入续航时长`);
    if (fieldName === "batteryCapacity") {
      assert.ok(Number.isFinite(field.value) && field.value > 0, `${device.id}: 电池容量必须为正数`);
      assert.equal(field.unit, "mAh");
    }
    if (fieldName.endsWith("Price")) {
      assert.ok(Number.isFinite(field.value) && field.value > 0, `${device.id}.${fieldName}: 价格必须为正数`);
      assert.equal(field.unit, "CNY", `${device.id}.${fieldName}: 价格单位必须为 CNY`);
      if (field.sourceType === "reference" || fieldName !== "launchPrice") {
        assert.equal(field.priceType, fieldName.replace("Price", ""), `${device.id}.${fieldName}: priceType 与字段不一致`);
        assert.equal(field.market, "中国大陆", `${device.id}.${fieldName}: 价格市场必须为中国大陆`);
        assert.ok(field.configuration, `${device.id}.${fieldName}: 缺少价格配置`);
        assert.ok(field.condition, `${device.id}.${fieldName}: 缺少价格状态或成色`);
      }
      if (fieldName !== "launchPrice") {
        assert.ok(getPriceConfiguration(flatById.get(device.id), field), `${device.id}.${fieldName}: 无效或不明确的配置组合`);
        assert.ok(isValidObservationDate(field.observedAt), `${device.id}.${fieldName}: 缺少有效采集日期或日期在未来`);
        assert.ok(field.sourceName, `${device.id}.${fieldName}: 缺少来源名称`);
      }
    }
  }

  for (const benchmark of device.benchmarks ?? []) {
    assert.ok(registeredUrls.has(benchmark.sourceUrl), `${device.id}: benchmark sourceUrl 未登记`);
    assert.ok(trustedHostsByType.get("reference")?.has(new URL(benchmark.sourceUrl).hostname), `${device.id}: benchmark 来源域名不受信任`);
    assert.ok(benchmark.provider && benchmark.metric && benchmark.protocolVersion, `${device.id}: benchmark 元数据缺失`);
    assert.ok(Number.isFinite(benchmark.score), `${device.id}: benchmark score 非法`);
  }

  const coverageKey = `${device.brand}/${device.category}`;
  const coverage = crossBrandCoverage[coverageKey] ?? { devices: 0 };
  coverage.devices += 1;
  for (const fieldName of crossBrandRequiredFields[device.category]) {
    coverage[fieldName] = (coverage[fieldName] ?? 0) + (device.specs?.[fieldName]?.value != null ? 1 : 0);
  }
  crossBrandCoverage[coverageKey] = coverage;
}

for (const coverageKey of Object.keys(crossBrandCoverage)) {
  for (const fieldName of crossBrandRequiredFields[coverageKey.split("/")[1]]) {
    const missing = allDevices.filter((device) => `${device.brand}/${device.category}` === coverageKey && device.specs?.[fieldName]?.value == null)
      .map((device) => device.id);
    const documentedGap = allDevices.filter((device) => `${device.brand}/${device.category}` === coverageKey
      && ((device.id === "redmi-book-14-2024" && fieldName === "displayType")
        || (["expanded_core_spec_snapshots", "wearable_spec_snapshots", "brand_expansion_spec_snapshots"].includes(allRegistryById.get(device.id)?.sourcePageType)
          && allRegistryById.get(device.id).fieldGaps?.some((gap) => gap.field === fieldName && gap.reason?.trim()))))
      .map((device) => device.id);
    assert.deepEqual(missing.sort(), documentedGap.sort(), `${coverageKey}.${fieldName}: 未记录的核心字段缺口`);
  }
}
assert.deepEqual(allNeedsReview, [], "统一来源登记仍有设备待人工复核");
console.log("expandedFieldGaps", JSON.stringify(allSourceRows.filter((row) => row.sourcePageType === "expanded_core_spec_snapshots")
  .flatMap((row) => row.fieldGaps ?? []).reduce((counts, gap) => ({ ...counts, [gap.field]: (counts[gap.field] ?? 0) + 1 }), {})));
console.log("pendingOriginalEvidence", JSON.stringify(Object.fromEntries(pendingOriginalEvidence)));
assert.equal(pendingOriginalEvidence.size, 0, "多品牌试点规格不得退回仅有整理描述、没有原文片段的状态");

for (const [priceType, entries] of Object.entries(priceObservations)) {
  for (const [deviceId, entry] of Object.entries(entries)) {
    assert.ok(allDevicesById.has(deviceId), `${deviceId}.${priceType}: 价格快照设备不存在`);
    for (const observation of Array.isArray(entry) ? entry : [entry]) {
      if (observation.excludedReason !== undefined) assert.ok(typeof observation.excludedReason === "string" && observation.excludedReason.trim(), `${deviceId}.${priceType}: 排除原因不能为空`);
      else assert.ok(getPriceConfiguration(flatById.get(deviceId), observation), `${deviceId}.${priceType}: 无效或不明确的快照配置组合`);
      assert.ok(Number.isFinite(observation.value) && observation.value > 0, `${deviceId}.${priceType}: 快照价格非法`);
      assert.ok(observation.configuration && observation.condition && observation.observedAt, `${deviceId}.${priceType}: 快照口径不完整`);
      if (priceType === "current" && !observation.excludedReason) assert.ok(isNewDevicePrice(observation.condition), `${deviceId}.${priceType}: 拆封、退货、二手或状态不明报价不能作为普通新机价`);
      if (!observation.excludedReason) assert.match(observation.configuration, /国行|中国大陆(?:版|版本)|大陆版本/, `${deviceId}.${priceType}: 渠道或仓库地点不能代替硬件版本，不得把未知地区报价默认当作国行`);
      assert.ok(isValidObservationDate(observation.observedAt), `${deviceId}.${priceType}: 采集日期无效或在未来`);
      const sourceType = observation.sourceType ?? "reference";
      assert.ok(trustedHostsByType.get(sourceType)?.has(new URL(observation.sourceUrl).hostname), `${deviceId}.${priceType}: 快照来源域名不受信任`);
    }
  }
}
const devices = allDevices.filter((device) => device.brand === "Apple" && ["phone", "tablet", "laptop"].includes(device.category));
const appleDeviceIds = new Set(devices.map((device) => device.id));
const sourceRows = allSourceRows.filter((row) => appleDeviceIds.has(row.id));
const devicesByCategory = new Map();
for (const device of devices) {
  const group = devicesByCategory.get(device.category) ?? [];
  group.push(device);
  devicesByCategory.set(device.category, group);
}

// 这些字段直接支撑现有页面的核心展示；新增设备缺失时必须显式处理，不能静默降低质量。
const requiredFields = {
  phone: ["chip", "memory", "launchPrice", "displayType", "port", "rearCamera", "frontCamera"],
  tablet: ["chip", "memory", "launchPrice", "screenSize", "displayType", "resolution", "port", "rearCamera", "frontCamera"],
  laptop: ["chip", "screenSize", "displayType", "resolution"],
};
const reportFields = [
  "chip",
  "screenSize",
  "weight",
  "launchPrice",
  "displayType",
  "resolution",
  "refreshRate",
  "batteryLife",
  "port",
  "memory",
  "storage",
  "rearCamera",
  "frontCamera",
];
const trustedReferenceHosts = new Set(["tc.people.com.cn", "mobile.zol.com.cn", "smartwear.zol.com.cn", "detail.zol.com.cn", "www.ithome.com", "m.ithome.com", "m.cnmo.com", "club.honor.com", "news.mydrivers.com", "tech.sina.cn", "www.smzdm.com", "www.shihuo.cn", "pro.m.jd.com", "item.jd.com", "item.m.jd.com", "m2.9ji.com", "iosref.com", "www.ifixit.com"]);

const hasValue = (device, field) => device.specs?.[field]?.value !== null && device.specs?.[field]?.value !== undefined;
const sourceIds = sourceRows.map((row) => row.id);
assert.equal(new Set(sourceIds).size, sourceRows.length, "来源登记 id 必须唯一");
assert.deepEqual([...sourceIds].sort(), devices.map((device) => device.id).sort(), "来源登记必须与主数据设备一一对应");

const registryById = new Map(sourceRows.map((row) => [row.id, row]));
const devicesById = new Map(devices.map((device) => [device.id, device]));
const normalizeEvidence = (value) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/apple|bionic|chip|[^a-z0-9]/g, "");
const sourceAudit = {
  fields: 0,
  official: 0,
  reference: 0,
  supportZhCn: 0,
  supportZhTw: 0,
  appleChina: 0,
  rawTextChinese: 0,
  rawTextTechnicalOnly: 0,
};

for (const device of devices) {
  const registry = registryById.get(device.id);
  assert.equal(registry.category, device.category, `${device.id}: 来源登记类别与主数据不一致`);
  assert.equal(registry.modelName, device.modelName, `${device.id}: 来源登记型号与主数据不一致`);
  assert.equal(registry.releaseYear, device.releaseYear, `${device.id}: 来源登记年份与主数据不一致`);
  const registeredUrls = new Set([
    registry.officialSpecUrl,
    registry.supportUrl,
    registry.newsroomUrl,
    ...(registry.referenceUrls ?? []),
  ].filter(Boolean));
  assert.ok(registeredUrls.size > 0, `${device.id}: 来源登记缺少 URL`);

  for (const [fieldName, field] of Object.entries(device.specs)) {
    sourceAudit.fields += 1;
    assert.ok(["official", "reference"].includes(field.sourceType), `${device.id}.${fieldName}: sourceType 非法`);
    sourceAudit[field.sourceType] += 1;
    assert.ok(registeredUrls.has(field.sourceUrl), `${device.id}.${fieldName}: sourceUrl 未登记`);

    const url = new URL(field.sourceUrl);
    if (field.sourceType === "official") {
      assert.ok(["support.apple.com", "www.apple.com.cn"].includes(url.hostname), `${device.id}.${fieldName}: Apple 来源域名不受信任`);
    } else {
      assert.ok(trustedReferenceHosts.has(url.hostname), `${device.id}.${fieldName}: 第三方来源域名不受信任`);
    }
    assert.ok(field.rawText, `${device.id}.${fieldName}: 缺少原始证据`);
    if (["hasHDMI", "hasSDXC"].includes(fieldName) && field.value === true) {
      assert.ok(findBuiltInPortEvidence([field.rawText], fieldName), `${device.id}.${fieldName}: 转接器输出不能冒充内置端口`);
    }
    if (/support\.apple\.com\/zh-cn\//.test(field.sourceUrl)) sourceAudit.supportZhCn += 1;
    if (/support\.apple\.com\/zh-tw\//.test(field.sourceUrl)) sourceAudit.supportZhTw += 1;
    if (field.sourceUrl.startsWith("https://www.apple.com.cn/")) sourceAudit.appleChina += 1;
    if (/[\u4e00-\u9fff]/.test(field.rawText)) sourceAudit.rawTextChinese += 1;
    else sourceAudit.rawTextTechnicalOnly += 1;

    if (field.sourceType === "reference") {
      assert.ok(["memory", "launchPrice", "currentPrice", "usedPrice"].includes(fieldName), `${device.id}.${fieldName}: reference 字段不在允许范围`);
      if (fieldName === "memory") {
        assert.equal(field.confidence, 0.9, `${device.id}.memory: 第三方内存置信度必须为 0.9`);
        if (["iphone-18-pro", "iphone-18-pro-max"].includes(device.id)) {
          assert.equal(field.sourceUrl, `https://www.ifixit.com/Device/${device.modelName.replaceAll(" ", "_")}`);
          assert.match(field.rawText, /RAM\s*:\s*12 GB LPDDR5X/);
          assert.match(field.sourceSnapshotHash, /^[a-f0-9]{64}$/);
        } else assert.equal(url.hostname, "iosref.com", `${device.id}.memory: 第三方内存来源必须为 iOS Ref`);
      } else {
        assert.equal(field.confidence, 0.7, `${device.id}.${fieldName}: 第三方价格置信度必须为 0.7`);
        assert.equal(field.priceType, fieldName.replace("Price", ""), `${device.id}.${fieldName}: priceType 与字段不一致`);
        assert.equal(field.market, "中国大陆", `${device.id}.${fieldName}: 缺少中国大陆市场限定`);
        assert.ok(field.configuration, `${device.id}.${fieldName}: 缺少价格配置`);
        assert.ok(field.condition, `${device.id}.${fieldName}: 缺少成色或价格状态`);
        assert.ok(isValidObservationDate(field.observedAt), `${device.id}.${fieldName}: observedAt 非法`);
        assert.ok(field.sourceName, `${device.id}.${fieldName}: 缺少来源名称`);
      }
    }
  }

  const screenSize = device.specs.screenSize;
  if (screenSize?.rawText) {
    assert.ok(
      String(screenSize.rawText).includes(String(screenSize.value)),
      `${device.id}.screenSize: 原始证据不包含结构化尺寸`,
    );
  }

  const chip = device.specs.chip;
  if (chip?.rawText) {
    const value = normalizeEvidence(chip.value);
    const rawText = normalizeEvidence(chip.rawText);
    if (String(chip.value).startsWith("Intel Core ")) {
      const models = chip.value.replace(/^Intel Core /, "").split(" / ");
      assert.ok(models.every((model) => rawText.includes(normalizeEvidence(`Intel Core ${model}`))), `${device.id}.chip: 每个可选处理器均须有原文证据`);
    } else {
      assert.ok(value.includes(rawText) || rawText.includes(value), `${device.id}.chip: 原始证据与结构化芯片不一致`);
    }
  }
}

const coverage = {};
for (const [category, categoryDevices] of devicesByCategory) {
  coverage[category] = Object.fromEntries(
    reportFields.map((field) => [field, `${categoryDevices.filter((device) => hasValue(device, field)).length}/${categoryDevices.length}`]),
  );
  for (const field of requiredFields[category]) {
    const missing = categoryDevices.filter((device) => !hasValue(device, field)).map((device) => device.id);
    assert.deepEqual(missing, [], `${category}.${field}: 核心字段缺失 ${missing.join(", ")}`);
  }
}
assert.equal(devices.filter((device) => device.specs.memory?.value).length, devices.length, "运行内存必须覆盖全部设备");

for (const device of devices.filter((item) => item.category === "laptop")) {
  const tierChipName = device.modelName.match(/\((M\d+ (?:Pro|Max))\)/)?.[1];
  if (tierChipName) {
    assert.ok(String(device.specs.chip?.value).includes(tierChipName), `${device.id}.chip: 型号名与芯片档位不一致`);
  }
}

const referenceMemoryDevices = devices.filter((device) => device.specs.memory?.sourceType === "reference");
const memoryDistribution = (category) => Object.fromEntries(
  [...referenceMemoryDevices
    .filter((device) => device.category === category)
    .reduce((counts, device) => counts.set(device.specs.memory.value, (counts.get(device.specs.memory.value) ?? 0) + 1), new Map())]
    .sort(([left], [right]) => left.localeCompare(right)),
);
assert.equal(referenceMemoryDevices.length, 61, "第三方运行内存字段必须覆盖 42 台 iPhone 和 19 台 iPad");
assert.deepEqual(memoryDistribution("phone"), {
  "12GB": 5,
  "2GB": 3,
  "3GB": 5,
  "4GB": 10,
  "6GB": 10,
  "8GB": 9,
}, "iPhone 运行内存分布发生变化");
assert.deepEqual(memoryDistribution("tablet"), {
  "2GB": 3,
  "3GB": 5,
  "4GB / 6GB": 2,
  "4GB": 5,
  "6GB": 3,
  "8GB": 1,
}, "iPad 第三方运行内存分布发生变化");

const needsReview = sourceRows.filter((row) => row.sourceStatus === "needs_review").map((row) => row.id);
assert.ok(sourceRows.every((row) => ["verified", "needs_review"].includes(row.sourceStatus)), "来源登记状态非法");
assert.equal(sourceAudit.supportZhCn + sourceAudit.supportZhTw + sourceAudit.appleChina + sourceAudit.reference, sourceAudit.fields, "仍有字段未使用已登记来源");
assert.deepEqual(needsReview, [], "仍有设备来源待人工复核");

const missingLaptopLaunchPrices = devices
  .filter((device) => device.category === "laptop" && !hasValue(device, "launchPrice"))
  .map((device) => device.id)
  .sort();
assert.deepEqual(missingLaptopLaunchPrices, [], "MacBook 中国大陆首发价必须完整");

const referenceLaunchPriceSnapshots = {
  "iphone-se-1-2016": 3288,
  "iphone-8-plus-2017": 6688,
  "macbook-12-2017": 10288,
  "macbook-air-13-2017": 6988,
  "macbook-pro-13-4-port-2017": 14288,
  "macbook-pro-15-2017": 18888,
  "macbook-pro-13-4-port-2020": 14499,
  "macbook-pro-14-m1-max-2021": 24999,
  "macbook-pro-16-m1-max-2021": 26499,
  "macbook-pro-14-m2-max-2023": 24999,
  "macbook-pro-16-m2-max-2023": 27499,
  "macbook-pro-14-m3-max-2023": 26999,
  "macbook-pro-16-m3-max-2023": 27999,
  "macbook-pro-14-m4-max-2024": 26999,
  "macbook-pro-16-m4-2024": 19999,
};
for (const [deviceId, launchPrice] of Object.entries(referenceLaunchPriceSnapshots)) {
  const field = devicesById.get(deviceId)?.specs.launchPrice;
  assert.equal(field?.value, launchPrice, `${deviceId}.launchPrice: 第三方首发价发生回归`);
  assert.equal(field?.sourceType, "reference", `${deviceId}.launchPrice: 第三方首发价来源类型发生回归`);
}

const currentPriceSnapshots = {
  "ipad-a16-2025": 2830,
  "ipad-air-13-m4-2026": 6100,
  "ipad-air-m4-2025": 4540,
  "ipad-pro-m5-11-2025": 8590,
  "ipad-pro-m5-13-2025": 8690,
  "ipad-mini-a17-pro-2024": 4799,
  "iphone-16": 5399,
  "iphone-15": 5599,
  "iphone-16-plus": 5999,
  "iphone-17": 5380,
  "iphone-17-pro": 7270,
  "iphone-17-pro-max": 8210,
  "iphone-air": 7999,
  "iphone-17e-2026": 4499,
  "macbook-air-13-m5-2026": 8000,
  "macbook-air-15-m5-2026": 11999,
  "macbook-pro-14-m5-2025": 13200,
  "macbook-pro-14-m5-pro-2026": 19999,
  "macbook-pro-14-m5-max-2026": 33999,
  "macbook-pro-16-m5-2026": 24999,
  "macbook-pro-16-m5-max-2026": 35999,
  "macbook-neo-13-2026": 5499,
};
const jdCurrentPrices = new Set(["iphone-15"]);
const appleStoreCurrentPrices = new Set([
  "ipad-mini-a17-pro-2024",
  "iphone-16",
  "iphone-16-plus",
  "iphone-air",
  "iphone-17e-2026",
  "macbook-air-15-m5-2026",
  "macbook-pro-14-m5-pro-2026",
  "macbook-pro-14-m5-max-2026",
  "macbook-pro-16-m5-2026",
  "macbook-pro-16-m5-max-2026",
  "macbook-neo-13-2026",
]);
for (const [deviceId, price] of Object.entries(currentPriceSnapshots)) {
  if (priceObservations.current[deviceId]) continue;
  const field = devicesById.get(deviceId)?.specs.currentPrice;
  const isAppleStore = appleStoreCurrentPrices.has(deviceId);
  const isJd = jdCurrentPrices.has(deviceId);
  assert.equal(field?.value, price, `${deviceId}.currentPrice: 当前价格快照发生回归`);
  assert.equal(field?.observedAt, isJd ? "2026-08-25" : "2026-08-24", `${deviceId}.currentPrice: 采集日期发生回归`);
  assert.equal(field?.sourceType, isAppleStore ? "official" : "reference", `${deviceId}.currentPrice: 来源类型发生回归`);
  assert.equal(field?.confidence, isAppleStore ? 1 : 0.7, `${deviceId}.currentPrice: 置信度发生回归`);
  assert.equal(
    field?.sourceName,
    isAppleStore ? "Apple 中国大陆在线商店" : isJd ? "京东" : "识货",
    `${deviceId}.currentPrice: 来源发生回归`,
  );
}
for (const [deviceId, entry] of Object.entries(priceObservations.current)) {
  if (!appleDeviceIds.has(deviceId)) continue;
  const observations = Array.isArray(entry) ? entry : [entry];
  const expected = observations[0];
  const field = devicesById.get(deviceId)?.specs.currentPrice;
  assert.equal(field?.value, expected.value, `${deviceId}.currentPrice: 批量价格未同步`);
  assert.equal(field?.sourceUrl, expected.sourceUrl, `${deviceId}.currentPrice: 来源 URL 不一致`);
  assert.equal(field?.sourceName, expected.sourceName, `${deviceId}.currentPrice: 来源名称不一致`);
  assert.equal(field?.configuration, expected.configuration, `${deviceId}.currentPrice: 配置不一致`);
  assert.equal(field?.condition, expected.condition, `${deviceId}.currentPrice: 价格状态不一致`);
  assert.equal(field?.observedAt, expected.observedAt, `${deviceId}.currentPrice: 采集日期不一致`);
  for (const observation of observations) {
    assert.ok(observation.configuration, `${deviceId}.currentPrice: 多配置价格缺少配置`);
    assert.ok(observation.sourceUrl, `${deviceId}.currentPrice: 多配置价格缺少来源`);
  }
}
assert.equal(
  devices.filter((device) => hasValue(device, "currentPrice")).length,
  new Set([...Object.keys(currentPriceSnapshots), ...Object.keys(priceObservations.current).filter((deviceId) => appleDeviceIds.has(deviceId))]).size,
  "当前价格只能来自已核验静态快照",
);

const usedPriceSnapshots = {
  "macbook-pro-14-m3-2023": [7899, "九机二手良品", "2026-08-25", /二手.*8 成新.*86%-90%.*未检出维修痕迹.*底部有明显使用痕迹.*少量亮斑、亮点或坏点.*不含充电适配器和充电线.*一机一价/],
  "macbook-air-13-m4-2025": [8649, "九机二手良品", "2026-08-25", /二手.*9 成新.*100%.*未检出维修痕迹.*屏幕背面.*键盘面边框.*轻微使用痕迹.*不含充电线和充电适配器.*一机一价/],
  "macbook-air-15-m4-2025": [7899, "九机二手良品", "2026-08-25", /二手.*95 成新.*100%.*未检出维修痕迹.*屏幕背面.*底部和屏幕有细微使用痕迹.*不含充电适配器和充电线.*一机一价/],
  "macbook-air-13-m1-2020": [2709, "京东爱回收严选官方旗舰店", "2026-08-25", /二手.*8 成新.*80%-90%/],
  "macbook-air-13-m2-2022": [3979, "京东爱回收严选官方旗舰店", "2026-08-25", /二手.*8 成新.*90% 以上/],
  "macbook-air-13-m3-2024": [4799, "九机二手良品", "2026-08-25", /二手.*9 成新.*91%-95%.*未检出维修痕迹/],
  "iphone-7-plus-2016": [459, "京东 6英以下屏幕二手手机好评榜", "2026-08-25", /二手.*95 新.*已更换电池.*100%/],
  "iphone-x-2017": [808, "京东 6英以下屏幕二手手机好评榜", "2026-08-25", /二手.*95 新.*原装屏幕.*品牌电池效率 100%/],
  "iphone-xs-max-2018": [1136, "京东 6英以下屏幕二手手机好评榜", "2026-08-25", /二手.*95 新.*原装屏幕.*品牌电池效率 100%/],
  "iphone-11-2019": [873, "京东商务二手手机热卖榜", "2026-08-25", /二手.*9 成新.*品牌电池效率 100%/],
  "iphone-12": [788, "京东商务二手手机热卖榜", "2026-08-25", /二手.*9 成新.*三方屏幕.*电池效率随机/],
  "iphone-13": [1949, "京东苹果二手手机热卖榜", "2026-08-25", /二手.*99 新.*原装屏.*已更换电池.*100%/],
  "iphone-13-mini": [1239, "京东 6英以下屏幕二手手机好评榜", "2026-08-25", /二手.*官方验.*未注明具体成色与电池状态.*质检报告/],
  "iphone-13-pro": [2299, "京东二手手机好评榜", "2026-08-25", /二手.*官方验.*未注明具体成色与电池状态.*质检报告/],
  "iphone-13-pro-max": [2388, "京东 NFC 二手手机热卖榜", "2026-08-25", /二手.*95 新.*三方屏幕.*100%/],
  "iphone-14": [2449, "京东商务二手手机热卖榜", "2026-08-25", /二手.*99 新/],
  "iphone-14-pro": [3749, "京东 NFC 二手手机热卖榜", "2026-08-25", /二手.*99 新/],
  "iphone-14-pro-max": [3899, "京东 NFC 二手手机热卖榜", "2026-08-25", /二手.*99 新/],
  "iphone-15": [3299, "京东苹果二手手机热卖榜", "2026-08-24", /二手.*99 新/],
  "iphone-15-pro": [4449, "京东 NFC 二手手机热卖榜", "2026-08-25", /二手.*99 新/],
  "ipad-a16-2025": [2909, "京东 99 成新二手平板电脑榜", "2026-08-24", /二手.*99 新/],
  "ipad-air-m4-2025": [5229, "京东 99 成新二手平板电脑折扣榜", "2026-08-25", /二手准新品.*官方在保.*充电次数个位数.*基本全新/],
  "ipad-mini-a17-pro-2024": [2499, "九机二手良品", "2026-08-25", /二手.*8 成新.*100%.*未检出维修痕迹.*屏幕有明显划痕.*不含充电头和数据线.*一机一价/],
  "ipad-10th-2022": [2179, "九机二手良品", "2026-08-25", /二手.*99 成新.*91%-95%.*未检出维修痕迹.*外壳有细微划痕.*不含充电头和数据线.*一机一价/],
  "ipad-air-4th-2020": [2079, "九机二手良品", "2026-08-25", /二手.*95 成新.*91%-95%.*未检出维修痕迹.*屏幕有细微老化、色差或透图.*不含充电头和数据线.*一机一价/],
  "ipad-air-m1-2022": [2299, "九机二手良品", "2026-08-25", /二手.*95 成新.*91%-95%.*未检出维修痕迹.*屏幕有轻微划痕.*不含充电头和数据线.*一机一价/],
  "ipad-mini-6th-2021": [2109, "九机二手良品", "2026-08-25", /二手.*95 成新.*91%-95%.*未检出维修痕迹.*屏幕有细微老化、色差或透图.*不含充电头和数据线.*一机一价/],
  "ipad-pro-11-1st-2018": [2449, "九机二手良品", "2026-08-25", /二手.*8 成新.*低于 80%.*未检出维修痕迹.*明显磕碰或掉漆.*前摄有少量灰点.*一机一价/],
  "ipad-pro-11-2nd-2020": [2599, "九机二手良品", "2026-08-25", /二手.*95 成新.*86%-90%.*未检出维修痕迹.*屏幕有细微划痕.*一机一价/],
  "ipad-pro-m5-11-2025": [8089, "京东 99 成新二手平板电脑榜", "2026-08-24", /二手.*99 新/],
};
for (const [deviceId, [price, sourceName, observedAt, conditionPattern]] of Object.entries(usedPriceSnapshots)) {
  if (priceObservations.used[deviceId]) continue;
  const field = devicesById.get(deviceId)?.specs.usedPrice;
  assert.equal(field?.value, price, `${deviceId}.usedPrice: 二手价格快照发生回归`);
  assert.equal(field?.sourceType, "reference", `${deviceId}.usedPrice: 来源类型发生回归`);
  assert.equal(field?.confidence, 0.7, `${deviceId}.usedPrice: 置信度发生回归`);
  assert.equal(field?.sourceName, sourceName, `${deviceId}.usedPrice: 来源发生回归`);
  assert.equal(field?.observedAt, observedAt, `${deviceId}.usedPrice: 采集日期发生回归`);
  assert.match(field?.condition ?? "", conditionPattern, `${deviceId}.usedPrice: 成色发生回归`);
}
for (const [deviceId, entry] of Object.entries(priceObservations.used)) {
  if (!appleDeviceIds.has(deviceId)) continue;
  const observations = Array.isArray(entry) ? entry : [entry];
  const expected = observations[0];
  const field = devicesById.get(deviceId)?.specs.usedPrice;
  assert.equal(field?.value, expected.value, `${deviceId}.usedPrice: 批量价格未同步`);
  assert.equal(field?.sourceUrl, expected.sourceUrl, `${deviceId}.usedPrice: 来源 URL 不一致`);
  assert.equal(field?.sourceName, expected.sourceName, `${deviceId}.usedPrice: 来源名称不一致`);
  assert.equal(field?.configuration, expected.configuration, `${deviceId}.usedPrice: 配置不一致`);
  assert.equal(field?.condition, expected.condition, `${deviceId}.usedPrice: 成色不一致`);
  assert.equal(field?.observedAt, expected.observedAt, `${deviceId}.usedPrice: 采集日期不一致`);
}
assert.equal(
  devices.filter((device) => hasValue(device, "usedPrice")).length,
  new Set([...Object.keys(usedPriceSnapshots), ...Object.keys(priceObservations.used).filter((deviceId) => appleDeviceIds.has(deviceId))]).size,
  "二手价格只能来自已核验静态快照",
);
const expectedReferencePriceCount = [
  { ...Object.fromEntries(Object.keys(currentPriceSnapshots).map((id) => [id, { sourceType: appleStoreCurrentPrices.has(id) ? "official" : "reference" }])), ...priceObservations.current },
  { ...Object.fromEntries(Object.keys(usedPriceSnapshots).map((id) => [id, { sourceType: "reference" }])), ...priceObservations.used },
].flatMap(Object.entries).filter(([id, entry]) => appleDeviceIds.has(id) && [entry].flat()[0].sourceType !== "official").length;
assert.equal(sourceAudit.reference, referenceMemoryDevices.length + Object.keys(referenceLaunchPriceSnapshots).length + expectedReferencePriceCount,
  "第三方内存与价格字段数量发生变化；新旧同设备价格不能重复计数");

const splitMacBookSpecs = {
  "macbook-pro-14-m4-pro-2024": ["Apple M4 Pro 芯片", "24GB / 48GB", 16999],
  "macbook-pro-14-m4-max-2024": ["Apple M4 Max 芯片", "36GB / 48GB / 64GB / 128GB", 26999],
  "macbook-pro-16-m2-2023": ["Apple M2 Pro 芯片", "16GB / 32GB", 19999],
  "macbook-pro-16-m2-max-2023": ["Apple M2 Max 芯片", "32GB / 64GB / 96GB", 27499],
  "macbook-pro-16-m4-2024": ["Apple M4 Pro 芯片", "24GB / 48GB", 19999],
  "macbook-pro-16-m4-max-2024": ["Apple M4 Max 芯片", "36GB / 48GB / 64GB / 128GB", 27999],
  "macbook-pro-14-m5-pro-2026": ["Apple M5 Pro 芯片", "24GB / 48GB / 64GB", 17999],
  "macbook-pro-14-m5-max-2026": ["Apple M5 Max 芯片", "36GB / 48GB / 64GB / 128GB", 29999],
  "macbook-pro-16-m5-2026": ["Apple M5 Pro 芯片", "24GB / 48GB / 64GB", 21999],
  "macbook-pro-16-m5-max-2026": ["Apple M5 Max 芯片", "36GB / 48GB / 64GB / 128GB", 31999],
};
for (const [deviceId, [chip, memory, launchPrice]] of Object.entries(splitMacBookSpecs)) {
  const device = devicesById.get(deviceId);
  assert.equal(device.specs.chip?.value, chip, `${deviceId}.chip: 芯片档位发生回归`);
  assert.equal(device.specs.memory?.value, memory, `${deviceId}.memory: 内存配置发生回归`);
  assert.equal(device.specs.launchPrice?.value ?? null, launchPrice, `${deviceId}.launchPrice: 首发价发生回归`);
}

const recalculatedUpgradeScores = {
  "macbook-air-13-m4-2025": 4,
  "iphone-14": 5,
  "iphone-14-pro": 9,
  "ipad-air-m3-2025": 3,
  "ipad-pro-m4-11-2024": 8,
  "ipad-pro-m4-13-2024": 8,
  "macbook-air-15-m4-2025": 4,
  "macbook-pro-14-m5-pro-2026": 3,
  "macbook-pro-14-m5-max-2026": 3,
  "macbook-pro-16-m5-2026": 3,
  "macbook-pro-16-m5-max-2026": 3,
};
for (const [deviceId, score] of Object.entries(recalculatedUpgradeScores)) {
  const magnitude = devicesById.get(deviceId).computed.generationUpgradeMagnitude;
  assert.equal(magnitude.value, score, `${deviceId}: 代际升级幅度发生回归`);
  assert.ok(magnitude.comparedTo, `${deviceId}: 重算记录缺少直接前代`);
  assert.equal(magnitude.confidence, 0.9, `${deviceId}: 重算记录 confidence 非 0.9`);
}

// 这些值曾因共享产品页抓取而串到相邻型号，固定回归断言可阻止同类错误重新进入比较结果。
const correctedSpecs = {
  "ipad-pro-11-m1-2021": {
    memory: "8GB / 16GB",
  },
  "ipad-pro-12-9-m1-2021": {
    memory: "8GB / 16GB",
  },
  "ipad-pro-m2-2022": {
    memory: "8GB / 16GB",
  },
  "ipad-pro-m2-13-2022": {
    memory: "8GB / 16GB",
  },
  "macbook-air-13-2018": {
    storage: "128GB / 256GB / 512GB / 1.5TB",
  },
  "ipad-air-m2-2024": {
    screenSize: 10.86,
  },
  "ipad-air-m3-2025": {
    screenSize: 10.86,
  },
  "ipad-pro-m4-11-2024": {
    screenSize: 11.1,
  },
  "ipad-pro-m4-13-2024": {
    screenSize: 13,
  },
  "ipad-pro-m5-11-2025": {
    screenSize: 11.1,
  },
  "ipad-pro-m5-13-2025": {
    screenSize: 13,
  },
  "iphone-16-plus": {
    launchPrice: 6999,
    weight: 199,
    dimensions: "160.9 x 77.8 x 7.8 毫米",
    screenSize: 6.7,
    resolution: "2796 x 1290 像素分辨率，460 ppi",
    wifi: "802.11be 无线局域网，具备 2x2 MIMO 技术",
    ultraWide: "1200 万像素超广角：13 毫米焦距，ƒ/2.2 光圈和 120° 视角，100% Focus Pixels",
  },
  "iphone-16e-2025": {
    launchPrice: 4499,
    weight: 167,
    dimensions: "146.7 x 71.5 x 7.8 毫米",
    resolution: "2532 x 1170 像素分辨率，460 ppi",
    wifi: "802.11ax 无线局域网，具备 2x2 MIMO 技术",
    bluetooth: "蓝牙 5.3",
  },
  "iphone-17-pro-max": {
    launchPrice: 9999,
    weight: 231,
    dimensions: "163.4 x 78 x 8.75 毫米",
  },
  "iphone-14-plus": {
    launchPrice: 6999,
  },
  "iphone-14-pro-max": {
    launchPrice: 8999,
  },
  "iphone-15-plus": {
    launchPrice: 6999,
  },
  "iphone-se-2-2020": {
    launchPrice: 3299,
  },
  "iphone-se-3-2022": {
    launchPrice: 3499,
  },
};
for (const [deviceId, fields] of Object.entries(correctedSpecs)) {
  const device = devicesById.get(deviceId);
  for (const [fieldName, expected] of Object.entries(fields)) {
    assert.deepEqual(device.specs[fieldName]?.value, expected, `${deviceId}.${fieldName}: 已核验字段发生回归`);
  }
}
assert.equal(devicesById.get("iphone-16e-2025").specs.hasMagSafe, undefined, "中文官网未明确声明的否定项不应推断补值");
assert.equal(devicesById.get("iphone-15").specs.refreshRate, undefined, "中文官网未明确声明的 60Hz 不应推断补值");

const expandedIPhoneLaunchPrices = {
  "iphone-7-2016": 5388,
  "iphone-7-plus-2016": 6388,
  "iphone-se-1-2016": 3288,
  "iphone-8-2017": 5888,
  "iphone-8-plus-2017": 6688,
  "iphone-x-2017": 8388,
  "iphone-xr-2018": 6499,
  "iphone-xs-2018": 8699,
  "iphone-xs-max-2018": 9599,
  "iphone-11-2019": 5499,
  "iphone-11-pro-2019": 8699,
  "iphone-11-pro-max-2019": 9599,
  "iphone-17e-2026": 4499,
};
for (const [deviceId, launchPrice] of Object.entries(expandedIPhoneLaunchPrices)) {
  assert.equal(devicesById.get(deviceId)?.specs.launchPrice?.value, launchPrice, `${deviceId}.launchPrice: 首发价发生回归`);
}

console.log("appleCoverage", JSON.stringify(coverage));
console.log("crossBrandCoverage", JSON.stringify(crossBrandCoverage));
console.log("sourceAudit", JSON.stringify(sourceAudit));
console.log("needsReview", JSON.stringify(allNeedsReview));
console.log(`device data quality audit passed: ${allDevices.length} devices, ${allDevices.flatMap((device) => Object.values(device.specs ?? {})).length} spec fields`);
