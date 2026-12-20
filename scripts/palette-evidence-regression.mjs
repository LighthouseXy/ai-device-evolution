import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { loadTsModule } from './lib/load-ts-module.mjs';
const read = p => JSON.parse(fs.readFileSync(p));
const proposal = read('docs/research/samsung-phase2-20261019/proposed-palette-updates.json');
const db = read('src/data/devices-db.json').devices;
const sources = read('src/data/device-sources.json').devices;
const { getDeviceImageGallery } = loadTsModule('@/lib/device-images');
const rows = proposal.proposals.map(p => ({ id: p.actualId, field: p.newColorsField }));
const huawei = read('docs/research/huawei-honor-stage4-20261019/applied-palette-ledger.json');
rows.push({ id: huawei.modelId, field: huawei.newField });
assert.equal(rows.length, 15);
for (const { id, field } of rows) {
  const device = db.find(d => d.id === id);
  assert.deepEqual(device.specs.colors.value, field.value);
  assert.equal(device.specs.colors.fetchedAt, undefined, '不以复核日期冒充真实抓取日期');
  assert.equal(device.specs.colors.sourceSnapshotHash, field.sourceSnapshotHash);
  const bytes = fs.readFileSync(field.paletteEvidence.snapshotFile);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), field.sourceSnapshotHash);
  assert.equal(field.paletteEvidence.verifiedAt, field.verifiedAt);
  const source = sources.find(s => s.id === id);
  assert.deepEqual(source.colorNames, field.value);
  assert.ok([source.officialSpecUrl, ...(source.referenceUrls ?? [])].includes(field.sourceUrl));
  if (id.startsWith('samsung')) {
    const p = proposal.proposals.find(p => p.actualId === id);
    for (const e of p.officialRawEvidence) {
      const raw = fs.readFileSync('docs/research/samsung-phase2-20261019/' + e.sourceFile);
      assert.equal(createHash('sha256').update(raw).digest('hex'), e.sourceSnapshotHash);
      assert.ok(raw.toString().includes(e.anchor));
      assert.ok(raw.toString().replace(/\r\n/g, '\n').includes(e.officialRawText.replace(/\r\n/g, '\n')));
    }
  } else {
    const html = bytes.toString();
    assert.ok(html.includes('第三代') && html.includes('T93B'));
    for (const c of field.value) assert.ok(html.includes(`alt="${c}"`));
  }
  const gallery = getDeviceImageGallery(id);
  for (const c of field.value) assert.ok(gallery.colors.some(row => row.name === c || row.name.endsWith(` · ${c}`)), `${id}/${c}`);
}
for (const year of [2024, 2025]) assert.equal(db.find(d => d.id === `huawei-matepad-air-12-${year}`)?.specs.colors, undefined);
const stored = read('src/data/device-image-galleries.json');
const applied = read('docs/research/full-image-integration-20261019/palette-application-ledger.json');
const assets = gallery => (gallery?.colors ?? []).flatMap(c => [c.image, ...Object.values(c.views ?? {})].filter(Boolean).map(image => [c.name, image.url]));
for (const p of applied.records) assert.deepEqual(assets(stored[p.modelId]), assets(p.oldGallery), 'palette metadata must not adopt latent image candidates');
const apple = read('docs/research/apple-palette-region-20261019/proposed-palette-updates.json');
assert.equal(apple.proposedPaletteUpdates.length, 40);
assert.ok(apple.proposedPaletteUpdates.every(p => p.publishAllowed === false));
console.log('palette evidence passed: 15 exact records / raw source hashes and excerpts / registered sources / runtime named slots; no fabricated fetch dates; Huawei older generations and Apple version holds preserved');
