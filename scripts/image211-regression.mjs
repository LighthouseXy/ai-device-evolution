import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {loadTsModule} from './lib/load-ts-module.mjs';
import {applyReviewedColorLabels} from './lib/reviewed-color-labels.mjs';
const dir='docs/research/image211-20261020/',read=p=>JSON.parse(fs.readFileSync(p)),sha=b=>createHash('sha256').update(b).digest('hex');
const summaries=read(dir+'color-label-source-summaries.json');
const devices=read('src/data/devices-db.json').devices,sources=read('src/data/device-sources.json').devices,galleries=read('src/data/device-image-galleries.json');
for(const proof of summaries){
  const device=devices.find(d=>d.id===proof.modelId),source=sources.find(s=>s.id===proof.modelId);
  assert.ok(device.specs.colors.value.includes(proof.newName));assert.ok(!device.specs.colors.value.includes(proof.oldName));
  assert.equal(device.specs.colors.labelAliases[proof.oldName],proof.newName);
  assert.ok(device.specs.colors.rawText.includes(proof.oldName),'original ZOL excerpt retained without relabeling its text');
  const gallery=applyReviewedColorLabels(structuredClone(device),source,galleries[device.id]);
  assert.deepEqual(gallery,galleries[device.id]);
  const replayedAlias={...gallery,colors:[...gallery.colors,{name:proof.oldName}]};
  assert.deepEqual(applyReviewedColorLabels(structuredClone(device),source,replayedAlias),gallery);
  assert.throws(()=>applyReviewedColorLabels(device,source,{...gallery,colors:[...gallery.colors,{name:proof.oldName,image:{url:'https://example.test/user.jpg'}}]}),'renaming must never discard a valid incoming photo');
  assert.throws(()=>applyReviewedColorLabels({...device,id:'wrong-model'},source,gallery));
  for(const patch of [{summarySha256:'wrong'},{aliases:{[proof.oldName]:'wrong-color'}},{sourceUrl:'https://example.invalid'}])
    assert.throws(()=>applyReviewedColorLabels(device,{...source,colorLabelReview:{...source.colorLabelReview,...patch}},gallery));
}
const all=read('src/data/adopted-image-assets.json'),[added]=read(dir+'applied-assets.json');
assert.equal(all.length,120);assert.equal(all.filter(a=>a.imageSha256===added.imageSha256).length,1);
const {getDeviceImageGallery,getDeviceImage,applyAdoptedImageAssets,chooseDefaultDeviceImage}=loadTsModule('@/lib/device-images');
const view=loadTsModule('@/lib/device-image-view');
const gallery=getDeviceImageGallery(added.modelId),color=gallery.colors.find(c=>c.name===added.color);
assert.ok(color.image.referenceOnly);assert.notEqual(color.image.url,added.image.url);
assert.deepEqual(color.references.filter(p=>p.adoptedAssetId===added.image.adoptedAssetId),[added.image]);
assert.equal(view.selectedDevicePhoto(color),undefined);assert.equal(chooseDefaultDeviceImage([added.image]),undefined);assert.notEqual(getDeviceImage(added.modelId).url,added.image.url);assert.deepEqual(view.reviewedDeviceViews(color),{});
assert.equal(sha(fs.readFileSync('public'+added.image.url)),added.imageSha256);
assert.equal(added.image.region,'global');assert.equal(added.image.sourceMarket,'Canada/United States');assert.equal(added.image.rightsEvidence.publicDeploymentAllowed,false);
assert.equal(sha(fs.readFileSync(dir+'ifixit-sources/licensing.html')),added.image.rightsEvidence.licenseTextSha256);
assert.deepEqual(applyAdoptedImageAssets(gallery,added.modelId,'iPhone 11 Pro Max',[added]),gallery,'append is idempotent');
for(const patch of [{modelId:'wrong-model'},{color:'wrong-color'},{image:{...added.image,referenceOnly:false}},{image:{...added.image,modelName:'wrong-model'}}])
  assert.deepEqual(applyAdoptedImageAssets(gallery,added.modelId,'iPhone 11 Pro Max',[{...added,...patch}]),gallery);
const occupied={...gallery,colors:gallery.colors.map(c=>c.name===added.color?{...c,image:{...c.image,url:'https://example.test/user.jpg'},references:[]}:c)};
assert.equal(applyAdoptedImageAssets(occupied,added.modelId,'iPhone 11 Pro Max',[added]).colors.find(c=>c.name===added.color).image.url,'https://example.test/user.jpg');
// Replay the real generators in an isolated task directory, never into the active workspace.
const temp=fs.mkdtempSync('/tmp/ai-device-211-sync-');
const write=(p,v)=>{const f=path.join(temp,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,JSON.stringify(v,null,2)+'\n');};
for(const d of ['scripts/lib','scripts/fixtures',dir])fs.cpSync(d,path.join(temp,d),{recursive:true});
for(const script of ['sync-wearable-devices.mjs','sync-device-images.mjs'])fs.copyFileSync('scripts/'+script,path.join(temp,'scripts',script));
const ids=new Set(summaries.map(s=>s.modelId));
const targets=read('scripts/fixtures/wearable-targets.json').filter(t=>ids.has(t.id));
write('scripts/fixtures/wearable-targets.json',targets);write('src/data/devices-db.json',{devices:devices.filter(d=>ids.has(d.id))});write('src/data/device-sources.json',{devices:sources.filter(s=>ids.has(s.id))});
write('src/data/device-images.json',Object.fromEntries([...ids].map(id=>[id,read('src/data/device-images.json')[id]])));
write('src/data/device-image-galleries.json',Object.fromEntries([...ids].map(id=>[id,galleries[id]])));
const urls=new Set(targets.flatMap(t=>[t.params,t.releaseUrl,t.overview,...Object.values(t.exclusions??{}).map(x=>x.url)].filter(Boolean)));
fs.mkdirSync(path.join(temp,'.source-cache'),{recursive:true});
for(const url of urls){const meta=read('.source-cache/'+sha(url)+'.json');fs.copyFileSync('.source-cache/'+sha(url)+'.json',path.join(temp,'.source-cache',sha(url)+'.json'));fs.copyFileSync('.source-cache/'+meta.sha256+'.html',path.join(temp,'.source-cache',meta.sha256+'.html'));}
const appleURL='https://support.apple.com/zh-cn/docs/watch',raw='<title>Apple Watch catalog</title>';write('.source-cache/'+sha(appleURL)+'.json',{url:appleURL,sha256:sha(raw),fetchedAt:'2026-10-20'});fs.writeFileSync(path.join(temp,'.source-cache',sha(raw)+'.html'),raw);
for(let n=0;n<2;n++){
  execFileSync(process.execPath,['scripts/sync-wearable-devices.mjs','--offline'],{cwd:temp,stdio:'pipe'});
  for(const brand of ['xiaomi','redmi'])for(const d of read(path.join(temp,`src/data/${brand}-wearable-devices-db.json`)).devices){const proof=summaries.find(p=>p.modelId===d.id);assert.ok(d.specs.colors.value.includes(proof.newName));assert.ok(!d.specs.colors.value.includes(proof.oldName));}
}
execFileSync(process.execPath,['scripts/sync-device-images.mjs','--ids='+[...ids].join(',')],{cwd:temp,stdio:'pipe'});
const replay=read(path.join(temp,'src/data/device-image-galleries.json'));
for(const p of summaries){assert.equal(replay[p.modelId].colors.length,galleries[p.modelId].colors.length);assert.ok(replay[p.modelId].colors.some(c=>c.name===p.newName));assert.ok(!replay[p.modelId].colors.some(c=>c.name===p.oldName));}
console.log('211 regression passed: 3 reviewed labels survive real offline device sync twice and image replay; prior excerpt/edition retained; tampered evidence rejected; appended global reference never replaces primary/default or forms a pair');
