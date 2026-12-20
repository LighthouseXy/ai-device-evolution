import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadTsModule} from './lib/load-ts-module.mjs';
const dir='docs/research/apple-conditional-adoption-20261020/';
const requested=JSON.parse(fs.readFileSync(dir+'26-new-slot-primary-source-list.json')).assets;
const applied=JSON.parse(fs.readFileSync(dir+'applied-assets.json'));
const assets=JSON.parse(fs.readFileSync('src/data/adopted-image-assets.json'));
const {getDeviceImageGallery}=loadTsModule('@/lib/device-images');
const {reviewedDeviceViews,selectedDevicePhoto}=loadTsModule('@/lib/device-image-view');
const hash=b=>createHash('sha256').update(b).digest('hex');
assert.equal(requested.length,26);assert.equal(applied.length,26);
let strict=0,composites=0,references=0;
for(const target of requested){
 const a=applied.find(x=>x.modelId===target.modelId&&x.color===target.color);
 assert.ok(a);assert.deepEqual(assets.find(x=>x.image.adoptedAssetId===a.image.adoptedAssetId),a);
 const p=a.image,r=p.rightsEvidence;
 assert.equal(p.region,'unknown');assert.equal(p.sourceRegion,'unknown');assert.equal(p.sku,undefined);
 assert.equal(hash(fs.readFileSync('public'+p.url)),target.assetSha256);
 assert.equal(hash(fs.readFileSync('public'+p.attribution.licenseUrl)),target.legalNoticeSha256);
 assert.equal(r.bundleSha256,target.downloadZipSha256);assert.equal(r.archiveMember,target.archiveMember);
 assert.equal(r.noticeSha256,target.legalNoticeSha256);assert.equal(r.bytesUnmodified,true);assert.equal(r.sitePurposeVerified,true);
 assert.equal(r.publishAllowed,false);assert.equal(r.publicDeploymentAllowed,false);
 assert.equal(p.attribution.sourceLabel,'Apple Newsroom');assert.ok(!p.attribution.licenseName.includes('CC'));
 assert.equal(a.views,undefined);assert.equal(p.viewEvidence.pairId,undefined);
 const c=getDeviceImageGallery(a.auditModelId).colors.find(x=>x.name===a.auditColor);
 assert.ok([c.image,...(c.references??[])].some(photo=>photo.url===p.url));assert.deepEqual(reviewedDeviceViews(c),{});
 if(target.modificationRule!=='no_alteration_that_disparages_Apple')strict++;
 if(target.view.startsWith('original_front_back')){assert.equal(p.viewScope,'front_back');composites++;}
 if(target.modelId==='macbook-neo-13-2026'){
  assert.equal(p.referenceOnly,true);assert.equal(p.viewScope,'detail');assert.equal(selectedDevicePhoto({...c,image:p}),undefined);references++;
 }else assert.equal(selectedDevicePhoto(c).url,p.url);
}
assert.equal(strict,7);assert.equal(composites,3);assert.equal(references,2);
console.log('Apple conditions passed: 26 exact originals/notices/ZIP bindings; 19 older + 7 strict terms; unknown regions; 3 native composites, no independent pair; Neo 2 supplemental; public deployment not approved');
