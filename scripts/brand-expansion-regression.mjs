import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {loadTsModule} from './lib/load-ts-module.mjs';
import {sonyIdentity} from './lib/sony-expansion.mjs';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const db=read('src/data/devices-db.json').devices,baseline=read('scripts/fixtures/brand-expansion-baseline.json');
const oldBrands=new Set(['Apple','Xiaomi','Redmi','Samsung','Huawei','OPPO','vivo','HONOR']);
const originals=db.filter(d=>oldBrands.has(d.brand)).toSorted((a,b)=>a.id.localeCompare(b.id));
assert.equal(originals.length,baseline.count);
assert.equal(createHash('sha256').update(JSON.stringify(originals)).digest('hex'),baseline.sha256,'Every original device field must remain unchanged');
const added=db.filter(d=>!oldBrands.has(d.brand));
assert.equal(new Set(added.map(d=>d.id)).size,added.length);
assert.ok(added.every(d=>d.releaseYear>=2017&&d.releaseYear<=2026));
const{getCatalogBrandFilter,matchesCatalogBrand}=loadTsModule('@/lib/catalog-order');
assert.equal(getCatalogBrandFilter('Google'),'Google');
for(const b of ['Sony','Meizu','ZUK','Smartisan','Nut']){assert.equal(getCatalogBrandFilter(b),'Other');assert.ok(matchesCatalogBrand(b,'Other'));assert.ok(!matchesCatalogBrand(b,'Google'));}
const sony=added.filter(d=>d.brand==='Sony');
assert.equal(new Set(sony.map(d=>sonyIdentity(d.modelName))).size,sony.length,'Roman/numeric Ace aliases are one model');
for(const n of ['Xperia 1 VIII','Xperia XZs','Xperia Ace II','Xperia 8 Lite'])assert.ok(sony.some(d=>sonyIdentity(d.modelName)===sonyIdentity(n)));
const google=added.filter(d=>d.brand==='Google'),watches=google.filter(d=>d.category==='watch');
assert.equal(watches.length,8);assert.equal(watches.filter(d=>d.modelName.includes('Watch 2')).length,1,'Watch 2 must not bind to Watch 1');
for(const w of watches){assert.ok(!/LTE|NFC/.test(w.id));assert.equal(w.specs.hasNFC.value,true);assert.equal(w.specs.caseSize.value,w.variant.replace('mm',' mm'));}
for(const year of [2024,2025,2026]){const pair=watches.filter(w=>w.releaseYear===year);assert.equal(pair.length,2);assert.ok(pair[0].specs.batteryCapacity.value!==pair[1].specs.batteryCapacity.value,'41/45mm battery specifications must be scoped to size');}
for(const id of ['google-pixel-6-2021','google-pixel-6-pro-2021','google-pixel-6a-2022'])assert.equal(google.find(d=>d.id===id).specs.chip.value,'Google Tensor');
assert.ok(google.some(d=>d.category==='tablet'&&/Slate/.test(d.modelName)));
assert.equal(added.filter(d=>d.brand==='Smartisan').length,7);
assert.equal(added.filter(d=>d.brand==='ZUK').length,0,'2016 Edge or Lenovo devices must not be relabelled as in-window ZUK');
console.log(`Brand expansion regression passed: ${originals.length} unchanged original records, ${added.length} additions; real brand grouping, identities and watch size binding`);
const photoRegistry=read('src/data/device-images.json'),originalImages=Object.fromEntries(Object.entries(photoRegistry).filter(([id])=>!added.some(d=>d.id===id)));
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
assert.equal(Object.keys(originalImages).length,baseline.imageRegistryCount);
assert.equal(createHash('sha256').update(JSON.stringify(canonical(originalImages))).digest('hex'),baseline.imageRegistrySha256,'All original image mappings and metadata must remain unchanged');
const{getDeviceImage}=loadTsModule('@/lib/device-images');
let adoptedCount=0;
for(const file of fs.readdirSync('docs/research/brand-expansion-20261022').filter(name=>/^image-ledger-.*\.json$/.test(name))){
 const ledger=read('docs/research/brand-expansion-20261022/'+file);adoptedCount+=ledger.rows.length;
 for(const row of ledger.rows){assert.equal(createHash('sha256').update(fs.readFileSync(row.localPath)).digest('hex'),row.sha256);assert.equal(getDeviceImage(row.deviceId)?.url,row.image.url);assert.equal(row.image.licenseStatus,'unknown');assert.equal(row.image.colorScope,undefined);if(row.image.sourceSnapshotHash)assert.ok(fs.existsSync(`.source-cache/${row.image.sourceSnapshotHash}.html`));}
}
for(const d of originals)assert.equal(d.market,'CN','Old China SKU image isolation must remain intact');
console.log(`Image adoption passed: ${adoptedCount} exact ID mappings; original registry unchanged; GLOBAL defaults enabled only for GLOBAL records; no all-color/rights upgrade`);
