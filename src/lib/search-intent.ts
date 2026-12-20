import { searchCapacity } from "./search-capacity";
import { searchBudget } from "./search-budget";
import { modelAliases, normalizeSearch, type CatalogEntry } from "@/lib/catalog-list";
import type { DeviceCategory } from "@/lib/device-categories";
import { categoryLabels } from "@/lib/device-categories";

export type SearchIntent = {
  kind: "catalog" | "spec" | "compare" | "buy" | "upgrade" | "trend";
  ids: string[];
  suggestions: string[];
  metric?: "weight" | "screen" | "refresh" | "battery" | "camera" | "price" | "chip" | "launch" | "storage" | "size" | "date";
  category?: DeviceCategory;
  budgetMax?: number;
  budgetMin?: number;
  storageGB?: number;
  memoryGB?: number;
};

const metrics: [NonNullable<SearchIntent["metric"]>, RegExp][] = [
  ["weight", /多重|重量|多少克|更轻|轻一点|谁轻|weight/],
  ["refresh", /(?:屏幕|显示屏)?(?:刷新率|高刷|多少hz|refresh)/],
  ["screen", /屏幕|显示屏|多少英寸|screen/],
  ["battery", /电池|续航|毫安|battery/],
  ["camera", /拍照|相机|摄像头|镜头|影像|camera/],
  ["launch", /首发价|发售价|上市价|发布价/],
  ["price", /价格|多少钱|售价|报价|price/],
  ["chip", /芯片|处理器|cpu|chip/],
  ["storage", /存储|容量|硬盘|storage/],
  ["size", /尺寸|厚度|多厚|大小|size/],
  ["date", /发布日期|发布时间|上市时间|什么时候发布|哪年发布|release date/],
];

function preferences(text: string, result: SearchIntent) {
  const { storageGB, memoryGB } = searchCapacity(text);
  if (storageGB) result.storageGB = storageGB;
  if (memoryGB) result.memoryGB = memoryGB;
  const { budgetMin, budgetMax } = searchBudget(text);
  if (budgetMin) result.budgetMin = budgetMin;
  if (budgetMax) result.budgetMax = budgetMax;
}

export function createSearchResolver(devices: CatalogEntry[]) {
  const names = new Map<string, Set<string>>();
  const index = devices.map(device => {
    const aliases = modelAliases(device);
    for (const alias of aliases) {
      if (!names.has(alias)) names.set(alias, new Set());
      names.get(alias)!.add(device.id);
    }
    return { id: device.id, fields: [...aliases, ...[device.brand, device.seriesLabel, device.chip,
      categoryLabels[device.category], ...device.searchNames].map(normalizeSearch)] };
  });

  return (query: string): SearchIntent => {
    const text = query.slice(0, 256).normalize("NFKC").trim().toLowerCase();
    const result: SearchIntent = { kind: "catalog", ids: [], suggestions: [] };
    if (!text) return result;
    // 完整型号优先，保留 Magic Vs、屏幕指纹版和含斜线的款式名。
    const exact = names.get(normalizeSearch(text));
    if (exact) {
      result.suggestions = [...exact].slice(0, 6);
      if (exact.size === 1) result.ids = [...exact];
      return result;
    }
    const metric = metrics.find(([, pattern]) => pattern.test(text));
    if (metric) result.metric = metric[0];
    const category = (Object.keys(categoryLabels) as DeviceCategory[])
      .find(key => text.includes(categoryLabels[key].replace(/电脑$/, "")));
    if (category) result.category = category;
    else if (/笔电|电脑|laptop|macbook/.test(text)) result.category = "laptop";
    else if (/ipad|tablet/.test(text)) result.category = "tablet";
    preferences(text, result);

    const candidates = new Set<string>();
    let family: string | undefined;
    const upgrade = /换机|想换|换成|换到|值得换|要不要换|该不该换|升级到|值得升级|upgrade|换\s*(?:iphone|苹果|小米|华为|三星|oppo|vivo|荣耀|redmi|红米|pixel)/.test(text);
    const parts = text.replace(/^历代/, "").split(/对比|比较|和|与|跟|还是|相比|比(?=\s*(?:iphone|苹果|小米|华为|oppo|vivo|三星|荣耀|redmi|红米|pixel|\d))|以及|(?<!magic )(?<!magic)vs\.?|versus|[、/]/).filter(part => part.trim());
    for (const [position, part] of parts.slice(0, 6).entries()) {
      const cleaned = searchCapacity(part).remaining.trim().replace(/^(?:请问|我的手机是|我手上是|我手里是|目前在用|当前使用|帮我查一下|我现在用的是|我现在用|我正在用|我在用|我用的是|我用|正在用|现在用|我想从|从|查一下|查|比较|compare)\s*/, "")
        .replace(/(?:想换|值得换|要不要换|该不该换|换|升级|哪个|哪款|谁更|有什么区别|差异|的?区别|轻吗|重吗|参数|配置|怎么样|specs|历代|趋势).*$/, "")
        .replace(/[?？!。，,]+$/, "");
      let key = normalizeSearch((metric ? cleaned.split(metric[1])[0] : cleaned)
        .replace(/(?:的|有|机身|是|多少|[\s?！!。，,:;、])+$/, ""));
      if (position === 1 && family && /^\d{1,2}(?:pro(?:max)?|plus|ultra|mini|s|e)?$/.test(key)) key = family + key;
      if (!key) continue;
      const matches = names.get(key);
      if (matches?.size === 1) {
        result.ids.push(...matches);
        if (position === 0 && parts.length === 2) family = key.match(/^(iphone|xiaomi)(?=\d)/)?.[1];
      }
      if (matches) for (const id of matches) candidates.add(id);
      if (!matches) {
        let count = 0;
        for (const item of index) {
          if (item.fields.some(field => field.includes(key))) {
            candidates.add(item.id);
            if (++count === 6) break;
          }
        }
      }
    }
    result.ids = [...new Set(result.ids)];
    result.suggestions = [...new Set([...result.ids, ...candidates])].slice(0, 6);
    if (upgrade) result.kind = "upgrade";
    else if (/趋势|历代|演变|变化史|逐年|trend/.test(text)) result.kind = "trend";
    else if (result.ids.length === 2 && parts.length === 2) result.kind = "compare";
    else if (result.budgetMax || result.budgetMin || /选购|推荐|想买|买什么|买哪|求购|recommend|buy/.test(text)
      || (result.category && (result.storageGB || result.memoryGB) && !result.ids.length)) result.kind = "buy";
    else if (result.ids.length === 1 && parts.length === 1 && (metric || /参数|配置|specs/.test(text))) result.kind = "spec";
    return result;
  };
}
