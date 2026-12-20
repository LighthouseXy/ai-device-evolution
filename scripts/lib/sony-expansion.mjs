import assert from 'node:assert/strict';
import { plainText } from './zol-device.mjs';
import { expansionRecord, sourceField } from './brand-expansion.mjs';
export const cleanSonyDisplay = value => typeof value === 'string' ? [0,1].reduce(s=>s.replace(/&amp;/g,'&').replace(/&reg;/g,'®').replace(/&trade;/g,'™').replace(/&nbsp;/g,' ').replace(/&quot;/g,'"').replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))),value) : value;
export const sonyIdentity = name => name.toLowerCase().replace(/^sony\s*/, '').replace(/ace\s*2$/, 'ace ii').replace(/ace\s*3$/, 'ace iii').replace(/\s+/g,' ').trim();
export function readSonyCatalogueModel(target, page, releasePage, modern) {
  const specs = {}, rows = [];
  for (const row of page.html.matchAll(/<tr\b[^>]*>([^]*?)<\/tr>/gi)) {
    const cells=[...row[1].matchAll(/<t[dh]\b[^>]*>([^]*?)<\/t[dh]>/gi)].map(m=>plainText(m[1]));
    if(cells.length>=2)rows.push(cells);
  }
  const text=value=> typeof value==='string'?plainText(value):'';
  const row=(pattern)=>rows.find(cells=>pattern.test(cells.slice(0,-1).join(' ')))?.at(-1);
  const put=(field,raw,...args)=>{const value=args.length?args[0]:text(raw),unit=args[1];raw=text(raw);if(raw && value!==undefined && value!==null && value!=='')specs[field]=sourceField(page,value,raw,unit);};
  const general=modern?.general??{},perf=modern?.performance??{},camera=modern?.camera??{},conn=modern?.connectivity??{},misc=modern?.misc??{};
  put('chip',perf.processor_cpu??row(/^CPU$/));
  put('operatingSystem',row(/^OS$/));
  const memory=text(perf.processor_memories??row(/内蔵.*ROM.*RAM|内蔵.*RAM.*ROM/));
  if(memory){const pair=memory.match(/(\d+(?:\.\d+)?(?:GB|TB))\s*\/\s*(\d+(?:\.\d+)?(?:GB|TB))/i);if(pair){const ramFirst=Boolean(perf.processor_memories)||rows.some(c=>/RAM.*ROM/.test(c.slice(0,-1).join(' ')));put('memory',memory,pair[ramFirst?1:2]);put('storage',memory,pair[ramFirst?2:1]);}}
  const display=text(general.display??row(/^ディスプレイ/));
  put('screenSize',display,Number(display.match(/(\d+(?:\.\d+)?)インチ/)?.[1])||undefined,'inch');
  put('displayType',display,display||undefined);
  put('resolution',display,display.match(/\d{3,4}\s*[×x]\s*\d{3,4}/)?.[0]);
  const battery=text(perf.battery_capacity??row(/電池容量|バッテリー容量/));put('batteryCapacity',battery,Number(battery.match(/(\d+)\s*mAh/i)?.[1])||undefined,'mAh');
  const weight=text(general.weight??row(/^質量|^重量/));put('weight',weight,Number(weight.match(/(\d+(?:\.\d+)?)\s*g/)?.[1])||undefined,'g');
  put('dimensions',general.size??row(/^サイズ/));put('port',conn.external_device??row(/外部デバイス/));
  put('rearCamera',modern?camera.main?.lenses?.map(l=>`${l.label} ${l.specs.map(text).join(' ')}`).join('; '):row(/メインカメラ/));
  put('frontCamera',camera.resolution_front??row(/フロントカメラ/));
  put('waterResistance',misc.waterproof??row(/防水/));
  const nfc=text(misc.nfc??row(/NFC/));put('hasNFC',nfc,/^[○〇]/.test(nfc)?true:/^[×ー]/.test(nfc)?false:undefined);
  assert.ok(Object.keys(specs).length>=3,`${target.model}: insufficient model-bound specifications`);
  const family=target.model.match(/^Xperia (?:1|5|10)(?=\s|$)/)?.[0]??(/Ace/.test(target.model)?'Xperia Ace':/PRO/.test(target.model)?'Xperia PRO':'Xperia XZ');
  const variant=/Compact/.test(target.model)?'compact':/Premium/.test(target.model)?'premium':'standard';
  const id='sony-'+target.model.toLowerCase().replace(/[^a-z0-9]+/g,'-')+'-'+target.year;
  for(const field of Object.values(specs))field.value=cleanSonyDisplay(field.value);
  const record=expansionRecord({id,brand:'Sony',category:'phone',modelName:'Sony '+target.model,year:target.year,family,variant,releasePage,releaseText:String(target.year),page,specs});
  record.source.notes+=' 本条规格来源为日本市场，运营商/无锁版本以来源页面为准，不声称国行；目录年份仅精确到年。';
  return record;
}
export function readSonyGlobalModel(target,page,releasePage){
 const content=target.slug==='xperia-10'?page.html.replace(/<sup\b[^>]*>[^]*?<\/sup>/gi,''):page.html;
 const rows=new Map([...content.matchAll(/<h3\b[^>]*>([^]*?)<\/h3>\s*<p\b[^>]*>([^]*?)<\/p>/gi)].map(m=>[plainText(m[1]),plainText(m[2])]));
 let section='';for(const h of content.matchAll(/<h([23])\b[^>]*>([^]*?)<\/h[23]>/gi)){
  const label=plainText(h[2]);if(h[1]==='2'){section=label;continue;}
  const following=content.slice(h.index+h[0].length),body=following.match(/^\s*<p\b[^>]*>([^]*?)<\/p>/i)?.[1];if(body)rows.set(`${section}:${label}`,plainText(body));
 }
 assert.ok(plainText(page.html).includes(target.model),`${target.model}: wrong official model page`);
 const specs={},put=(key,label,convert=x=>x,unit)=>{const labels=Array.isArray(label)?label:[label];label=[...rows.keys()].find(k=>labels.some(want=>want.toLowerCase()===k.toLowerCase()));const raw=rows.get(label);if(!raw)return;const value=convert(raw);if(value!==undefined&&value!==null&&value!=='')specs[key]=sourceField(page,value,`${label.replace(':',' ')} ${raw}`,unit);};
 put('chip',['Processor (CPU)','Processor:CPU']);put('operatingSystem',['Operating system','Operating System:Version']);
 put('memory',['Memory and storage','Memory & Storage:RAM'],s=>s.match(/\d+\s*GB\s*RAM/i)?.[0].replace(/\s*RAM/i,'')??s.match(/^\d+\s*GB(?:\s*\d+)?$/i)?.[0].replace(/\s*\d+$/,''));
 put('storage',['Memory and storage','Memory & Storage:Internal memory'],s=>s.match(/\d+\s*GB(?:\s+eMMC)?\s+internal/i)?.[0].replace(/\s+(?:eMMC\s+)?internal/i,'')??s.match(/^\d+\s*GB(?:\s*\d+)?$/i)?.[0].replace(/\s*\d+$/,''));
 put('displayType',target.slug==='xperia-10'?['Display:Display Type']:['Design and display','Display:Display Resolution']);
 if(target.slug==='xperia-10')put('resolution',['Display:Display Resolution']);
 put('screenSize',['Design and display','Display:Display Size'],s=>Number(s.match(/(\d+(?:\.\d+)?)\s*(?:"|”|inch)/)?.[1])||undefined,'inch');
 put('batteryCapacity',['Battery','Battery:Capacity'],s=>Number(s.match(/(\d+)\s*mAh/i)?.[1])||undefined,'mAh');
 put('weight','Weight',s=>Number(s.match(/(\d+(?:\.\d+)?)\s*g/)?.[1])||undefined,'g');
 put('dimensions','Dimensions');put('frontCamera',['Front camera','Front Camera (1):Resolution']);put('rearCamera',['Main camera','Rear Camera (1):Resolution']);put('connectivity','Connectivity');
 put('port',['Connectivity','Connectivity:USB type'],s=>s.match(/USB[^,;]*/)?.[0]??(/Type-C/i.test(s)?s:undefined));put('hasNFC',['Connectivity','Connectivity:Other features'],s=>/\bNFC\b/.test(s)?true:undefined);
 assert.ok(Object.keys(specs).length>=3,`${target.model}: missing official specification body`);
 const family=target.family??(/XA1/.test(target.model)?'Xperia XA1':/XA2/.test(target.model)?'Xperia XA2':'Xperia L');
 for(const field of Object.values(specs))field.value=cleanSonyDisplay(field.value);
 const r=expansionRecord({id:'sony-'+target.slug+'-'+target.year,brand:'Sony',category:'phone',modelName:'Sony '+target.model,year:target.year,date:target.releaseDate,family,variant:/Plus/.test(target.model)?'plus':/Ultra/.test(target.model)?'ultra':'standard',releasePage,releaseText:target.releaseText??String(target.year),page,specs});
 if(target.releaseSourceType==='reference')Object.assign(r.source.releaseEvidence,{sourceType:'reference',confidence:0.8});
 r.source.notes+=target.releaseSourceUrl?' 发布/开售日期来自同时期媒体报道；规格来自英国官方支持页，不冒充国行配置。':' 年份取官方支持年表对应型号行；规格取英国官方支持页，不冒充国行配置。';return r;
}
