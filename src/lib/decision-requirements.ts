import type { DeviceAdvisorInput } from "@/lib/device-advisor-types";

const brandNames: Record<string, RegExp> = {
  Apple: /^(苹果|Apple|iPhone)/i, Huawei: /^(华为|Huawei)/i, Xiaomi: /^(小米|Xiaomi)/i,
  Redmi: /^(红米|Redmi)/i, Samsung: /^(三星|Samsung)/i, OPPO: /^OPPO/i, vivo: /^vivo/i,
  HONOR: /^(荣耀|Honor)/i, Sony: /^(索尼|Sony|Xperia)/i, Meizu: /^(魅族|Meizu)/i,
  Smartisan: /^(锤子|Smartisan|坚果)/i, Google: /^(Pixel|(?:Google|谷歌)\s*(?:设备|品牌|手机|平板|笔记本|手表|Pixel))/i,
};

const productNames = {
  phone: ["手机"], tablet: ["平板电脑", "平板"], laptop: ["笔记本电脑", "笔记本"],
  watch: ["智能手表", "手表"], band: ["智能手环", "手环"],
};

/** 选购时识别独立的目标品名。旧机、兼容对象及可选品牌交给后续确认。 */
export function requestedProductBrand(input: DeviceAdvisorInput) {
  const text = input.intent?.trim();
  if (!text || input.currentDeviceIds?.length || input.replacementIntent === "upgrade" || input.comparisonItems?.length) return;
  if (/在用|用的是|已有|旧机|兼容|连接|搭配|配合|对比|比较|不要|排除|不考虑|不限|也行|也可|都行|都可|或者|换成|偏好|倾向/.test(text)) return;
  const categories = input.category && input.category !== "all" ? productNames[input.category] : Object.values(productNames).flat();
  const brands = new Set<string>();
  for (const clause of text.split(/[，,、。；;！!\n]/)) {
    const product = clause.trim().replace(/^(?:请|我)?(?:想买|需要|想要|推荐|选购|购买|买)(?:一[部台款个块])?\s*/, "");
    const kind = categories.find(name => product.endsWith(name));
    if (!kind) continue;
    const name = product.slice(0, -kind.length).trim();
    if (!name) continue;
    for (const [brand, pattern] of Object.entries(brandNames)) {
      const match = product.match(pattern)?.[0];
      if (match === name || (brand === "Google" && match === product)) brands.add(brand);
    }
  }
  return brands.size === 1 ? [...brands][0] : undefined;
}

/** 排除品牌时仅接受完整品牌名，保留具体型号和服务的语义。 */
export function excludedBrandNames(text: string) {
  const result = new Set<string>();
  for (const match of text.matchAll(/(?:排除|不要|不考虑|不买|不选|不看)\s*([^，。；,!\n]+)/gi)) {
    for (const item of match[1].split(/[、和与]/)) {
      const name = item.trim().replace(/(?:的)?(?:品牌|手机|笔记本|平板|手表|手环)$/, "");
      for (const [brand, pattern] of Object.entries(brandNames)) {
        if (name && (pattern.exec(name)?.[0] === name || (brand === "Google" && /^(?:Google|谷歌)$/i.test(name)))) result.add(brand);
      }
    }
  }
  return [...result];
}

export function parseBrandRequirements(text: string) {
  const brands = new Set<string>();
  for (const match of text.matchAll(/(?:只看|只要|必须是|仅考虑)\s*([^，。；,!\n]+)/gi)) {
    for (const [brand, pattern] of Object.entries(brandNames)) if (pattern.test(match[1])) brands.add(brand);
  }
  const googleService = /(?:必须|需要|要能|只看|只要|想用|仅考虑).{0,16}(?:(?:能用|运行|兼容|支持|使用)\s*(?:Google|谷歌)|(?:Google|谷歌)\s*(?:应用|服务|软件|账号|Play)|GMS)/i.test(text)
    || /(?:必须|需要|要能|想用)\s*(?:Google|谷歌)(?:$|[，。,\s])/i.test(text);
  return { brands: [...brands], googleService };
}
