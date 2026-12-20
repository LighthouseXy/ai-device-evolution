import assert from "node:assert/strict";
import { plainText, zolRows, readRelease, readZolOptionalSpecs, readZolCameraSpecs } from "./zol-device.mjs";

export const expansionRequiredFields = {
  phone: ["chip", "memory", "storage", "launchPrice", "displayType", "port", "rearCamera", "frontCamera"],
  tablet: ["chip", "memory", "storage", "launchPrice", "screenSize", "displayType", "resolution", "port"],
  laptop: ["chip", "memory", "storage", "launchPrice", "screenSize", "displayType", "resolution"],
  watch: ["displayType", "resolution", "batteryLife", "waterResistance", "compatibility"],
  band: ["screenSize", "displayType", "resolution", "batteryLife", "waterResistance", "compatibility"],
};
const manufacturerSource = url => ['support.google.com','blog.google','www.sony.jp','www.sony.co.uk','www.sony.com','www.meizu.com','detail.meizu.com','www.smartisan.com','www.flyme.com'].includes(new URL(url).hostname);
export const sourceField = (page, value, rawText, unit, official = true) => ({ value, ...(unit ? { unit } : {}), rawText,
  evidenceKind: "excerpt", sourceUrl: page.url, sourceType: official ? "official" : "reference", confidence: official ? 1 : 0.8,
  verifiedAt: page.fetchedAt.slice(0, 10), fetchedAt: page.fetchedAt, sourceSnapshotHash: page.sha256 });
export function expansionRecord({ id, brand, category, modelName, year, date, family, variant = "standard", market = "GLOBAL", releasePage, releaseText, page, specs }) {
  assert.ok(Number.isInteger(year) && year >= 2017 && year <= 2026, "Outside the approved ten-calendar-year window");
  assert.ok(!date || date.slice(0, 4) === String(year));
  assert.ok(plainText(releasePage.html).includes(releaseText), "Release evidence must occur in the captured source");
  const identity = `${brand.toLowerCase()}.${market.toLowerCase()}.${category}.${family.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-") || "number"}.${variant}`;
  const device = { id, brand, market, category, modelName, series: family, family, variant, generation: String(year), generationOrder: 1,
    releaseYear: year, ...(date ? { releaseDate: date } : {}), comparisonGroupId: identity, specs, computed: {} };
  const source = { id, brand, market, category, modelName, releaseYear: year, ...(manufacturerSource(page.url) ? { officialSpecUrl: page.url } : {}),
    referenceUrls: [...new Set([page.url, releasePage.url])], sourceStatus: "verified", sourcePageType: "brand_expansion_spec_snapshots",
    releaseEvidence: sourceField(releasePage, year, releaseText, undefined, manufacturerSource(releasePage.url)),
    releaseDatePrecision: date?.length === 10 ? "day" : date?.length === 7 ? "month" : "year",
    fieldGaps: expansionRequiredFields[category].filter(key => specs[key]?.value == null).map(field => ({field, reason: field === "launchPrice"
      ? "未核实本具体配置的历史首发价；不将电商当前报价或海外换汇伪装为国行首发价"
      : "已核实型号与发布时间，本来源未提供可明确绑定的该字段；留空，不推测"})),
    notes: "新增品牌资料；规格与来源地区/网络版本按原文保留。功能、颜色与容量不同不重复计型号；缺失图片与参数保持待补，不以相似型号替代。" };
  return { device, source };
}
export function readExpansionPhone(page, target) {
  const rows = zolRows(page.html), title = plainText(page.html.match(/<h1\b[^>]*>([^]*?)<\/h1>/i)?.[1] ?? "");
  const key = text => text.normalize("NFKC").replace(/移动|科技|\s|[()（）]/g, "").toLowerCase();
  assert.ok(key(title).startsWith(key(target.model)), "Parameter page belongs to a different model");
  const release = readRelease(rows, { minYear: 2017, asOf: "2026-10-22" })
    ?? (target.releaseDateLabel && rows.has(target.releaseDateLabel) ? readRelease(new Map([["发布时间", rows.get(target.releaseDateLabel)]]), { minYear: 2017, asOf: "2026-10-22" }) : null);
  assert.ok(release, "No in-window release date in this source");
  const specs = { ...readZolOptionalSpecs(page), ...readZolCameraSpecs(page) };
  const assign = (field, labels, convert = text => text, unit) => {
    const label = labels.find(label => rows.has(label)); if (!label) return;
    const raw = rows.get(label), value = convert(raw);
    if (value !== undefined && value !== null && value !== "") specs[field] = sourceField(page, value, `${label} ${raw}`, unit, false);
  };
  assign("chip", ["CPU型号"]); assign("memory", ["RAM容量"], text => text.match(/\d+(?:\.\d+)?\s*(?:GB|TB)/i)?.[0].replace(/\s/g, ""));
  assign("storage", ["ROM容量"], text => text.match(/\d+(?:\.\d+)?\s*(?:GB|TB)/i)?.[0].replace(/\s/g, ""));
  assign("screenSize", ["屏幕尺寸", "主屏尺寸"], text => Number(text.match(/\d+(?:\.\d+)?/)?.[0]) || undefined, "inch");
  assign("displayType", ["屏幕材质", "主屏材质"]); assign("resolution", ["分辨率", "主屏分辨率"]);
  assign("batteryCapacity", ["电池容量"], text => Number(text.match(/\d{3,5}(?=\s*mAh)/i)?.[0]) || undefined, "mAh");
  assign("weight", ["重量"], text => Number(text.match(/\d+(?:\.\d+)?/)?.[0]) || undefined, "g");
  assign("operatingSystem", ["操作系统"]); assign("port", ["机身接口", "充电接口"]);
  assign("hasNFC", ["NFC"], text => /^支持(?:[，,、\s]|$)/.test(text) ? true : /^不支持/.test(text) ? false : undefined);
  // Pixel counts can be shown without inventing lens roles when the source omits camera names.
  const pixelRow = rows.get("像素");
  if (pixelRow) for (const [side, field] of [["后置", "rearCamera"], ["前置", "frontCamera"]]) {
    const parts = [...pixelRow.matchAll(/((?:后置|前置)摄像头\d+)：(.+?)(?= (?:后置|前置)摄像头\d+：|$)/g)]
      .filter(match => match[1].startsWith(side)).map(match => `${match[1]}：${match[2]}`);
    if (!specs[field] && parts.length) specs[field] = sourceField(page, parts.join("；"), `像素 ${pixelRow}`, undefined, false);
  }
  // An old catalog's live price is not a historical launch price.
  delete specs.launchPrice;
  const modelName = target.brand === "Sony" ? target.model.replace(/^索尼移动|^索尼/, "Sony ")
    : target.brand === "Smartisan" ? target.model.replace(/^锤子科技/, "") : target.model.replace(/^魅族(?=魅蓝)/, "");
  const slug = target.slug ?? modelName.replace(/^Sony\s+/i, "").normalize("NFKC").toLowerCase().replace(/魅族|魅蓝/g, "meizu-").replace(/坚果/g, "nut-").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const family = target.brand === "Sony" ? modelName.match(/Xperia\s+(?:1|5|10)(?=\s|$)/i)?.[0] ?? "Xperia"
    : target.brand === "Smartisan" ? /Pro/i.test(modelName) ? "坚果 Pro" : /R\d/.test(modelName) ? "坚果 R" : "坚果" : /魅蓝/.test(modelName) ? "魅蓝" : /Lucky/i.test(modelName) ? "魅族 Lucky" : /Note/i.test(modelName) ? "魅族 Note" : "魅族";
  const variant = target.brand === "Sony" ? /Compact/i.test(modelName) ? "compact" : /Plus/i.test(modelName) ? "plus" : "standard"
    : /Pro/i.test(modelName) ? "pro" : /Plus/i.test(modelName) ? "plus" : /INFINITY/i.test(modelName) ? "infinity" : /Note/i.test(modelName) ? "note" : "standard";
  return expansionRecord({id:`${target.brand.toLowerCase()}-${slug}-${release.year}`,brand:target.brand,category:"phone",modelName,year:release.year,date:release.date,
    family,variant,market:target.brand==="Sony"?"GLOBAL":"CN",releasePage:page,releaseText:release.entry.value,page,specs});
}
export function readMeilan20Report(page) {
 const text=plainText(page.html.replace(/&(?:ensp|emsp|nbsp);/g,' '));
 assert.ok(text.includes('魅蓝 20')&&text.includes('2024-07-16'),'Wrong model or announcement');
 const specs={};
 const put=(key,value,pattern,unit)=>{const raw=text.match(pattern)?.[0];assert.ok(raw,`${key}: missing excerpt`);specs[key]=sourceField(page,value,raw,unit,false);};
 put('memory','6GB',/6GB\+128GB/);put('storage','128GB',/6GB\+128GB/);
 put('batteryCapacity',5010,/5010mAh/,'mAh');put('rearCamera','5000万像素主摄',/5000\s*万像素高清主摄像头/);put('frontCamera','800万像素',/800\s*万像素前置摄像头/);
 put('operatingSystem','Flyme AIOS',/Flyme\s*AIOS/);
 const row=expansionRecord({id:'meizu-meilan-20-2024',brand:'Meizu',market:'CN',category:'phone',modelName:'魅蓝20',year:2024,date:'2024-07-16',family:'魅蓝',releasePage:page,releaseText:'2024-07-16',page,specs});
 row.source.notes+=' 2024-07-16为发布报道日期，报道注明7月22日开售。只录明确6GB+128GB配置；芯片具体型号、屏幕材质与尺寸仍待官方证据，不根据近似版本补齐。';return row;
}
