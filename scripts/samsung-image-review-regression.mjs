import assert from 'node:assert/strict';
import fs from 'node:fs';
import { applyExistingImageViewReview } from './lib/device-images.mjs';
import { loadTsModule } from './lib/load-ts-module.mjs';
const reviews = JSON.parse(fs.readFileSync('scripts/fixtures/reviewed-existing-image-views.json')).reviews.filter(row => row.modelId.startsWith('samsung-') && !row.pixelEvidence);
const galleries = JSON.parse(fs.readFileSync('src/data/device-image-galleries.json'));
const { selectedDevicePhoto, reviewedDeviceViews } = loadTsModule('@/lib/device-image-view');
assert.equal(reviews.length, 12);
for (const review of reviews) {
  const color = galleries[review.modelId].colors.find(color => color.name === review.color);
  const photo = color.image;
  assert.equal(photo.url, review.imageUrl);
  assert.equal(photo.viewScope, review.viewScope);
  assert.equal(photo.note, review.note);
  assert.notEqual(photo.region, 'cn', '像素复核不能提升地区');
  assert.equal(photo.licenseStatus, 'unknown');
  assert.equal(selectedDevicePhoto(color), photo);
  assert.deepEqual(reviewedDeviceViews(color), {}, '旧单图不能冒充精确SKU独立视角');
  assert.deepEqual(applyExistingImageViewReview(photo, review.modelId, review.color, reviews), photo);
  for (const key of ['url', 'modelName', 'sourceUrl', 'sourceSnapshotHash']) {
    const wrong = { ...photo, [key]: 'wrong' };
    assert.equal(applyExistingImageViewReview(wrong, review.modelId, review.color, reviews), wrong);
  }
  assert.equal(applyExistingImageViewReview(photo, 'wrong-model', review.color, reviews), photo);
  assert.equal(applyExistingImageViewReview(photo, review.modelId, 'wrong-color', reviews), photo);
}
const crop = galleries['samsung-galaxy-s10-plus-2019'].colors.find(c => c.name === '陶瓷白').image;
assert.equal(crop.viewScope, 'detail');
assert.match(crop.note, /不能作为完整正面/);
const purple = galleries['samsung-galaxy-s20-plus-2020'].colors.find(c => c.name === '小王紫').image;
assert.equal(purple.viewScope, 'back');
assert.match(purple.note, /BTS特别版.*不能作为普通紫色纯产品图/);
const research = 'docs/research/samsung-20261018/';
const candidates = JSON.parse(fs.readFileSync(research + 'all-verified-candidates-v2.json'));
const coverage = JSON.parse(fs.readFileSync(research + 'coverage-v2.json'));
assert.equal(candidates.length, 82);
assert.equal(new Set(candidates.map(c => c.imageSHA256)).size, 74);
assert.ok(candidates.every(c => c.publishAllowed === false));
assert.equal(coverage.slots.length, 65);
assert.equal(coverage.slots.filter(s => s.candidateIds.length).length, 61);
const byId = new Map(candidates.map(c => [c.id, c]));
for (const slot of coverage.slots) {
  assert.deepEqual(slot.stableKey, [slot.modelId, 'cn', slot.color]);
  for (const id of slot.candidateIds) {
    const candidate = byId.get(id);
    assert.ok(candidate, id);
    assert.equal(candidate.modelId, slot.modelId);
    assert.equal(candidate.color, slot.color);
  }
}
// 研究候选不进入运行时数据；已存在的URL不能被误计为本轮新增。
console.log('Samsung review passed: 12 exact asset bindings, wrong model/color/source negatives, 82 quarantined records / 74 unique hashes, 65 slot keys');
