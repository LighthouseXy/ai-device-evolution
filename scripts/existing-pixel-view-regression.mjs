import fs from 'node:fs';
import assert from 'node:assert/strict';
import { applyExistingImageViewReview, applyReviewedImageRegion } from './lib/device-images.mjs';
import { loadTsModule } from './lib/load-ts-module.mjs';
import { imageBeforeValidationBatch } from './lib/validated-local-image.mjs';
const read = path => JSON.parse(fs.readFileSync(path));
const ledgers = ['docs/research/oppo-vivo-stage2-20261019/applied-existing-view-ledger.json',
  'docs/research/apple-default-view-20261019/applied-existing-view-ledger.json',
  'docs/research/huawei-honor-stage3-20261019/applied-existing-view-ledger.json',
  'docs/research/samsung-existing-views-20261019/applied-existing-view-ledger.json'].map(read);
const ledger = { reviews: ledgers.flatMap(row => row.reviews) };
const reviews = read('scripts/fixtures/reviewed-existing-image-views.json').reviews;
const regionReviews = read('scripts/fixtures/reviewed-image-regions.json').reviews;
const galleries = read('src/data/device-image-galleries.json');
const primary = read('src/data/device-images.json');
const scopeRules = read('docs/research/image-scope8-20261021/application-ledger.json').appendedRenderRules;
const { getDeviceDisplayGallery } = loadTsModule('@/lib/device-display-images');
const { getDeviceImageGallery } = loadTsModule('@/lib/device-images');
assert.equal(ledger.reviews.length, 391);
assert.equal(new Set(ledger.reviews.map(r => JSON.stringify([r.modelId, r.color, r.imageUrl]))).size, 391);
for (const r of ledger.reviews) {
  const active = r.target === 'primary' ? primary[r.modelId] : galleries[r.modelId].colors.find(c => c.name === r.color).image;
  const current = r.target === 'primary' ? imageBeforeValidationBatch(r.modelId, active) : active;
  const reviewedView = { ...r.oldImage, viewScope: r.viewScope, viewEvidence: {
    imageSha256: r.imageSHA256, visualView: r.visualView, libraryFileId: r.libraryFileId, ...(typeof r.unoccluded === 'boolean' ? { unoccluded: r.unoccluded } : {})
  } };
  const expected = r.target === 'primary' ? reviewedView : applyReviewedImageRegion(reviewedView, r.modelId, r.color, regionReviews);
  assert.deepEqual(current, expected);
  assert.notEqual(current.viewScope, 'front_back');
  assert.equal(current.sourceSnapshotHash, r.oldImage.sourceSnapshotHash);
  assert.equal(current.region, expected.region);
  assert.equal(current.licenseStatus, r.oldImage.licenseStatus);
  const scoped = scopeRules.find(rule => rule.modelId === r.modelId && rule.originalUrl === current.url && rule.color === r.color);
  if (scoped) {
    assert.equal(getDeviceImageGallery(r.auditModelId).colors.find(c => c.name === r.auditColor).image, undefined);
    assert.ok(getDeviceDisplayGallery(r.auditModelId).modelReferences.some(photo => photo.url === current.url && photo.referenceOnly && !photo.viewScope), '历史视角回放保留，尺寸模糊素材只作为范围明确的参考');
  } else if (active?.url !== current.url) assert.ok(getDeviceImageGallery(r.auditModelId).colors.some(c => c.image?.url === active?.url), '新核验主图保留可访问；旧视角只回放对应的原始素材');
  else assert.equal(getDeviceImageGallery(r.auditModelId).colors.find(c => c.name === r.auditColor).image.viewScope, r.viewScope);
  assert.deepEqual(applyExistingImageViewReview(r.oldImage, r.modelId, r.color, reviews), reviewedView);
  for (const key of ['url', 'modelName', 'sourceUrl', 'sourceSnapshotHash']) {
    const wrong = { ...r.oldImage, [key]: 'wrong' };
    assert.equal(applyExistingImageViewReview(wrong, r.modelId, r.color, reviews), wrong);
  }
  assert.equal(applyExistingImageViewReview(r.oldImage, 'wrong-model', r.color, reviews), r.oldImage);
  assert.equal(applyExistingImageViewReview(r.oldImage, r.modelId, 'wrong-color', reviews), r.oldImage);
}
assert.equal(ledger.reviews.filter(r => r.viewScope === 'detail').length, 9);
assert.equal(ledger.reviews.filter(r => r.viewScope === 'back').length, 76);
assert.equal(ledger.reviews.filter(r => r.viewScope === 'top').length, 9);
console.log('existing pixel view review passed: 391 exact assets with exact primary references and nine laptop top views; strict edition mapping; no URL/region/rights upgrade; cropped views remain detail; mismatch negatives');
