import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadTsModule } from './lib/load-ts-module.mjs';
const assets = JSON.parse(fs.readFileSync('src/data/adopted-image-assets.json'));
const galleries = JSON.parse(fs.readFileSync('src/data/device-image-galleries.json'));
const db = JSON.parse(fs.readFileSync('src/data/devices-db.json')).devices;
const { getDeviceImageGallery, getDeviceImage, chooseDefaultDeviceImage, applyAdoptedImageAssets } = loadTsModule('@/lib/device-images');
const { selectedDevicePhoto, reviewedDeviceViews } = loadTsModule('@/lib/device-image-view');
const Image = loadTsModule('@/components/DeviceImage').default;
const Zoom = loadTsModule('@/components/DevicePhotoZoom').default;
const hash = b => createHash('sha256').update(b).digest('hex');
assert.equal(assets.length, 120);
const seen = new Set();
for (const a of assets) {
  const d = db.find(d => d.id === a.modelId);
  assert.equal(a.image.modelName, d.modelName);
  assert.equal(galleries[a.modelId]?.colors.find(c => c.name === a.color)?.image, undefined);
  const photos = [a.image, ...Object.values(a.views ?? {})];
  for (const photo of photos) {
    const dimensions = a.viewAssets?.[photo.viewScope]?.dimensions ?? a.dimensions;
    const raw = fs.readFileSync('public' + photo.url);
    assert.equal(hash(raw), photo.viewEvidence.imageSha256);
    const metadata = await sharp(raw).metadata();
    await sharp(raw).resize(1, 1).png().toBuffer();
    assert.deepEqual([metadata.width, metadata.height].sort((a,b)=>a-b), [...dimensions].sort((a,b)=>a-b));
    assert.ok(['unknown','global'].includes(photo.region));
    assert.equal(photo.sourceRegion, photo.region);
    assert.notEqual(photo.colorScope, 'all_colors');
    assert.ok(['front_back','front','back','detail','top','side'].includes(photo.viewScope));
    for (const Component of [Image, Zoom]) {
      const html = renderToStaticMarkup(React.createElement(Component,{image:photo,model:d.modelName,showColors:true,onClose:()=>{}}));
      for(const text of [photo.attribution.author,photo.attribution.sourceUrl,photo.attribution.licenseUrl,photo.attribution.licenseName,photo.attribution.changes]) assert.ok(html.includes(text));
      assert.ok(html.includes(photo.url));
      if(photo.referenceCaption) assert.ok(html.includes(photo.referenceCaption));
      if(photo.attribution.copyrightNotice) assert.ok(html.includes(photo.attribution.copyrightNotice));
      assert.ok(!html.includes('国行素材'));
      if(photo.region === 'global') assert.ok(html.includes('全球版参考，不计国行覆盖'));
    }
    seen.add(photo.url);
  }
  let c = getDeviceImageGallery(a.auditModelId).colors.find(c => c.name === a.auditColor);
  if (a.appendReference) c = { ...c, image: c.references.find(photo => photo.adoptedAssetId === a.image.adoptedAssetId) };
  const replacement = assets.find(next => next.modelId === a.modelId && next.color === a.color && next.replacesAssetId === a.image.adoptedAssetId);
  if (replacement) {
    assert.equal(c.image.adoptedAssetId,replacement.image.adoptedAssetId);
    const retained=c.references.find(p=>p.adoptedAssetId===a.image.adoptedAssetId);
    assert.deepEqual(retained,a.image,'prior reference preserved exactly');
    c={...c,image:retained};
  }
  if (a.views) {
    assert.equal(c.image, undefined, '独立视角不伪装正反同框');
    const views = reviewedDeviceViews(c);
    assert.equal(selectedDevicePhoto(c).url, a.views.front.url);
    for(const side of ['front','back']) {
      assert.equal(views[side].url,a.views[side].url);
      assert.equal(views[side].region,'unknown');
      assert.equal(views[side].sku,undefined);
    }
    for(const patch of [{name:'wrong-color'},{modelName:'wrong-model'},{viewEvidence:{...a.views.back.viewEvidence,pairId:'wrong-pair'}}]) {
      assert.deepEqual(reviewedDeviceViews({...c,views:{...c.views,back:{...c.views.back,...patch}}}),{});
    }
    const unreviewed = structuredClone(c);
    delete unreviewed.views.front.adoptedAssetId;
    assert.equal(reviewedDeviceViews(unreviewed).front,undefined);
  } else if(a.image.region === 'global'||a.image.referenceOnly) {
    assert.equal(selectedDevicePhoto(c),undefined,'海外参考不计国行覆盖');
    assert.equal(c.image.url,a.image.url);
    assert.notEqual(getDeviceImage(a.modelId)?.url,a.image.url,'外区或补充参考不升级默认图');
    assert.deepEqual(reviewedDeviceViews(c),{});
  } else {
    assert.equal(selectedDevicePhoto(c).url,a.image.url);
    assert.deepEqual(reviewedDeviceViews(c),{});
  }
  const old = galleries[a.modelId] ?? {modelName:d.modelName,sourceUrl:d.specs.colors.sourceUrl,sourceSnapshotHash:d.specs.colors.sourceSnapshotHash,colors:d.specs.colors.value.map(name=>({name}))};
  assert.equal(applyAdoptedImageAssets(old,'wrong-model',d.modelName),old);
  assert.equal(applyAdoptedImageAssets(old,a.modelId,'wrong-model-name'),old);
  assert.equal(applyAdoptedImageAssets(old,a.modelId,d.modelName,[{...a,color:'wrong-color'}]),old);
  for(const field of a.appendReference ? [] : ['image','views']) {
    const occupied = {...old,colors:old.colors.map(c=>c.name===a.color?{...c,[field]:field==='image'?{...a.image,url:'https://example.test/user.jpg'}:{back:a.image}}:c)};
    assert.equal(applyAdoptedImageAssets(occupied,a.modelId,d.modelName,[a]),occupied);
  }
}
assert.equal(seen.size,115);
const group=getDeviceImageGallery('xiaomi-band-3-2018');
assert.equal(group.colors.find(c=>c.name==='标准版 · 黑色').image,undefined);
assert.equal(group.colors.find(c=>c.name==='NFC版 · 黑色').image.viewEvidence.visualView,'front_on_wrist');
const samsung=assets.filter(a=>a.modelId==='samsung-galaxy-tab-s8-ultra-2022');
assert.equal(samsung.length,1);assert.equal(samsung[0].image.viewScope,'back');
for(const [file,sha] of [['commons-mi-band-3-nfc.html','43652225244c35f59e66a4533ec65643fb5da4726a65a4006959f9aa6ecf66d2'],['commons-iphone-8-plus-silver-metadata.json','58983b560d0cf14ce42ea9daa32c6f9fb402a35869f44b2291ea2d3bf51705d4'],['commons-tab-s8-ultra-back.html','d616201457c8b3a267271b254c9529c8b2024c691a67a8849c99f74acd5056e1']])assert.equal(hash(fs.readFileSync('docs/research/adopted-images-20261019/'+file)),sha);
const japanese=assets.filter(a=>a.image.sourceMarket==='Japan');
assert.equal(japanese.length,4);
assert.equal(japanese[0].image.url,japanese[1].image.url);
assert.equal(japanese[2].image.url,japanese[3].image.url);
for(const a of japanese) {
  assert.equal(a.image.region,'global'); assert.equal(a.image.sourceRegion,'global');
  assert.equal(a.image.viewScope,'detail'); assert.equal(a.image.viewEvidence.unoccluded,false);
  assert.ok(a.image.referenceCaption.includes(a.modelId.includes('watch7')?'左侧40mm蓝牙云际白，右侧44mm蓝牙幻羽银':'左侧为钛铂银、右侧为钛岩灰'));
  assert.ok(a.image.referenceCaption.includes('日本')); assert.ok(a.image.referenceCaption.includes('价签遮挡'));
  assert.notEqual(getDeviceImage(a.modelId)?.url,a.image.url);
}
for(const a of assets.filter(a=>a.image.referenceOnly)) {
  assert.equal(chooseDefaultDeviceImage([a.image]),undefined,'supplemental cannot become a default');
  assert.deepEqual(reviewedDeviceViews({name:a.color,views:{front:{...a.image,viewScope:'front',region:'cn',sku:'test'}}}),{},'supplemental cannot masquerade as a verified independent front');
}
for(const [standard,nfc]of [['xiaomi-band-4-2019','xiaomi-band-4-nfc-2019'],['xiaomi-band-5-2020','xiaomi-band-5-nfc-2020']]) {
  const asset=assets.find(a=>a.modelId===standard);
  const target=getDeviceImageGallery(nfc);
  assert.ok(!target.colors.filter(c=>c.name.includes('NFC版')).some(c=>c.image?.url===asset.image.url));
}
const auditDir=fs.mkdtempSync('/tmp/ai-device-adopted-assets-audit-');
execFileSync(process.execPath,['scripts/audit-image-policy.mjs','--issues-output',auditDir+'/issues.json','--output',auditDir+'/policy.json'],{stdio:'pipe'});
execFileSync(process.execPath,['scripts/audit-image-availability.mjs','--ids',assets.map(a=>a.modelId).join(','),'--limit',String(seen.size),'--output',auditDir+'/availability.json'],{stdio:'pipe'});
const loads=JSON.parse(fs.readFileSync(auditDir+'/availability.json'));
assert.equal(loads.summary.checked,seen.size);
assert.equal(loads.summary.decoded,seen.size);
assert.ok(loads.results.every(r=>seen.has(r.url)&&r.source==='local_public_asset'));
const audit=JSON.parse(fs.readFileSync(auditDir+'/issues.json'));
for(const a of assets) {
  const issues=audit.issues.filter(i=>i.modelId===a.auditModelId&&i.color===a.auditColor);
  if(assets.some(next=>next.modelId===a.modelId&&next.color===a.color&&next.replacesAssetId===a.image.adoptedAssetId)) continue;
  if(a.image.region==='global'||a.image.referenceOnly) {
    assert.ok(issues.some(i=>i.issueId===a.resolvedMissingIssueId));
    assert.ok(issues.some(i=>i.issue===(a.image.region==='global'&&!a.appendReference?'region_requires_review':'region_unregistered')));
    if (!a.appendReference) assert.ok(issues.some(i=>i.issue===(a.image.viewScope==='detail'?'detail_only':'single_view')));
  } else {
    assert.ok(!issues.some(i=>i.issue==='missing_color'));
    assert.ok(issues.some(i=>i.issue==='region_unregistered'&&i.sourceRegion==='unknown'));
    assert.equal(issues.some(i=>i.issue==='single_view'),!a.views && a.image.viewScope !== 'front_back');
  }
}
console.log('adopted assets passed: 115 images/120 records; supplemental/foreign references preserve missing, versions and source regions; model/color/occupied-slot negatives; page+zoom attribution; independent pairs and native composites remain distinct; raw galleries untouched');
