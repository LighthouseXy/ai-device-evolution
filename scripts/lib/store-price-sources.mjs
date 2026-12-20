import { createHash } from "node:crypto";

const clean = value => value?.normalize("NFKC").replace(/\s+/g, " ").trim();
const site = "https://www.apple.com.cn/shop/buy-iphone/";

export function appleFamily(target) {
  const url = new URL(target.sourceUrl);
  const code = target.model.toLowerCase().replaceAll(" ", "-");
  if (url.href !== target.sourceUrl || !url.href.startsWith(site + code.replace(/-pro-max$/, "-pro") + "/") ||
      !/\/[a-z0-9]+ch\/a$/.test(url.pathname) || url.search || url.hash) throw new Error("商品地址与机型不符");
  return code.replace(/-pro-max$/, "-pro");
}

// 商品页同时列出多种颜色、容量、分期和折抵金额，只匹配同一 SKU 链接内的一次性配置价。
export function readAppleSelection(html, target) {
  appleFamily(target);
  const items = [...html.matchAll(/<a\s+href="([^"]+)"[^>]*data-slot-name="productSelection"[^>]*>([\s\S]*?)<\/a>/gi)]
    .filter(match => match[1] === target.sourceUrl);
  if (items.length !== 1) throw new Error("未找到唯一的国行商品选项");
  if (/售罄|缺货|不可购买|预售|暂不可用|已下架/.test(items[0][0])) throw new Error("该配置无法核对在售价格");
  const block = items[0][2];
  const storage = block.match(/class="dimensionCapacity">\s*(\d+)\s*<small>(GB|TB)<\/small>/i);
  const color = clean(block.match(/class="dimensionColor">([^<]+)<\/span>/)?.[1]);
  const amounts = [...block.matchAll(/class="current_price">\s*RMB\s*([0-9,]+)\s*<\/span>/g)];
  if (!storage || storage[1] + storage[2] !== target.storage || color !== target.color) throw new Error("颜色或存储与目标不符");
  if (amounts.length !== 1 || !/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(amounts[0][1])) throw new Error("未找到唯一的商品价");
  return Number(amounts[0][1].replaceAll(",", ""));
}

export function verifyApplePage(html, target) {
  const title = clean(html.match(/property="og:title"\s+content="([^"]+)"/)?.[1]);
  const expected = clean(["购买", target.model, target.storage, target.color].join(" "));
  if (!html.includes('rel="canonical" href="' + target.sourceUrl + '"') || title !== expected) throw new Error("国行商品页身份变化，请核对商品与配置");
}

export function storeProvider(target) {
  if (/^https:\/\/www\.apple\.com\.cn\/shop\/buy-iphone\//.test(target.sourceUrl)) {
    appleFamily(target);
    return "Apple";
  }
  if (/^https:\/\/www\.opposhop\.cn\/cn\/web\/products\/\d+\.html$/.test(target.sourceUrl)) return "OPPO";
  if (/^https:\/\/shop\.vivo\.com\.cn\/product\/\d+$/.test(target.sourceUrl)) return "vivo";
  throw new Error("商品来源不在已核对的商店列表");
}

// OPPO 页面把标价和领券价分开返回。只读取公开商品信息的字面量，忽略页面脚本。
export function readOppoSelection(html, target) {
  const payload = html.split("window.__NUXT__=(function(")[1]?.split("</script>")[0];
  if (!payload) throw new Error("商品数据格式变化");
  const names = payload.slice(0, payload.indexOf(")")).split(",");
  const values = JSON.parse("[" + payload.slice(payload.lastIndexOf("}(") + 2).split("));")[0] + "]");
  if (names.length !== values.length) throw new Error("商品字段不完整");
  const fields = new Map(names.map((key, i) => [key, values[i]]));
  const field = token => fields.has(token) ? fields.get(token) : JSON.parse(token);
  const sku = target.sourceUrl.match(/(\d+)\.html$/)?.[1];
  const config = target.ram + "+" + target.storage;
  const title = [target.model, target.color, config, "官方标配"].join(" ");
  const product = payload.match(/goodsSpuName:([^,]+),goodsSkuId:([^,]+),name:([^,]+),/);
  if (!product || field(product[1]) !== target.model || String(field(product[2])) !== sku || field(product[3]) !== title)
    throw new Error("型号或商品编号变化");
  const variants = [...payload.matchAll(/\{key1:([^,]+),key2:([^,]+),key3:([^,]+),key4:[^}]+?skuId:([^,]+),stock:([^}]+)\}/g)];
  const matching = variants.filter(v => String(field(v[4])) === sku && field(v[1]) === target.color &&
    field(v[2]) === config && field(v[3]) === "官方标配");
  if (matching.length !== 1 || field(matching[0][5]) !== true) throw new Error("配置不符或缺货");
  const prices = [...payload.matchAll(/priceTag:\{skuId:[^}]*?,price:([^,]+),marketPrice:[^}]*?,currencyTag:([^,]+),[^}]*?goodsDetailPricePrefix:([^,}]+)/g)];
  if (prices.length !== 1 || field(prices[0][2]) !== "￥") throw new Error("商城标价待复核");
  const priceSku = field(prices[0][0].match(/priceTag:\{skuId:([^,]+),/)[1]);
  if (priceSku != null && String(priceSku) !== sku) throw new Error("价格与商品编号不符");
  const label = field(prices[0][3]);
  const purchase = prices[0][0].match(/,buyPrice:([^,]+),prefix:([^,]+),/);
  if (label !== "商城价" && !(label == null && purchase && field(purchase[1]) == null && !field(purchase[2])))
    throw new Error("商城活动标价待复核");
  return Number(field(prices[0][1]));
}

export function readVivoSelection(body, target) {
  const config = target.ram + "+" + target.storage;
  const title = [target.model, config, target.color].join(" ");
  const parts = body.split("\n" + title + "\n");
  if (parts.length !== 2 || !body.includes("已选： " + config + " " + target.color + " 1件") ||
      !body.includes("加入购物车立即购买") || /秒杀中|距离结束|已下架|暂时缺货|已售罄|预售中/.test(body))
    throw new Error("请核对 vivo 版本、在售状态和优惠条件");
  const prices = [...parts[1].split("\n版本\n")[0].matchAll(/^￥\s*(\d+)(?:\.00)?\s*$/gm)];
  if (prices.length !== 1) throw new Error("未找到唯一的 vivo 配置价");
  return Number(prices[0][1]);
}

export function observation(target, value, observedAt, content) {
  const provider = storeProvider(target);
  const [sourceName, condition] = {
    Apple: ["Apple 中国大陆在线商店", "全新，未登录、未下单，不含折抵换购或 AppleCare+"],
    OPPO: ["OPPO 商城", "全新，官方标配，未登录、未下单，领券及换新优惠另计"],
    vivo: ["vivo 官方商城", "全新，未登录、未下单，赠品及换新优惠另计"],
  }[provider];
  return { ...target, value, observedAt, sourceName, condition,
    sourceSnapshotHash: createHash("sha256").update(content).digest("hex") };
}

export async function readStorePage(target) {
  const provider = storeProvider(target);
  if (provider === "vivo") throw new Error("需要核对动态商品页");
  const response = await fetch(target.sourceUrl, { redirect: "error", signal: AbortSignal.timeout(20000) });
  if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) throw new Error("商品页未返回 HTML " + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  const time = new Date();
  const date = Date.parse(response.headers.get("date") ?? "");
  if (!Number.isFinite(date) || Math.abs(date - time.getTime()) > 3600000) throw new Error("商品页时间异常");
  const html = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (provider === "Apple") verifyApplePage(html, target);
  return { html, observedAt: time.toISOString() };
}
