import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {plainText} from './lib/zol-device.mjs';
const root=process.cwd(),dir='docs/research/android191-20261020/',read=p=>JSON.parse(fs.readFileSync(path.join(root,p))),sha=b=>createHash('sha256').update(b).digest('hex');
const rows=read(dir+'catalog-correction-ledger.json'),ids=new Set(rows.map(r=>r.modelId));assert.equal(rows.length,4);
const targets=read('scripts/fixtures/wearable-targets.json').filter(t=>ids.has(t.id));
const devices=read('src/data/devices-db.json').devices.filter(d=>ids.has(d.id));const sources=read('src/data/device-sources.json').devices.filter(d=>ids.has(d.id));const galleries=read('src/data/device-image-galleries.json');
for(const row of rows){const raw=fs.readFileSync(row.sourceHtmlPath);assert.equal(sha(raw),row.sourceSha256);assert.ok(plainText(raw.toString()).includes(row.newColors.rawText));const d=devices.find(d=>d.id===row.modelId);assert.deepEqual(d.specs.colors,row.newColors);assert.equal(d.modelName,row.newModelName);assert.ok(galleries[d.id].colors.every(c=>row.newColors.value.includes(c.name)));for(const c of row.priorGalleryColors.filter(c=>c.image))assert.deepEqual(galleries[d.id].colors.find(n=>n.name===c.name),c,'valid original gallery photo unchanged');}
assert.equal(devices.find(d=>d.id==='huawei-watch-5-42-2025').modelName,'华为 WATCH 5 42mm 幻月黑不锈钢');
const shop=fs.readFileSync(dir+'catalog-sources/honor-watch6-shop.html','utf8').match(/<div\b[^>]*class="attr-quick"[^>]*>([^]*?)<\/div>/)?.[1];assert.ok(shop,'edition selector required, not whole-page color mentions');
const options=[...shop.matchAll(/<span\b[^>]*>([^]*?)<\/span>/g)].map(m=>plainText(m[1]).trim());assert.deepEqual(options,['暗影黑(元气版)','暗影黑','赛装灰','暮光棕','飞驰蓝']);assert.deepEqual(options.filter(s=>s.includes('元气版')),['暗影黑(元气版)']);

const cwd=fs.mkdtempSync('/tmp/ai-device-catalog-sync-'),write=(p,v)=>{const f=path.join(cwd,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,JSON.stringify(v,null,2)+'\n');};
fs.mkdirSync(path.join(cwd,'scripts'),{recursive:true});fs.copyFileSync('scripts/sync-wearable-devices.mjs',path.join(cwd,'scripts/sync-wearable-devices.mjs'));fs.cpSync('scripts/lib',path.join(cwd,'scripts/lib'),{recursive:true});fs.cpSync('scripts/fixtures',path.join(cwd,'scripts/fixtures'),{recursive:true});fs.cpSync(dir,path.join(cwd,dir),{recursive:true});
write('scripts/fixtures/wearable-targets.json',targets);write('src/data/devices-db.json',{devices});write('src/data/device-sources.json',{devices:sources});write('src/data/device-images.json',Object.fromEntries([...ids].map(id=>[id,read('src/data/device-images.json')[id]])));write('src/data/device-image-galleries.json',Object.fromEntries([...ids].map(id=>[id,galleries[id]])));
for(const brand of ['honor','huawei'])write(`src/data/${brand}-wearable-devices-db.json`,{devices:devices.filter(d=>d.brand.toLowerCase()===brand)});
fs.mkdirSync(path.join(cwd,'.source-cache'),{recursive:true});
function snapshot(url,raw,meta){const hash=sha(raw);write('.source-cache/'+sha(url)+'.json',{url,sha256:hash,fetchedAt:meta?.fetchedAt??'2026-10-20T04:00:00Z'});fs.writeFileSync(path.join(cwd,'.source-cache',hash+'.html'),raw);}
snapshot('https://support.apple.com/zh-cn/docs/watch','<title>Apple Watch catalog</title>');
const urls=new Set(targets.flatMap(t=>[t.params,t.releaseUrl,t.overview,...Object.values(t.exclusions??{}).map(x=>x.url)].filter(Boolean)));
for(const url of urls){const meta=read('.source-cache/'+sha(url)+'.json');snapshot(url,fs.readFileSync('.source-cache/'+meta.sha256+'.html'),meta);}
for(const row of rows)snapshot(row.sourceUrl,fs.readFileSync(row.sourceHtmlPath),row.newColors);
const run=()=>execFileSync(process.execPath,['scripts/sync-wearable-devices.mjs','--offline'],{cwd,encoding:'utf8',stdio:'pipe'});
for(let n=0;n<2;n++){run();for(const brand of ['honor','huawei'])for(const d of JSON.parse(fs.readFileSync(path.join(cwd,`src/data/${brand}-wearable-devices-db.json`))).devices){const row=rows.find(r=>r.modelId===d.id);assert.deepEqual(d.specs.colors.value,row.newColors.value);assert.equal(d.modelName,row.newModelName);}const g=JSON.parse(fs.readFileSync(path.join(cwd,'src/data/device-image-galleries.json')));for(const row of rows)assert.ok(g[row.modelId].colors.every(c=>row.newColors.value.includes(c.name)));}
fs.copyFileSync('scripts/sync-device-images.mjs',path.join(cwd,'scripts/sync-device-images.mjs'));
execFileSync(process.execPath,['scripts/sync-device-images.mjs','--ids='+[...ids].join(',')],{cwd,encoding:'utf8',stdio:'pipe'});
const imageReplay=JSON.parse(fs.readFileSync(path.join(cwd,'src/data/device-image-galleries.json')));for(const row of rows){assert.ok(imageReplay[row.modelId].colors.every(c=>row.newColors.value.includes(c.name)));for(const c of row.priorGalleryColors.filter(c=>c.image))assert.equal(imageReplay[row.modelId].colors.find(n=>n.name===c.name)?.image?.url,c.image.url);}
// Changed official evidence must stop generation before writing any replacement data.
const data=fs.readFileSync(path.join(cwd,'src/data/honor-wearable-devices-db.json'));fs.appendFileSync(path.join(cwd,rows[0].sourceHtmlPath),'changed evidence');assert.throws(run);assert.deepEqual(fs.readFileSync(path.join(cwd,'src/data/honor-wearable-devices-db.json')),data);
console.log('catalog correction passed: four exact official palette/identity replays; 5 false combinations stay removed after two real offline syncs; valid photos retained; changed evidence blocks writes');
