import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {plainText} from './lib/zol-device.mjs';
import {loadTsModule} from './lib/load-ts-module.mjs';
const root=process.cwd(),dir='docs/research/android100-20261020/',read=p=>JSON.parse(fs.readFileSync(p)),sha=b=>createHash('sha256').update(b).digest('hex');
const proofs=read(dir+'edition-corrections.json'),fetches=read(dir+'official-sources/fetch-results.json');
for(const fetch of fetches){const bytes=fs.readFileSync(dir+'official-sources/'+fetch.file);assert.equal(sha(bytes),fetch.sha256);assert.equal(bytes.length,fetch.bytes);assert.equal(fetch.status,200);}
for(const proof of proofs)for(const anchor of proof.anchors)assert.ok(proof.sources.some(file=>plainText(fs.readFileSync(dir+'official-sources/'+file,'utf8')).includes(anchor)),'exact official edition/color anchor required');
const devices=read('src/data/devices-db.json').devices,sources=read('src/data/device-sources.json').devices;
const honor=devices.find(d=>d.id==='honor-watch-fit-2025'),pocket=devices.find(d=>d.id==='huawei-pocket-2-2024');
assert.equal(loadTsModule('@/lib/device-models').getDeviceModelName(honor.id),'荣耀手表 Fit');
assert.equal(loadTsModule('@/lib/devices-db').catalogDevicesFlat.find(d=>d.id===honor.id).model,'荣耀手表 Fit');
assert.equal(honor.modelName,'荣耀手表 Fit');assert.deepEqual(honor.specs.colors.value,['海风蓝','幻夜黑','丹宁蓝','摩卡棕']);assert.equal(honor.specs.colors.note,proofs[0].note);assert.equal(honor.specs.launchPrice.configuration,'国行 荣耀手表 Fit 活力版');
assert.ok(sources.find(s=>s.id===honor.id).notes.includes('摩卡棕：雅致版'));assert.ok(sources.find(s=>s.id===pocket.id).notes.includes(proofs[1].note));
assert.deepEqual(pocket.configurations.map(c=>[c.memory,c.storage]),[['12GB','256GB'],['12GB','512GB'],['12GB','1TB']]);assert.equal(pocket.specs.colors,undefined,'do not promote edition note into family-wide color/capacity specifications');
assert.equal(read('src/data/device-images.json')[honor.id].modelName,honor.modelName);assert.equal(read('src/data/device-image-galleries.json')[honor.id].modelName,honor.modelName);
const temp=fs.mkdtempSync('/tmp/ai-device-android100-sync-');
for(const folder of ['scripts/lib','scripts/fixtures'])fs.cpSync(folder,path.join(temp,folder),{recursive:true});
for(const script of ['sync-wearable-devices.mjs','sync-huawei-five-year.mjs','sync-device-images.mjs'])fs.copyFileSync('scripts/'+script,path.join(temp,'scripts',script));
fs.mkdirSync(path.join(temp,'.source-cache'));
for(const file of fs.readdirSync(path.join(root,'.source-cache')))fs.symlinkSync(path.join(root,'.source-cache',file),path.join(temp,'.source-cache',file));
const write=(file,value)=>{const p=path.join(temp,file);fs.mkdirSync(path.dirname(p),{recursive:true});if(fs.existsSync(p)&&fs.lstatSync(p).isSymbolicLink())fs.unlinkSync(p);fs.writeFileSync(p,JSON.stringify(value,null,2)+'\n');};
// Empty unrelated Apple traversal fixture, isolated from actual source evidence/cache.
const appleURL='https://support.apple.com/zh-cn/docs/watch',emptyCatalog='<title>Apple Watch empty test catalog</title>';
write('.source-cache/'+sha(appleURL)+'.json',{url:appleURL,sha256:sha(emptyCatalog),fetchedAt:'2026-10-20'});
const emptyPath=path.join(temp,'.source-cache',sha(emptyCatalog)+'.html');
if(fs.existsSync(emptyPath)&&fs.lstatSync(emptyPath).isSymbolicLink())fs.unlinkSync(emptyPath);
fs.writeFileSync(emptyPath,emptyCatalog);
write('scripts/fixtures/wearable-targets.json',read('scripts/fixtures/wearable-targets.json').filter(t=>t.id===honor.id));
const fixture=read('scripts/fixtures/huawei-five-year-expansion.json');write('scripts/fixtures/huawei-five-year-expansion.json',{...fixture,targets:fixture.targets.filter(t=>t.id===pocket.id),pending:[]});
write('src/data/devices-db.json',{devices:[honor,pocket]});write('src/data/device-sources.json',{devices:sources.filter(s=>[honor.id,pocket.id].includes(s.id))});
for(const name of ['device-images.json','device-image-galleries.json'])write('src/data/'+name,Object.fromEntries([honor.id,pocket.id].map(id=>[id,read('src/data/'+name)[id]])));
for(let n=0;n<2;n++){
  execFileSync(process.execPath,['scripts/sync-wearable-devices.mjs','--offline'],{cwd:temp,stdio:'pipe'});
  execFileSync(process.execPath,['scripts/sync-huawei-five-year.mjs','--offline'],{cwd:temp,stdio:'pipe'});
  const hd=read(path.join(temp,'src/data/honor-wearable-devices-db.json')).devices.find(d=>d.id===honor.id);assert.equal(hd.modelName,honor.modelName);assert.equal(hd.specs.colors.note,proofs[0].note);assert.equal(hd.specs.launchPrice.configuration,honor.specs.launchPrice.configuration);
  const pd=read(path.join(temp,'src/data/huawei-five-year-devices-db.json')).devices.find(d=>d.id===pocket.id);assert.ok(pd,'Pocket2 must survive actual source replay');assert.deepEqual(pd.configurations,pocket.configurations);
  const hs=Object.values(read(path.join(temp,'src/data/huawei-five-year-sources.json'))).flat().find(s=>s.id===pocket.id);assert.ok(hs.notes.includes(proofs[1].note));
}
execFileSync(process.execPath,['scripts/sync-device-images.mjs','--ids='+honor.id+','+pocket.id],{cwd:temp,stdio:'pipe'});
const images=read(path.join(temp,'src/data/device-images.json')),galleries=read(path.join(temp,'src/data/device-image-galleries.json'));
for(const id of [honor.id,pocket.id]){assert.equal(images[id].url,read('src/data/device-images.json')[id].url);assert.equal(galleries[id].colors.length,read('src/data/device-image-galleries.json')[id].colors.length);}
assert.equal(galleries[honor.id].modelName,honor.modelName);
console.log('Android100 editions passed: HONOR family title and mocha-only elegant note; original vitality price/source title retained; Pocket2 blue art note scoped to12+512; real source sync twice and image replay preserve images, slots and configurations');
