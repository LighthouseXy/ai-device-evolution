const brandNames: Record<string, RegExp> = {
  Apple: /^(苹果|Apple|iPhone)/i, Huawei: /^(华为|Huawei)/i, Xiaomi: /^(小米|Xiaomi)/i,
  Redmi: /^(红米|Redmi)/i, Samsung: /^(三星|Samsung)/i, OPPO: /^OPPO/i, vivo: /^vivo/i,
  HONOR: /^(荣耀|Honor)/i, Sony: /^(索尼|Sony|Xperia)/i, Meizu: /^(魅族|Meizu)/i,
  Smartisan: /^(锤子|Smartisan|坚果)/i, Google: /^(Pixel|(?:Google|谷歌)\s*(?:设备|品牌|手机|平板|笔记本|手表|Pixel))/i,
};

export function parseBrandRequirements(text: string) {
  const brands = new Set<string>();
  for (const match of text.matchAll(/(?:只看|只要|必须是|仅考虑)\s*([^，。；,!\n]+)/gi)) {
    for (const [brand, pattern] of Object.entries(brandNames)) if (pattern.test(match[1])) brands.add(brand);
  }
  const googleService = /(?:必须|需要|要能|只看|只要|想用|仅考虑).{0,16}(?:(?:能用|运行|兼容|支持|使用)\s*(?:Google|谷歌)|(?:Google|谷歌)\s*(?:应用|服务|软件|账号|Play)|GMS)/i.test(text)
    || /(?:必须|需要|要能|想用)\s*(?:Google|谷歌)(?:$|[，。,\s])/i.test(text);
  return { brands: [...brands], googleService };
}
