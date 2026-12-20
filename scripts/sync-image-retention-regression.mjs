import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const read = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const sha = value => createHash('sha256').update(value).digest('hex');
const temp = fs.mkdtempSync('/tmp/ai-device-sync-retention-test-');
const id = 'iqoo-neo10-2024';
const device = read('src/data/devices-db.json').devices.find(d => d.id === id);
const originalSource = read('src/data/device-sources.json').devices.find(d => d.id === id);
const originalGallery = read('src/data/device-image-galleries.json')[id];
const originalImage = read('src/data/device-images.json')[id];
const fixtures = ['xiaomi-image-recovery', 'reviewed-primary-images', 'reviewed-color-views',
  'reviewed-separate-views', 'reviewed-existing-image-views', 'reviewed-image-regions', 'reviewed-samsung-watch-colors'];
const write = (cwd, file, value) => {
  const dest = path.join(cwd, file);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, JSON.stringify(value, null, 2) + '\n');
};
function setup(name, source, gallery = originalGallery, primary = originalImage) {
  const cwd = path.join(temp, name);
  fs.mkdirSync(path.join(cwd, 'scripts'), { recursive: true });
  fs.copyFileSync(path.join(root, 'scripts/sync-device-images.mjs'), path.join(cwd, 'scripts/sync-device-images.mjs'));
  fs.cpSync(path.join(root, 'scripts/lib'), path.join(cwd, 'scripts/lib'), { recursive: true });
  for (const f of fixtures) write(cwd, `scripts/fixtures/${f}.json`, read(`scripts/fixtures/${f}.json`));
  write(cwd, 'src/data/devices-db.json', { devices: [device] });
  write(cwd, 'src/data/device-sources.json', { devices: [source] });
  write(cwd, 'src/data/device-images.json', { [id]: primary });
  write(cwd, 'src/data/device-image-galleries.json', { [id]: gallery });
  return cwd;
}
function run(cwd) {
  const output = execFileSync(process.execPath, ['scripts/sync-device-images.mjs', `--ids=${id}`], { cwd, encoding: 'utf8' });
  const gallery = JSON.parse(fs.readFileSync(path.join(cwd, 'src/data/device-image-galleries.json'), 'utf8'))[id];
  return { output, gallery };
}
// 原始故障：旧第三方清单“疾彩黑”不能在离线缺证时删除官方“疾影黑”。
assert.ok(originalSource.productImages.colors.some(c => c.name === '疾彩黑'));
assert.equal(originalGallery.colors.find(c => c.name === '疾影黑').image.region, 'cn');
const missing = setup('actual-missing-cache', originalSource);
for (let i = 0; i < 2; i++) {
  const result = run(missing);
  assert.deepEqual(result.gallery, originalGallery);
  assert.match(result.output, /离线快照缺失/);
  assert.ok(result.gallery.colors.some(c => c.name === '疾彩黑'));
  assert.ok(result.gallery.colors.some(c => c.name === '疾影黑' && c.image.region === 'cn'));
}

// 可移植的小型原生vivo结构：正常、冲突色名、坏哈希、容器缺失分别走真实CLI。
const url = 'https://www.vivo.com.cn/vivo/param/iqooneo10';
const imageUrl = originalGallery.colors.find(c => c.name === '疾影黑').image.url;
const html = `<title>iQOO Neo10</title><ul class="color-image-list"><li><img src="${imageUrl}" alt="vivo (疾影黑)"></li></ul>`;
const hash = sha(html);
const containerUrl = url + '?container=1';
function controlled(name, { color = '疾影黑', badHash = false, missingContainer = false } = {}) {
  const source = { id, modelName: device.modelName, referenceUrls: [url, containerUrl], productImages: {
    modelName: device.modelName, sourceUrl: missingContainer ? containerUrl : url, sourceSnapshotHash: hash,
    colors: [{ name: color, url: imageUrl, sourceUrl: url, sourceSnapshotHash: badHash ? '0'.repeat(64) : hash }]
  } };
  const cwd = setup(name, source, originalGallery, { ...originalImage, sourceUrl: url, linkedFromUrl: undefined });
  const reviews = read('scripts/fixtures/reviewed-color-views.json');
  delete reviews[id]; // 合成快照只测试 recorded 分支，不套用真实原页的审图哈希。
  write(cwd, 'scripts/fixtures/reviewed-color-views.json', reviews);
  write(cwd, `.source-cache/${sha(url)}.json`, { url, sha256: hash, fetchedAt: '2026-10-19T00:00:00Z' });
  fs.writeFileSync(path.join(cwd, '.source-cache', hash + '.html'), html);
  return cwd;
}
for (const [name, options, reason] of [
  ['conflicting-name', { color: '疾彩黑' }, /颜色与图片绑定必须可重放/],
  ['wrong-hash', { badHash: true }, /图片清单与原始快照必须一致/],
  ['missing-container', { missingContainer: true }, /离线快照缺失/]
]) {
  const cwd = controlled(name, options);
  for (let i = 0; i < 2; i++) {
    const result = run(cwd);
    assert.deepEqual(result.gallery, originalGallery, name);
    assert.match(result.output, reason);
  }
}
const normal = controlled('verified-normal');
const first = run(normal);
assert.deepEqual(first.gallery.colors.map(c => c.name), ['疾影黑'], '全证据成功后仍按精确标准配色边界提交');
assert.equal(first.gallery.colors[0].image.url, imageUrl);
assert.equal(JSON.parse(first.output.split('\n').find(line => line.startsWith('{"devicesWithImages"'))).sourceGaps, 0);
assert.deepEqual(run(normal).gallery, first.gallery, '正常证据重复同步幂等');
console.log(`sync retention passed: actual iQOO missing snapshots, exact conflicting names, bad hash, missing container, validated boundary and repeated runs; artifacts ${temp}`);
