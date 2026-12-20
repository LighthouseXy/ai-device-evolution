import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { getSourceSnapshot } from './lib/source-snapshot.mjs';
import { loadTsModule } from './lib/load-ts-module.mjs';
import { applyReviewedImageRegion, applyExistingImageViewReview, readOfficialColorGallery, readReviewedAppleColorImages, readReviewedProductImage, readReviewedSamsungWatchColors, readReviewedVivoImageRegion } from './lib/device-images.mjs';
const read = async p => JSON.parse(await fs.readFile(p, 'utf8'));
const reviews = (await read('scripts/fixtures/reviewed-image-regions.json')).reviews;
const viewReviews = (await read('scripts/fixtures/reviewed-existing-image-views.json')).reviews;
const sources = (await read('src/data/device-sources.json')).devices;
const db = (await read('src/data/devices-db.json')).devices;
const galleries = await read('src/data/device-image-galleries.json');
const watchReviews = await read('scripts/fixtures/reviewed-samsung-watch-colors.json');
const colorReviews = await read('scripts/fixtures/reviewed-color-views.json');
const ledger = await read('docs/research/full-image-execution-20261019/region-correction-ledger.json');
const { getDeviceImageGallery } = loadTsModule('@/lib/device-images');
assert.equal(new Set(reviews.map(r => JSON.stringify([r.modelId, r.color, r.imageUrl]))).size, reviews.length);
for (const proof of reviews) {
  const photo = galleries[proof.modelId].colors.find(c => c.name === proof.color).image;
  const old = ledger.oldValues.find(r => r.modelId === proof.modelId && r.color === proof.color).oldImage;
  const vivo = proof.proofType === 'vivo_cn_runtime_region_named_asset';
  const oppo = proof.proofType === 'oppo_cn_reviewed_asset';
  const reviewedRegion = applyReviewedImageRegion(old, proof.modelId, proof.color, [proof]);
  assert.deepEqual(photo, applyExistingImageViewReview(reviewedRegion, proof.modelId, proof.color, viewReviews));
  assert.equal(photo.licenseStatus, old.licenseStatus);
  assert.ok(getDeviceImageGallery(proof.modelId).colors.some(color => color.image?.url === proof.imageUrl && color.image.region === 'cn'
    && (color.name === proof.color || color.name.endsWith(` · ${proof.color}`))), '型号版本聚合后的展示仍保留准确配色地区登记');
  const page = oppo ? null : vivo ? { html: await fs.readFile(proof.proofSnapshotFile, 'utf8') } : await getSourceSnapshot(proof.sourceUrl, { offline: true });
  if (oppo) {
    assert.equal(reviewedRegion.region, 'cn');
    assert.equal(reviewedRegion.sourceSnapshotHash, old.sourceSnapshotHash);
  } else if (vivo) {
    const device = db.find(d => d.id === proof.modelId);
    assert.equal(old.sourceSnapshotHash, proof.originalImageSourceSnapshotHash);
    assert.equal(readReviewedVivoImageRegion(page.html, device, proof), 'cn');
    for (const override of [{ imageUrl: 'https://wrong.test/img.png' }, { modelName: 'vivo Other' }, { color: 'wrong-color' },
      { proofSourceSnapshotHash: '0'.repeat(64) }, { exactAssetColorTags: [] }]) {
      assert.throws(() => readReviewedVivoImageRegion(page.html, device, { ...proof, ...override }));
    }
    const raw = page.html.match(/<script\b[^>]*\bid="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)[1];
    const data = JSON.parse(raw);
    for (const value of data) if (value && !Array.isArray(value) && Object.hasOwn(value, 'regionCode')) data[value.regionCode] = 'us';
    const wrongRegionHtml = page.html.replace(raw, JSON.stringify(data));
    assert.throws(() => readReviewedVivoImageRegion(wrongRegionHtml, device, { ...proof, proofSourceSnapshotHash: createHash('sha256').update(wrongRegionHtml).digest('hex') }));
  } else if (proof.proofType === 'samsung_cn_watch_sku') {
    assert.ok(readReviewedSamsungWatchColors(page.html, db.find(d => d.id === proof.modelId), watchReviews[proof.modelId]).some(c => c.name === proof.color && c.url === proof.imageUrl));
  } else if (proof.proofType === 'huawei_cn_specs_named_asset') {
    assert.ok(page.html.includes(proof.sourceModelAnchor));
    assert.ok(readOfficialColorGallery(page.html, db.find(d => d.id === proof.modelId), proof.sourceUrl).colors.some(c => c.name === proof.color && c.url === proof.imageUrl));
  } else if (proof.proofType === 'apple_cn_selection_sku') {
    const originalReview = colorReviews[proof.modelId];
    assert.ok(readReviewedAppleColorImages(page.html, db.find(d => d.id === proof.modelId), originalReview).some(c => c.name === proof.color && c.url === proof.imageUrl));
    const script = [...page.html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).find(s => s.includes('window.PRODUCT_SELECTION_BOOTSTRAP ='));
    const data = JSON.parse(script.split('productSelectionData:')[1].trim().replace(/\s*}\s*;?\s*$/, ''));
    const products = data.products.filter(p => p.imageKey === proof.imageName);
    assert.deepEqual(products.map(p => p.partNumber).sort(), proof.skus);
    assert.ok(products.every(p => p.dimensionColor === proof.dimensionColor && /CH\/A$/.test(p.partNumber) && data.displayValues.dimensionColor[p.dimensionColor].value === proof.color));
  } else {
    const candidate = sources.find(s => s.id === proof.modelId).colorImageCandidates.find(c => c.color === proof.color && c.url === proof.imageUrl);
    assert.ok(candidate?.samsungSingleSkuBinding || candidate?.samsungBuyingOptionBinding || candidate?.honorShopSkuBinding);
    assert.equal(readReviewedProductImage(page.html, db.find(d => d.id === proof.modelId), candidate).url, proof.imageUrl);
    for (const resource of candidate.resourceChain ?? []) {
      const linked = await getSourceSnapshot(resource.sourceUrl, { offline: true });
      assert.equal(linked.sha256, resource.sourceSnapshotHash);
      for (const anchor of resource.anchors) assert.ok(linked.html.includes(anchor));
    }
  }
  if (!vivo && !oppo) {
    assert.equal(page.sha256, proof.sourceSnapshotHash);
    for (const anchor of proof.siteCodeEvidence) assert.ok(page.html.includes(anchor));
  }
  assert.deepEqual(applyReviewedImageRegion(old, proof.modelId, proof.color, reviews), reviewedRegion);
  for (const key of ['url', 'modelName', 'sourceUrl', 'sourceSnapshotHash']) {
    const wrong = { ...old, [key]: 'wrong' };
    assert.equal(applyReviewedImageRegion(wrong, proof.modelId, proof.color, reviews), wrong);
  }
  assert.equal(applyReviewedImageRegion(old, 'wrong-model', proof.color, reviews), old);
  assert.equal(applyReviewedImageRegion(old, proof.modelId, 'wrong-color', reviews), old);
  assert.throws(() => applyReviewedImageRegion({ ...old, region: 'global' }, proof.modelId, proof.color, reviews));
  const invalid = oppo ? { ...proof, market: 'us' } : vivo ? { ...proof, regionCodes: ['us'] } : proof.proofType === 'huawei_cn_specs_named_asset'
    ? { ...proof, siteCodeEvidence: ['countryCode:US'] } : { ...proof, sku: 'wrong-sku' };
  assert.throws(() => applyReviewedImageRegion(old, proof.modelId, proof.color, [invalid]));
}
console.log(`image region review passed: ${reviews.length} exact existing assets, original China-site SKU/named-asset replay, no asset/license/view change, model/color/source/hash/global-region negatives`);
