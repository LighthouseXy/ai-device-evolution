import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const id='xiaomi-watch-s4-anniversary-2025', dir='docs/research/android203-20261020/';
const read=p=>JSON.parse(fs.readFileSync(p)), sha=b=>createHash('sha256').update(b).digest('hex');
const device=read('src/data/devices-db.json').devices.find(d=>d.id===id), source=read('src/data/device-sources.json').devices.find(d=>d.id===id), gallery=read('src/data/device-image-galleries.json')[id];
assert.deepEqual(device.specs.colors.value,['黑色','绿焰']);
assert.deepEqual(gallery.colors.map(c=>c.name),['黑色','绿焰','黑色15周年纪念版','绿焰15周年纪念版']);
const ledger=read(dir+'catalog-correction-ledger.json');
assert.equal(sha(fs.readFileSync(ledger.sourceHtmlPath)),ledger.sourceSnapshotHash);
assert.ok(new TextDecoder('gb18030').decode(fs.readFileSync(ledger.sourceHtmlPath)).includes('黑色，绿焰'));
assert.deepEqual(gallery.colors,ledger.priorGallery.colors.filter(c=>c.name!=='银色'));
const cwd=fs.mkdtempSync('/tmp/ai-device-xiaomi-palette-sync-'), write=(p,v)=>{const dest=path.join(cwd,p);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,JSON.stringify(v,null,2)+'\n');};
fs.mkdirSync(path.join(cwd,'scripts'),{recursive:true});
for(const script of ['sync-wearable-devices.mjs','sync-device-images.mjs'])fs.copyFileSync('scripts/'+script,path.join(cwd,'scripts',script));
for(const name of ['lib','fixtures'])fs.cpSync('scripts/'+name,path.join(cwd,'scripts',name),{recursive:true});
const target=read('scripts/fixtures/wearable-targets.json').find(t=>t.id===id);
write('scripts/fixtures/wearable-targets.json',[target]);write('src/data/devices-db.json',{devices:[device]});write('src/data/xiaomi-wearable-devices-db.json',{devices:[device]});write('src/data/device-sources.json',{devices:[source]});write('src/data/device-images.json',{[id]:read('src/data/device-images.json')[id]});write('src/data/device-image-galleries.json',{[id]:gallery});
fs.mkdirSync(path.join(cwd,'.source-cache'),{recursive:true});
function snapshot(url,raw,meta={}){const hash=sha(raw);write('.source-cache/'+sha(url)+'.json',{url,sha256:hash,fetchedAt:meta.fetchedAt??'2026-10-20T05:10:00Z'});fs.writeFileSync(path.join(cwd,'.source-cache',hash+'.html'),raw);}
snapshot('https://support.apple.com/zh-cn/docs/watch','<title>Apple Watch catalog</title>');
for(const url of [target.params,target.overview,target.releaseUrl]){const meta=read('.source-cache/'+sha(url)+'.json');snapshot(url,fs.readFileSync('.source-cache/'+meta.sha256+'.html'),meta);}
const release=fs.readFileSync(dir+'catalog-sources/launch.html');assert.equal(sha(release),source.colorVersionVerification.sourceSnapshotHash);snapshot(target.releaseUrl,release);
const run=(script,args=[])=>execFileSync(process.execPath,['scripts/'+script,...args],{cwd,encoding:'utf8',stdio:'pipe'});
for(let n=0;n<2;n++){run('sync-wearable-devices.mjs',['--offline']);assert.ok(!read(path.join(cwd,'src/data/device-image-galleries.json'))[id].colors.some(c=>c.name==='银色'));}
run('sync-device-images.mjs',['--ids='+id]);
const replay=read(path.join(cwd,'src/data/device-image-galleries.json'))[id];assert.ok(!replay.colors.some(c=>c.name==='银色'));for(const c of gallery.colors.filter(c=>c.image))assert.equal(replay.colors.find(n=>n.name===c.name)?.image?.url,c.image.url);
const before=fs.readFileSync(path.join(cwd,'src/data/xiaomi-wearable-devices-db.json'));snapshot(target.releaseUrl,'<p>wrong edition</p>');assert.throws(()=>run('sync-wearable-devices.mjs',['--offline']));assert.deepEqual(fs.readFileSync(path.join(cwd,'src/data/xiaomi-wearable-devices-db.json')),before);
console.log('Watch S4 anniversary palette passed: invalid silver removed; two real syncs and image replay retain valid photos; changed edition proof blocks writes');
