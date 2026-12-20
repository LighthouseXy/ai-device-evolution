import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { applyExistingImageViewReview, readReviewedOppoWatchPalette } from './lib/device-images.mjs';
import { readOppoShopData } from './lib/android-official-specs.mjs';
import { loadTsModule } from './lib/load-ts-module.mjs';
const read = p => JSON.parse(fs.readFileSync(p, 'utf8'));
const root = 'docs/research/image-corrections-20261019/';
const ledger = read(root + 'correction-ledger.json');
const manifest = read(root + 'correction-plan.json');
const puraHtml = fs.readFileSync(root + 'evidence/pura80-pro-plus-specs.html', 'utf8');
assert.equal(createHash('sha256').update(puraHtml).digest('hex'), manifest.immediateMetadataUpdates[0].evidence.sourcePageSha256);
for (const [color, suffix] of [['釉红', 'red'], ['釉青', 'green']]) {
  assert.ok(puraHtml.includes(`src="/content/dam/huawei-cbg-site/cn/mkt/pdp/phones/pura80-pro-plus/specs/glaze-${suffix}.png" alt="${color}"`));
}
const honorHtml = fs.readFileSync(root + 'evidence/honor-watch-5-pro.html', 'utf8');
assert.equal(createHash('sha256').update(honorHtml).digest('hex'), manifest.strongBindingCorrections[0].evidence.sha256);
assert.ok(honorHtml.includes('alt="探秘家 eSIM 版 1"'));
const galleries = read('src/data/device-image-galleries.json');
const reviews = read('scripts/fixtures/reviewed-existing-image-views.json').reviews;
const { getDeviceImageGallery } = loadTsModule('@/lib/device-images');
assert.equal(ledger.metadata.length, 3);
assert.equal(ledger.newImagesAdopted, 0);
for (const row of ledger.metadata) {
  const photo = galleries[row.modelId].colors.find(c => c.name === row.color).image;
  assert.deepEqual(photo, { ...row.oldImage, ...row.newMetadata }, '只修改已批准视角/地区字段');
  assert.equal(photo.licenseStatus, 'unknown');
  assert.equal(photo.views, undefined);
  assert.deepEqual(applyExistingImageViewReview(row.oldImage, row.modelId, row.color, reviews), photo);
  for (const key of ['url', 'modelName', 'sourceUrl', 'sourceSnapshotHash']) {
    const wrong = { ...row.oldImage, [key]: 'wrong' };
    assert.equal(applyExistingImageViewReview(wrong, row.modelId, row.color, reviews), wrong);
  }
}
assert.equal(galleries['huawei-watch-6-42-2026'].colors[0].image.region, undefined);
const honor = ledger.quarantined.find(x => x.id === 'honor-5pro-green-binding');
assert.deepEqual(honor.oldEntry, { name: '探秘家(绿色）' });
assert.ok(!galleries[honor.modelId].colors.some(c => c.name === honor.oldEntry.name));
const oppo = ledger.quarantined.find(x => x.id === 'oppo-mini-bluetooth-palette');
const db = read('src/data/devices-db.json').devices;
const sources = read('src/data/device-sources.json').devices;
const device = db.find(d => d.id === oppo.modelId);
assert.deepEqual(device.specs.colors, oppo.newColorsField);
assert.deepEqual(galleries[oppo.modelId].colors.map(c => c.name), ['星光银']);
assert.ok(getDeviceImageGallery(oppo.modelId).colors.every(c => !/^蓝牙版.*(摩卡棕|高光金)/.test(c.name)));
const review = sources.find(s => s.id === oppo.modelId).colorVersionVerification;
const html = fs.readFileSync(root + 'evidence/oppo-39844.html', 'utf8');
assert.equal(createHash('sha256').update(html).digest('hex'), review.sourceSnapshotHash);
assert.deepEqual(readReviewedOppoWatchPalette(html, review), ['星光银']);
assert.deepEqual(readOppoShopData(html).attributes.skuItems, read(root + 'evidence/mini-data.json').data[0].resData.attributes.skuItems);
for (const key of ['targetId', 'sourceUrl', 'reader', 'rawText']) assert.throws(() => readReviewedOppoWatchPalette(html, { ...review, [key]: 'wrong' }));
assert.throws(() => readReviewedOppoWatchPalette(html, { ...review, allowedColors: ['星光银', '高光金'] }));
assert.throws(() => readReviewedOppoWatchPalette(html.replaceAll('39844', '39841'), review));
assert.throws(() => readReviewedOppoWatchPalette(html.replaceAll('eSIM版', '蓝牙版'), review));
assert.ok(!galleries['vivo-x100-2023'].colors.some(c => c.name === 'LPDDR5T限量款'));
assert.ok(!galleries['vivo-pad5e-2025'].colors.some(c => c.name === '柔光版'));
assert.equal(ledger.quarantined.reduce((n, x) => n + x.oldGalleryColors.filter(c => !galleries[x.modelId].colors.some(current => current.name === c.name)).length, 0), 3);
console.log('next image corrections passed: 3 exact metadata bindings; 3 quarantined unillustrated slots; official SKU replay and wrong model/color/source/version negatives; legacy split slots not recreated');
