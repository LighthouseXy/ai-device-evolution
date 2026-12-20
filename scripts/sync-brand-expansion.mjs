import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { getSourceSnapshot } from "./lib/source-snapshot.mjs";
import { sonyIdentity, readSonyCatalogueModel, readSonyGlobalModel } from "./lib/sony-expansion.mjs";
import { readExpansionPhone, readMeilan20Report } from "./lib/brand-expansion.mjs";
import { applyDelta17Fields } from "./lib/brand-delta17-fields.mjs";
const fixture=JSON.parse(await fs.readFile('scripts/fixtures/brand-expansion-targets.json','utf8'));
const options={offline:process.argv.includes('--offline')};const records=[],blocked=[];
for(const target of fixture.targets){try{const page=await getSourceSnapshot(target.url,options);records.push(target.parser==='meilan20-report'?readMeilan20Report(page):readExpansionPhone(page,target));}catch(error){blocked.push({model:target.model,brand:target.brand,sourceUrl:target.url,reason:error.message});}}
const sonyFixture=JSON.parse(await fs.readFile('scripts/fixtures/sony-catalogue-targets.json','utf8'));
const sonyJson=await getSourceSnapshot('https://www.sony.jp/xperia/assets_v2_spec/data.json?ver=20261016',options);
const modernModels=Object.values(JSON.parse(sonyJson.html).models);
for(const target of sonyFixture.targets){
 if(records.some(r=>r.device.brand==='Sony'&&sonyIdentity(r.device.modelName)===sonyIdentity(target.model)))continue;
 try{
  const releasePage=await getSourceSnapshot(target.sourceUrl,options);
  const modern=modernModels.find(m=>sonyIdentity(m.model_info.name)===sonyIdentity(target.model));
  const page=modern?sonyJson:await getSourceSnapshot(target.specUrl??target.ref,options);
  records.push(readSonyCatalogueModel(target,page,releasePage,modern));
 }catch(error){blocked.push({brand:'Sony',model:target.model,sourceUrl:target.specUrl??target.ref,reason:error.message});}
}
const globalFixture=JSON.parse(await fs.readFile('scripts/fixtures/sony-global-targets.json','utf8'));
const yearPage=await getSourceSnapshot('https://www.sony.com/electronics/support/articles/SX243901',options);
for(const target of globalFixture.targets){try{records.push(readSonyGlobalModel(target,await getSourceSnapshot(target.url,options),target.releaseSourceUrl?await getSourceSnapshot(target.releaseSourceUrl,options):yearPage));}catch(error){blocked.push({brand:'Sony',model:target.model,sourceUrl:target.url,reason:error.message});}}
assert.equal(new Set(records.map(x=>x.device.id)).size,records.length,'Duplicate model identities');
applyDelta17Fields(records, JSON.parse(await fs.readFile('scripts/fixtures/brand-delta17-field-evidence.json','utf8')));
for(const brand of ['Sony','Meizu','Smartisan']){
 const rows=records.filter(x=>x.device.brand===brand);assert.ok(rows.length,`${brand}: no verified entries`);
 const slug=brand.toLowerCase();for(const[name,value]of[[`${slug}-extension-devices-db.json`,{metadata:{version:'1.0',generatedAt:'2026-10-22',coverage:{minReleaseYear:2017,maxReleaseYear:2026,partial:true}},devices:rows.map(x=>x.device)}],[`${slug}-extension-sources.json`,{devices:rows.map(x=>x.source)}]])await fs.writeFile(`src/data/${name}`,JSON.stringify(value,null,2)+'\n');
}
await fs.writeFile('src/data/brand-expansion-coverage.json',JSON.stringify({asOf:'2026-10-22',window:[2017,2026],partial:true,verified:records.length,rejectedSources:blocked,pendingSources:[...(fixture.pendingSources??[]),...globalFixture.pending],excluded:fixture.excluded},null,2)+'\n');
console.log(`Imported ${records.length} exact models; ${blocked.length} rejected alternate sources recorded; no product images downloaded`);
