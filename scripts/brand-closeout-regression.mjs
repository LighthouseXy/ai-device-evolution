import assert from 'node:assert/strict';
import fs from 'node:fs';
import {loadTsModule} from './lib/load-ts-module.mjs';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const devices=read('src/data/devices-db.json').devices,photos=read('src/data/device-images.json');
const additions=devices.filter(d=>['Google','Sony','Meizu','Smartisan'].includes(d.brand));
for(const d of additions){if(photos[d.id])assert.doesNotMatch(photos[d.id].note??'',/Download failed|RuntimeError|Content-Type|Traceback|云端|抓取/i,d.id);if(d.brand==='Sony')assert.doesNotMatch(d.specs.chip?.value??'',/&(?:amp;)?(?:reg|trade|nbsp|quot);/,d.id);}
const{getComparisonGroupLabelFlat}=loadTsModule('@/lib/devices-db');
assert.equal(getComparisonGroupLabelFlat('魅族 Note','note'),'魅族 Note');
assert.equal(getComparisonGroupLabelFlat('魅族','pro'),'魅族 Pro');
for(const file of ['src/app/page.tsx','src/components/layout/SiteFooter.tsx'])assert.ok(fs.readFileSync(file,'utf8').includes('国际市场'));
const sony=devices.find(d=>d.id==='sony-xperia-10-2019');assert.equal(sony.releaseDate,'2019-02-25');
const plus=devices.find(d=>d.id==='meizu-meizu-16th-plus-2018');assert.equal(plus.releaseDate,'2018-08');assert.match(plus.specs.rearCamera.value,/1200/);
assert.ok(devices.some(d=>d.modelName==='魅族20'));assert.ok(devices.some(d=>d.modelName==='魅蓝20'));assert.notEqual(devices.find(d=>d.modelName==='魅族20').id,devices.find(d=>d.modelName==='魅蓝20').id);
console.log('Closeout regression passed: reader-facing captions, decoded Sony text, market coverage, Note label, exact missing-model evidence and distinct Meizu/Meilan identities');
