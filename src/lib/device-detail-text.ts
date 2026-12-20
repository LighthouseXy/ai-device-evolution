export function cleanSeries4Dimensions(value: string) {
  const pattern = /(不锈钢|铝金属)\s*[-—]\s*(40|44)\s*毫米[；;\s]+高度[：:]\s*([\d.]+)\s*毫米[；;\s]+宽度[：:]\s*([\d.]+)\s*毫米[；;\s]+厚度[：:]\s*([\d.]+)\s*毫米/g;
  const rows = [...value.matchAll(pattern)].map(match => `${match[1]} ${match[2]}mm：${match[3]} × ${match[4]} × ${match[5]} 毫米`);
  return rows.length ? rows.join("\n") : "尺寸资料存在差异，请查看来源原文";
}

export function detailTextItems(value: string, key?: string) {
  const themed = value.replace(/\s+(?=(?:60\s*秒体检|手腕温度|健康智眼|睡眠质量评估|睡眠呼吸暂停风险评估|心电分析提示软件|健康功能|运动模式|软件功能|兼容性)[：:])/g, "\n");
  const items: string[] = [];
  let depth = 0, start = 0;
  const commaList = ["sensors", "sportsModes"].includes(key ?? "");
  for (let index = 0; index < themed.length; index++) {
    const character = themed[index];
    if ("(（[【".includes(character)) depth++;
    else if (")）]】".includes(character)) depth = Math.max(0, depth - 1);
    else if (!depth && ("；;\n".includes(character) || commaList && ",，".includes(character))) {
      const item = themed.slice(start, index).trim(); if (item) items.push(item); start = index + 1;
    }
  }
  const last = themed.slice(start).trim(); if (last) items.push(last);
  return items;
}
