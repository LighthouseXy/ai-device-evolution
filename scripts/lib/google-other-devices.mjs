import assert from "node:assert/strict";
import { plainText } from "./zol-device.mjs";
import { googleArticle } from "./google-device.mjs";
import { sourceField, expansionRecord } from "./brand-expansion.mjs";
const clean = html => plainText(html.replace(/<sup\b[^>]*>[^]*?<\/sup>/gi, ""));
function tableFields(html) {
  const fields = new Map(); let label;
  for (const row of html.matchAll(/<tr\b[^>]*>([^]*?)<\/tr>/gi)) {
    const cells = [...row[1].matchAll(/<(?:th|td)\b[^>]*>([^]*?)<\/(?:th|td)>/gi)].map(m => clean(m[1]));
    if (cells.length === 2) { label = cells[0]; fields.set(label, [...fields.get(label) ?? [], cells[1]]); }
    else if (cells.length === 1 && label) fields.get(label).push(cells[0]);
  }
  return fields;
}
function publication(page, year) {
  const text = clean(page.html), match = [...text.matchAll(/(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+20\d{2}/g)].find(m => m[0].includes(String(year)));
  assert.ok(match, "Official announcement date missing");
  const date = new Date(match[0]).toISOString().slice(0, 10); assert.ok(date <= "2026-10-22"); return {date,text:match[0]};
}
export function readGoogleWatches(page, releases) {
  const result=[];
  for (const table of page.html.matchAll(/<table\b[^>]*>([^]*?)<\/table>/gi)) {
    const fields=tableFields(table[1]); if(!fields.has('Chip'))continue;
    const heading=clean(page.html.slice(Math.max(0,table.index-700),table.index));
    const model=[...heading.matchAll(/Google Pixel Watch(?:\s+([2-5]))? specifications/g)].at(-1)
      ?? clean(table[1]).match(/Google Pixel Watch(?:\s+([2-5]))?/); if(!model)continue;
    const gen=Number(model[1]??1),year=2021+gen,releasePage=releases.get(gen); assert.ok(releasePage);
    const published=publication(releasePage,year),sizes=gen>=3?[41,45]:[41];
    for(const size of sizes){
      const specs={}; const assign=(key,pattern,transform=text=>text,unit)=>{
        const row=[...fields].find(([label])=>pattern.test(label)); if(!row)return;
        const raw=row[1].join('; '),parts=raw.split(/(?=Google Pixel Watch)/g),specific=parts.find(part=>new RegExp(`${size}\\s*mm`).test(part));
        const value=transform(specific??raw); if(value!==undefined&&value!==null&&value!=='')specs[key]=sourceField(page,value,`${row[0]} ${raw}`,unit);
      };
      specs.caseSize=sourceField(page,`${size} mm`,`${size} mm`);
      assign('wearableChip',/^Chip$/); assign('operatingSystem',/^OS$/); assign('onboardStorage',/^Storage and [Mm]emory$/);
      assign('compatibility',/^Compatibility$/); assign('sensors',/^Sensors$/); assign('positioning',/^GPS$/);
      assign('connectivity',/^Connectivity$/); assign('hasNFC',/^Connectivity$/,text=>/\bNFC\b/.test(text)?true:undefined);
      assign('displayType',/^Display$/); assign('waterResistance',/Durability|resistance/);
      assign('material',/^Materials/); assign('dimensions',/^Dimensions/);
      assign('wearableWeight',/^Dimensions/,text=>text.match(/Weight:\s*\d+(?:\.\d+)?\s*g[^;]*/)?.[0]);
      assign('batteryCapacity',/^Power/,text=>Number(text.match(/(\d+)\s*mAh/)?.[1])||undefined,'mAh');
      assign('batteryLife',/^Power/,text=>[...text.matchAll(/(?:Up to\s+)?\d+\s+hours[^;]*?(?=Quick Charge|Charging speed|Google Pixel|$)/gi)].map(m=>m[0]).join('; '));
      assign('chargingMethod',/^Power/,text=>text.match(/(?:Quick|Magnetic|USB-C)[^;]*?(?:Dock|Cable)/i)?.[0]);
      result.push(expansionRecord({id:`google-pixel-watch-${gen}-${size}-${year}`,brand:'Google',category:'watch',modelName:`Google Pixel Watch ${gen} ${size}mm`,year,date:published.date,
        family:'Pixel Watch',variant:`${size}mm`,releasePage,releaseText:published.text,page,specs}));
    }
  }
  assert.equal(result.length,8,'Five real generations; LTE is an attribute, not a duplicate model');
  assert.equal(new Set(result.map(row=>row.device.id)).size,8,'Each generation and size must have a unique identity'); return result;
}
export function readGoogleTablet(page,releasePage){
 const fields=tableFields(page.html),specs={},published=publication(releasePage,2023);
 const assign=(key,pattern,transform=text=>text,unit)=>{const row=[...fields].find(([label])=>pattern.test(label));if(!row)return;const raw=row[1].join('; '),value=transform(raw);if(value!==undefined&&value!==null&&value!=='')specs[key]=sourceField(page,value,`${row[0]} ${raw}`,unit);};
 assign('chip',/^Processors$/);assign('memory',/^Memory/,text=>text.match(/\d+\s*GB(?=\s+LPDDR)/)?.[0].replace(/\s/g,''));
 assign('storage',/^Memory/,text=>text.match(/\d+\s*&\s*\d+\s*GB/)?.[0].replace(/\s/g,'').replace(/(\d+)&(\d+)GB/,'$1GB / $2GB'));
 assign('displayType',/^Display$/);assign('screenSize',/^Display$/,text=>Number(text.match(/(\d+(?:\.\d+)?)-inch/)?.[1])||undefined,'inch');assign('resolution',/^Display$/,text=>text.match(/\d{3,4}x\d{3,4}/)?.[0]);
 assign('frontCamera',/^Front camera$/);assign('rearCamera',/^Rear camera$/);assign('port',/^Ports$/);assign('connectivity',/^Connectivity$/);
 return expansionRecord({id:'google-pixel-tablet-2023',brand:'Google',category:'tablet',modelName:'Google Pixel Tablet',year:2023,date:published.date,family:'Pixel Tablet',releasePage,releaseText:published.text,page,specs});
}
export function readGoogleBook(page,releasePage,go=false){
 const text=clean(googleArticle(page.html)),year=go?2019:2017,published=publication(releasePage,year),specs={};
 const labels=['Dimensions','Weight','Display','Processor','Memory (RAM)','Storage','Battery','Materials','Color','Wireless','Audio','Keyboard','Trackpad','Camera','Sensors','Ports'];
 const segment=label=>{const at=text.indexOf(label);if(at<0)return;const end=labels.filter(x=>x!==label).map(x=>text.indexOf(x,at+label.length)).filter(x=>x>at).sort((a,b)=>a-b)[0]??text.length;return text.slice(at+label.length,end).replace(/;\s*$/,'').trim();};
 for(const[key,label]of[['chip','Processor'],['memory','Memory (RAM)'],['storage','Storage'],['displayType','Display'],['dimensions','Dimensions'],['port','Ports'],['wifi','Wireless'],['webcam','Camera']]){
   const raw=segment(label);if(!raw)continue;let value=raw;if(['memory','storage'].includes(key))value=[...new Set([...raw.matchAll(/(\d+)\s*(GB|TB)/g)].map(m=>m[1]+m[2]))].join(' / ');
   specs[key]=sourceField(page,value,`${label} ${raw}`);
 }
 return expansionRecord({id:go?'google-pixelbook-go-2019':'google-pixelbook-2017',brand:'Google',category:'laptop',modelName:go?'Google Pixelbook Go':'Google Pixelbook',year,date:published.date,family:go?'Pixelbook Go':'Pixelbook',releasePage,releaseText:published.text,page,specs});
}
export function readGoogleSlate(page){
 const text=clean(googleArticle(page.html)),published=publication(page,2018),specs={};
 const camera=text.match(/It includes 8MP cameras on both the rear and front[^.]*\./)?.[0];
 assert.ok(camera,'Pixel Slate camera evidence missing');
 specs.rearCamera=sourceField(page,'8MP',camera);specs.frontCamera=sourceField(page,'8MP',camera);
 const display=text.match(/The all-new Molecular Display[^.]*\./)?.[0];
 if(display)specs.displayType=sourceField(page,'Molecular Display',display);
 const os=text.match(/Pixel Slate is powered by a reimagined Chrome OS[^.]*\./)?.[0];
 if(os)specs.operatingSystem=sourceField(page,'Chrome OS',os);
 const battery=text.match(/Pixel Slate comes with up to 12 hours of battery life[^.]*\./)?.[0];
 if(battery)specs.batteryLife=sourceField(page,'Up to 12 hours (typical mixed usage)',battery);
 return expansionRecord({id:'google-pixel-slate-2018',brand:'Google',category:'tablet',modelName:'Google Pixel Slate',year:2018,date:published.date,family:'Pixel Slate',releasePage:page,releaseText:published.text,page,specs});
}
