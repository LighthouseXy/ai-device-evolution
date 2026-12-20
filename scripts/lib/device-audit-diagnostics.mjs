import { isExpansionImage, assertExpansionImage, expansionEvidence } from "./brand-expansion-evidence.mjs";
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';

export function scanDiagnostics({ devices, sources, publishers, brands = [], images = {}, galleries = {}, priceObservations = {}, helpers, limits = {records:5000, fields:100000} }) {
  const errors = new Map(), checks = {}, checkedRecords = {}; let fields = 0, incomplete = false;
  const known = new Map(devices.map(d => [d.id,d])), registry = new Map(sources.map(s => [s.id,s]));
  const checkSupplement = expansionEvidence(devices, registry);
  const trusted = new Map(['official','reference'].map(t => [t,new Set(publishers.filter(p=>p.sourceType===t).flatMap(p=>p.hosts))]));
  const add = (id, field, rule, file, error, classification='needs_evidence') => {
    const key=JSON.stringify([id,field,rule]); const existing=errors.get(key);
    if(existing) { if (!existing.sourceFiles.includes(file)) existing.sourceFiles.push(file); return; }
    errors.set(key,{recordId:id,field,rule,sourceFiles:[file],error:String(error?.message ?? error),evidenceStatus:classification,classification});
  };
  const check = (id,field,rule,file,fn,classification) => { checks[rule]=(checks[rule]??0)+1; (checkedRecords[rule]??=new Set()).add(id); try { fn(); } catch(e) { if(e.code !== 'ERR_ASSERTION') incomplete=true; add(id,field,rule,file,e,classification); } };
  const tick = () => { fields++; if(fields>limits.fields) { incomplete=true; throw new Error('field limit exceeded'); } };
  if(devices.length > limits.records) return {complete:false,reason:'record limit exceeded', findings:[],recordCount:devices.length,fieldCount:0};
  const host = f => { assert.ok(['official','reference'].includes(f.sourceType)); assert.ok(typeof f.sourceUrl==='string'); assert.match(f.sourceUrl,/^https:\/\//); assert.ok(URL.canParse(f.sourceUrl)); assert.ok(trusted.get(f.sourceType)?.has(new URL(f.sourceUrl).hostname)); };
  const palette = (f,key) => {
    if(key!=='colors'||!f?.paletteEvidence) return false;
    const p=f.paletteEvidence; assert.equal(f.sourceType,'official'); assert.equal(p.verifiedAt,f.verifiedAt);
    assert.ok(p.snapshotFile.startsWith('docs/research/')&&!p.snapshotFile.split('/').includes('..'));
    const bytes=fs.readFileSync(p.snapshotFile); assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),f.sourceSnapshotHash);
    assert.ok(Array.isArray(f.value)&&f.value.length&&f.value.every(c=>bytes.toString().includes(c))); return true;
  };
  try {
    for(const d of devices) {
      const id=d.id, reg=registry.get(id), file='src/data/devices-db.json';
      if(!reg) add(id,'registry','source_registry_missing','src/data/device-sources.json','source registry missing');
      const urls = new Set(reg ? [reg.officialSpecUrl,reg.supportUrl,reg.newsroomUrl,...(reg.referenceUrls??[])].filter(Boolean) : []);
      for(const [key,f] of Object.entries(d.specs??{})) {
        tick(); const field=`specs.${key}`;
        check(id,field,'source_type_domain',file,()=>host(f),'mechanical_candidate');
        check(id,field,'registered_url',file,()=>assert.ok(urls.has(f.sourceUrl)));
        check(id,field,'evidence_semantics',file,()=>{ if(typeof f.summaryText==='string') assert.equal(f.evidenceKind,'summary'); if(f.evidenceKind==='summary') assert.ok(f.summaryText&&!f.rawText); else assert.ok(f.rawText); });
        check(id,field,'verified_date',file,()=>assert.match(f.verifiedAt,/^\d{4}-\d{2}-\d{2}$/));
        let supplement = false;
        if (f.evidenceKind === "summary" && ["brand_expansion_spec_snapshots", "expanded_core_spec_snapshots"].includes(reg?.sourcePageType)) {
          check(id, field, "supplement_binding", file, () => { supplement = checkSupplement(d, key, f); });
        }
        if (supplement && key === "launchPrice" && f.value === null) continue;
        if (!supplement && reg?.sourcePageType==='expanded_core_spec_snapshots') {
          check(id,field,'expanded_raw_registered',file,()=>assert.ok(f?.rawText&&urls.has(f.sourceUrl)));
          check(id,field,'expanded_snapshot_hash',file,()=>assert.match(f.sourceSnapshotHash,/^[a-f0-9]{64}$/));
          check(id,field,'expanded_fetch_verified',file,()=>assert.ok((f.fetchedAt||palette(f,key))&&f.verifiedAt));
        } else if(reg?.sourcePageType==='wearable_spec_snapshots') {
          check(id,field,'wearable_raw_fetch',file,()=>assert.ok(f.rawText&&(f.fetchedAt||palette(f,key))));
          check(id,field,'wearable_snapshot_hash',file,()=>assert.match(f.sourceSnapshotHash,/^[a-f0-9]{64}$/));
        } else if(!supplement && reg?.sourcePageType==='brand_expansion_spec_snapshots') {
          check(id,field,'brand_raw_fetch_registered',file,()=>assert.ok(f.rawText&&f.fetchedAt&&urls.has(f.sourceUrl)));
          check(id,field,'brand_snapshot_hash',file,()=>assert.match(f.sourceSnapshotHash,/^[a-f0-9]{64}$/));
        }
        if(key.endsWith('Price')) check(id,field,'price_field',file,()=>{ assert.ok(Number.isFinite(f.value)&&f.value>0); assert.equal(f.unit,'CNY'); if(f.sourceType==='reference'||key!=='launchPrice'){assert.equal(f.priceType,key.replace('Price','')); assert.equal(f.market,'中国大陆'); assert.ok(f.configuration); assert.ok(f.condition);} if(key!=='launchPrice'){assert.ok(helpers.priceConfig(d,f)); assert.ok(helpers.validDate(f.observedAt)); assert.ok(f.sourceName);} else if(reg?.sourcePageType==='expanded_core_spec_snapshots') assert.ok(helpers.priceConfig(d,f)); });
      }
      for(const [i,c] of (d.configurations??[]).entries()) { tick(); const f=c.evidence, field=`configurations.${i}.evidence`; if(f) check(id,field,'configuration_source_domain',file,()=>host(f),'mechanical_candidate');
        if(reg?.sourcePageType==='expanded_core_spec_snapshots') { check(id,field,'expanded_raw_registered',file,()=>assert.ok(f?.rawText&&urls.has(f.sourceUrl))); check(id,field,'expanded_snapshot_hash',file,()=>assert.match(f.sourceSnapshotHash,/^[a-f0-9]{64}$/)); check(id,field,'expanded_fetch_verified',file,()=>assert.ok((f.fetchedAt||palette(f,'configuration'))&&f.verifiedAt)); }
        if(f) check(id,field,'configuration_excerpt',file,()=>{assert.equal(f.evidenceKind,'excerpt'); assert.ok(f.rawText&&f.fetchedAt); assert.match(f.sourceSnapshotHash,/^[a-f0-9]{64}$/);});
      }
    }
    for(const brand of brands) for(const d of brand.devices) { const current=known.get(d.id); if(!current) { add(d.id,'record','brand_missing_unified',brand.file,'brand record absent from unified','manual_review'); continue; } for(const [key,field] of Object.entries(d.specs??{})) { tick(); check(d.id,`specs.${key}`,'brand_unified_difference',brand.file,()=>assert.deepEqual(field,current.specs?.[key]),'manual_review'); } }
    for (const [priceType, entries] of Object.entries(priceObservations)) for (const [id,entry] of Object.entries(entries)) for (const [i,o] of (Array.isArray(entry)?entry:[entry]).entries()) {
      tick(); const f=`${priceType}.${i}`, file='src/data/price-observations.json', d=known.get(id);
      check(id,f,'price_observation_device',file,()=>assert.ok(d));
      check(id,f,'price_observation_config',file,()=>{if(o.excludedReason !== undefined) assert.ok(typeof o.excludedReason==='string'&&o.excludedReason.trim()); else assert.ok(helpers.priceConfig(d,o));});
      check(id,f,'price_observation_value_scope',file,()=>{assert.ok(Number.isFinite(o.value)&&o.value>0); assert.ok(o.configuration&&o.condition&&o.observedAt); if(priceType==='current'&&!o.excludedReason) assert.ok(helpers.isNew(o.condition)); if(!o.excludedReason) assert.match(o.configuration,/国行|中国大陆(?:版|版本)|大陆版本/);});
      check(id,f,'price_observation_date',file,()=>assert.ok(helpers.validDate(o.observedAt)));
      check(id,f,'price_observation_host',file,()=>{assert.ok(URL.canParse(o.sourceUrl)); assert.ok(trusted.get(o.sourceType??'reference')?.has(new URL(o.sourceUrl).hostname));});
      if(i===0 && d?.brand==='Apple' && ['phone','tablet','laptop'].includes(d.category) && ['current','used'].includes(priceType)) for(const k of ['value','sourceUrl','sourceName','configuration','condition','observedAt']) check(id,f,`apple_${priceType}_sync_${k}`,file,()=>assert.equal(d.specs?.[`${priceType}Price`]?.[k],o[k]));
    }
    const validateImage = (id,image,field,color) => { tick(); const d=known.get(id), s=registry.get(id), file=field==='image'?'src/data/device-images.json':'src/data/device-image-galleries.json';
      check(id,field,'image_model',file,()=>assert.equal(image.modelName,d?.modelName),'manual_review');
      check(id,field,'image_rejected',file,()=>assert.notEqual(image.url,s?.rejectedImageCandidate?.url),'manual_review');
      if (isExpansionImage(image)) return check(id, field, 'expansion_image_binding', file, () => assertExpansionImage(id, image, color), 'manual_review');
      check(id,field,'image_registered_page',file,()=>assert.ok([...(s?.referenceUrls??[]),s?.supportUrl,s?.officialSpecUrl,d?.specs?.colors?.sourceUrl].includes(image.linkedFromUrl??image.sourceUrl)),'manual_review');
      check(id,field,'legacy_image_path',file,()=>{ if(/^\/images\/researched\/(?:validated(?:110|148)|scope8)-20261021\//.test(image.url)) helpers.validatedImage(id,image); else assert.equal(helpers.safeImageUrl(image.url),image.url); },'manual_review');
      check(id,field,'image_snapshot_hash',file,()=>assert.match(image.sourceSnapshotHash,/^[a-f0-9]{64}$/),'manual_review');
      check(id,field,'image_fetched_alt',file,()=>assert.ok(Number.isFinite(Date.parse(image.fetchedAt))&&image.alt),'manual_review');
    };
    for(const [id,image] of Object.entries(images)) validateImage(id,image,'image');
    for(const [id,g] of Object.entries(galleries)) for(const [i,color] of (g.colors??[]).entries()) if(color.image) validateImage(id,color.image,`colors.${i}.image`,color.name);
  } catch(e) { incomplete=true; add('SCAN','limit','scan_aborted','diagnostics',e,'manual_review'); }
  const findings=[...errors.values()], categories={}; for(const f of findings) categories[f.classification]=(categories[f.classification]??0)+1;
  return {complete:!incomplete,recordCount:devices.length,fieldCount:fields, findingCount:findings.length, affectedRecords:new Set(findings.map(f=>f.recordId)).size,categories, findings,
    checkCounts:checks, checkedRecords:Object.fromEntries(Object.entries(checkedRecords).map(([k,v])=>[k,v.size])), coverage:{covered:['taxonomy spec/config source type and host','quality provenance and summary semantics for selected source page types','price fields, price observations and Apple current/used synchronization checks','image validateImage predicates on current primary and gallery mappings','brand/unified spec equality'],notCovered:['all other taxonomy and data-quality rules','source-snapshot offline parser fixture matrix and imageBeforeValidationBatch replay','image licensing and redistribution rights','other price-workflow synthetic parser and sync matrix','release evidence, benchmarks, withheld fields and field gap rules']}};
}
