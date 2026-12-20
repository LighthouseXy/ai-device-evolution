import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { applyDelta17Fields } from "./brand-delta17-fields.mjs";

const read = path => JSON.parse(fs.readFileSync(path, "utf8"));
const fixture = read("scripts/fixtures/brand-delta17-field-evidence.json");
const normalize = label => label.normalize("NFKC").replace(/\s/g, "");
const brandSet = new Set(["Google", "Sony", "Meizu", "Smartisan"]);

// The 17-model supplement records structured quotations and explicitly unresolved configurations.
export function expansionEvidence(devices, sources) {
  const byId = new Map(devices.map(device => [device.id, device]));
  const expected = new Map();
  if (fixture.scope.device_ids.every(id => byId.has(id))) {
    const records = fixture.scope.device_ids.map(id => {
      const { memory, storage } = byId.get(id).specs;
      return { device: { id, specs: { memory, storage } }, source: { fieldGaps: [], referenceUrls: [] } };
    });
    applyDelta17Fields(records, fixture);
    for (const {device, source} of records) {
      const fields = Object.fromEntries(Object.entries(device.specs).filter(([key]) => !["memory", "storage"].includes(key)));
      expected.set(device.id, { fields, source });
    }
  }

  return (device, key, field) => {
    if (!brandSet.has(device.brand) || field?.evidenceKind !== "summary") return false;
    const registry = sources.get(device.id);
    assert.ok(registry && field.summaryText && !field.rawText);
    const urls = new Set(registry.referenceUrls);
    assert.ok(urls.has(field.sourceUrl), device.id);
    if (key === "colors") {
      const entries = registry.colorEvidence;
      assert.ok(Array.isArray(entries) && entries.length > 0, device.id);
      assert.deepEqual(entries.map(entry => entry.color), field.value);
      assert.equal(new Set(field.value).size, entries.length);
      const pages = new Set();
      for (const entry of entries) {
        assert.ok(entry.color.trim() && entry.sources.length);
        for (const row of entry.sources) {
          assert.equal(row.device_id, device.id);
          assert.equal(normalize(row.model), normalize(device.modelName));
          const page = row.source_url || row.color_evidence_page || row.evidence_source_page || row.color_evidence_source_page;
          assert.ok(urls.has(page) && URL.canParse(page) && new URL(page).protocol === "https:", device.id);
          pages.add(page);
        }
      }
      assert.ok(pages.has(field.sourceUrl));
    } else {
      const record = expected.get(device.id);
      assert.ok(record?.fields[key], device.id + "." + key);
      assert.deepEqual(field, record.fields[key]);
      assert.equal(registry.fieldEvidenceLibraryId, record.source.fieldEvidenceLibraryId);
      if (key === "launchPrice") assert.deepEqual(registry.launchPriceEvidence, record.source.launchPriceEvidence);
    }
    return true;
  };
}

const colorKey = (id, color) => JSON.stringify([id, color]);
let imageLedgers;
function readImageLedgers() {
  if (imageLedgers) return imageLedgers;
  const root = "docs/research/brand-expansion-20261022";
  const primary = new Map(fs.readdirSync(root).filter(name => /^image-ledger-.*\.json$/.test(name))
    .flatMap(name => read(root + "/" + name).rows).map(row => [row.deviceId, row]));
  const colors = new Map(read("docs/research/brand-color-tls-retry-20261023/adopted-color-baseline-476.json")
    .map(row => [colorKey(row.device_id, row.color), row]));
  assert.equal(primary.size, 146);
  assert.equal(colors.size, 476);
  imageLedgers = { primary, colors };
  return imageLedgers;
}

export const isExpansionImage = image => /^\/images\/researched\/brand-(?:expansion-20261022|color-20261023)\//.test(image.url);

export function assertExpansionImage(id, image, color) {
  const { primary, colors } = readImageLedgers();
  const record = color === undefined ? primary.get(id) : colors.get(colorKey(id, color));
  assert.ok(record, id + " 缺少型号或配色图片登记");
  assert.match(image.url, /^\/images\/researched\/brand-(?:expansion-20261022|color-20261023)\/[a-f0-9]{64}\.(?:jpg|png|webp)$/);
  assert.equal(record.localPath, "public" + image.url);
  assert.equal(image.url.split("/").at(-1).split(".")[0], record.sha256);
  assert.equal(createHash("sha256").update(fs.readFileSync(record.localPath)).digest("hex"), record.sha256);
  assert.ok(image.alt && image.usageBoundary && Number.isFinite(Date.parse(image.verifiedAt)));
  assert.equal(image.licenseStatus, "unknown");
  if (color === undefined) {
    assert.deepEqual(image, record.image);
  } else {
    assert.equal(image.name, color);
    assert.equal(image.modelName, record.model);
    assert.equal(image.sourceUrl, record.sourceUrl);
    assert.equal(image.linkedFromUrl, record.sourceUrl);
    assert.equal(image.region, record.region);
    assert.equal(image.licenseStatus, record.licenseStatus);
  }
}
