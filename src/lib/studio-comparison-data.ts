import "server-only";
import {
  allDevices, getCatalogDevice, getCatalogSeriesOptions, getDevicesByComparisonGroupKeyFlat, resolveCatalogComparisonGroupKey,
  type FlattenedDevice, type SpecField,
} from "./devices-db";
import { deviceCategories } from "./device-categories";
import { getCatalogBrandFilter, matchesCatalogBrand } from "./catalog-order";
import { getDeviceDisplayGallery } from "./device-display-images";
import { selectedDevicePhoto } from "./device-image-view";
import { formatLaunchPricesForComparison, getDeviceStorageOptions } from "./device-configurations";
import { getComparisonCount, MAX_COMPARISON_DEVICES } from "./comparison-selection";
import { getDeviceSpecFields, getDeviceSpecNote, formatDeviceSpec } from "./device-spec-fields";
import { formatCurrency } from "./number-format";
import { buildDecisionCatalog, isEstimatedOffer } from "./decision-domain";
import { choiceFor, findChoices } from "./compare-choices";
import {
  capacityLabel, colorTone, type ComparisonView, type StudioDevice, type StudioQuote,
  type StudioRow, type StudioSection, type Evidence,
} from "./studio-compare";

type Query = Record<string, string | string[] | undefined>;
const first = (value: Query[string]) => (Array.isArray(value) ? value[0] : value)?.trim() ?? "";
const seriesOptions = getCatalogSeriesOptions(2).map(({ key, brand, label, category }) => ({ key, brand, label, category }));
const rawById = new Map(allDevices.map(device => [device.id, device]));
const featured = new Set(["iphone-air","iphone-17-pro","iphone-17"]);
const defaultColors: Record<string, string> = {
  "iphone-air": "天蓝色", "iphone-17-pro": "星宇橙色", "iphone-17": "鼠尾草绿色",
  "iphone-16-pro": "沙漠色钛金属", "iphone-15-pro": "原色钛金属", "iphone-14-pro": "暗紫色",
};

function sourceFor(device: FlattenedDevice, key: string): Evidence | null {
  const raw = rawById.get(device.id) ?? rawById.get(device.editions?.[0]?.device.id ?? "");
  const field = (raw?.specs as Record<string, SpecField<unknown>> | undefined)?.[key];
  const url = field?.sourceUrl || device.sourceUrl;
  if (!/^https?:\/\//i.test(url)) return null;
  return {
    url, date: field?.verifiedAt, official: field?.sourceType === "official",
    detail: field?.note ?? field?.summaryText ?? field?.rawText?.slice(0, 360) ?? undefined,
  };
}

function offersFor(device: FlattenedDevice, storage: string | undefined, color: string | undefined, now: string): StudioQuote[] {
  const ids = device.editions?.map(item => item.device.id) ?? [device.id];
  const catalogue = buildDecisionCatalog(ids, now);
  const links = new Map(catalogue.sources.map(source => [source.id,source.sourceUrl]));
  return catalogue.offers.flatMap((offer): StudioQuote[] => {
    const kind = offer.originalPriceKind;
    if (kind === "launch" || offer.condition !== (kind === "used" ? "used" : "new")) return [];
    const configuration = offer.configurationText || "配置待核验";
    const matches = (!storage || offer.configuration?.storage === storage)
      && (!color || configuration.includes(color)) && device.market === "CN" && offer.itemPrice.currency === "CNY";
    const available = offer.stock !== "out_of_stock" && offer.stock !== "preorder" && !isEstimatedOffer(offer);
    return [{ kind, configuration, observed: offer.observedAt, terms: offer.conditionText,
      storage: offer.configuration?.storage ?? undefined, memory: offer.configuration?.memory ?? undefined,
      amount: (isEstimatedOffer(offer) ? "预估 " : "") + formatCurrency(offer.itemPrice.amount),
      source: links.get(offer.sourceId ?? ""), matches, available, stale: offer.stale }];
  }).sort((a,b) => Number(a.stale) - Number(b.stale) || Number(b.matches) - Number(a.matches) || (b.observed ?? "").localeCompare(a.observed ?? ""));
}

function presentDevice(device: FlattenedDevice, colorQuery: string, storageQuery: string, now: string): StudioDevice {
  const palette = getDeviceDisplayGallery(device.id)?.colors ?? [];
  const colors = [...new Set(palette.map(value => value.name))];
  const capacities = getDeviceStorageOptions(device);
  const wanted = colors.includes(colorQuery) ? colorQuery : defaultColors[device.id];
  const color = colors.includes(wanted) ? wanted : undefined;
  const storage = capacities.includes(storageQuery) ? storageQuery : (featured.has(device.id) ? capacities[0] : undefined);
  const option = palette.find(item => item.name === color);
  const image = option ? selectedDevicePhoto(option) ?? option.image : undefined;
  const spec = device.specs ?? {};
  const dimensions = String(spec.dimensions).match(/^(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(?:毫米|mm)$/i)?.slice(1).map(Number);
  const video = Number(String(spec.videoPlayback).match(/(\d+)\s*小时/)?.[1]) || undefined;
  const zoom = Number(String(spec.telephoto).match(/长焦[：:]\s*\d+\s*毫米焦距\s*\((\d+)\s*倍/)?.[1]) || undefined;
  const launch = device.market === "CN" && device.launchPrice != null ? formatCurrency(device.launchPrice) : "待补充";
  return { ...choiceFor(device, image), tone: colorTone(color ?? ""), color, colors, storage, capacities,
    market: device.market === "CN" ? "中国大陆" : "国际版", dimensions, weight: device.weight, video, zoom,
    series: device.comparisonGroupId, launch, starting: !!storage && capacities[0] !== storage,
    launchDetails: formatLaunchPricesForComparison(device), quotes: offersFor(device, storage, color, now) };
}

const sectionLabels: Record<string, [string, string]> = {
  case: ["机身","机身与尺寸"], screen: ["屏幕","屏幕显示"], perf: ["性能","芯片与存储"],
  cam: ["影像","相机与视频"], battery: ["续航","续航与充电"], health: ["运动","健康与运动"],
  connect: ["连接","网络与连接"], features: ["功能","功能与安全"], extras: ["配件","配件与音频"], money: ["价格","版本与价格"],
};
const categoryMap: Record<string,string> = { 机身:"case", 显示:"screen", 性能:"perf", 影像:"cam", 续航:"battery",
  连接:"connect", 健康与运动:"health", 功能:"features", 配件:"extras" };

function makeSections(raw: FlattenedDevice[], devices: StudioDevice[]): StudioSection[] {
  if (raw.length < 2) return [];
  const sections = new Map(Object.entries(sectionLabels).map(([id,[short,title]]) => {
    const value: StudioSection = { id, short, title, rows: [] };
    return [id, value];
  }));
  function add(id: string, key: string, label: string, values: string[], source?: string) {
    const row: StudioRow = { key, label, values };
    if (source) row.evidence = raw.map(device => sourceFor(device,source));
    sections.get(id)!.rows.push(row);
  }
  if (raw.every(item => featured.has(item.id))) {
    for (const [id, key, label, source, format] of phoneFields) {
      add(id,key,label,raw.map((item,i) => format(item.specs ?? {}, devices[i]) || "待补充"),source);
    }
    sections.get("cam")!.note = "焦距均为 35 mm 等效焦距。4K 帧率以主摄为准。";
    sections.get("battery")!.note = "播放时长为官方标称上限。快充采用对应功率的有线充电器。";
  } else {
    for (const field of getDeviceSpecFields(raw)) {
      const values = raw.map(device => {
        const note = getDeviceSpecNote(device, field.key);
        return [formatDeviceSpec(device, field), note].filter(Boolean).join("\n") || "待补充";
      });
      add(categoryMap[field.group] ?? "features", field.key, field.label, values, field.key);
    }
    if (raw.some(device => device.benchmarks?.some(score => score.provider === "DXOMARK" && score.metric === "camera"))) {
      add("cam","dxomark","DXOMARK 相机",raw.map(device => {
        const benchmark = device.benchmarks?.find(item => item.provider === "DXOMARK" && item.metric === "camera");
        return benchmark ? benchmark.score + " 分 · " + benchmark.protocolVersion : "待补充";
      }));
      sections.get("cam")!.note = "请在相同测试协议下比较相机分数。";
    }
  }
  add("money","region","地区",devices.map(item => item.market));
  if (devices.some(item => item.storage || item.color)) {
    add("money","configuration","配置",devices.map(item => capacityLabel(item.storage) || item.color || "全部配置"));
  }
  add("money","launch","首发价",devices.map(item => {
    if (item.starting) return item.launch + " 起";
    return item.launchDetails || item.launch;
  }),"launchPrice");
  add("money","quotes","当前报价", devices.map(item => {
    const recent = item.quotes.filter(quote => quote.kind === "current" && !quote.stale && quote.available);
    const fresh = recent.filter(quote => quote.matches);
    if (!fresh.length) return recent.length ? "其他配置有报价" : "暂无有效报价";
    const labels = fresh.map(quote => {
      const distinctMemory = fresh.some(other => other.storage === quote.storage && other.memory !== quote.memory);
      const size = distinctMemory ? [quote.memory, quote.storage].filter(Boolean).join("+") : !item.storage && quote.storage;
      return size ? size + " " + quote.amount : quote.amount;
    });
    return [...new Set(labels)].join(" / ");
  }));
  if (devices.some(item => item.quotes.some(quote => quote.kind === "used" && quote.matches))) {
    add("money","used","二手报价快照", devices.map(item => {
      const used = item.quotes.filter(quote => quote.kind === "used" && quote.matches);
      return used.length ? used.length + " 条记录" : "暂无记录";
    }));
  }
  sections.get("money")!.note = "首发价仅供参考。报价按地区、配色和容量匹配。";
  return [...sections.values()].filter(group => group.rows.length);
}

type PhoneField = [section: string, key: string, label: string, source: string,
  display: (data: NonNullable<FlattenedDevice["specs"]>, item: StudioDevice) => string | undefined];
function extract(value: unknown, pattern: RegExp, unit = "") {
  const result = String(value).match(pattern)?.[1];
  return result ? result + unit : undefined;
}
function pixels(value: unknown) {
  const number = extract(value, /(\d+)\s*万像素/);
  return number && Number(number).toLocaleString("en-US") + " 万像素";
}

// 同一代的国行技术资料使用相同字段与测试条件，可以将长段规格拆成逐项对照。
const phoneFields: PhoneField[] = [
  ["case","weight","机身重量","weight",(_, d) => d.weight + " g"],
  ["case","thickness","机身厚度","dimensions",(_,d) => d.dimensions?.[2] + " mm"],
  ["case","height","高度","dimensions",(_,d) => d.dimensions?.[0] + " mm"],
  ["case","width","宽度","dimensions",(_,d) => d.dimensions?.[1] + " mm"],
  ["case","material","机身材质","material",s => extract(s.material,/^(\S金属)/)],
  ["case","water","防尘抗水","waterResistance",s => extract(s.waterResistance,/(IP\d+)/)],
  ["screen","screenSize","屏幕尺寸","screenSize",s => s.screenSize + " 英寸"],
  ["screen","resolution","分辨率","resolution",s => extract(s.resolution,/^(\d+\s*x\s*\d+)/)?.replace("x","×")],
  ["screen","density","像素密度","resolution",s => extract(s.resolution,/(\d+\s*ppi)/i)],
  ["screen","panel","屏幕类型","displayType",s => extract(s.displayType,/(OLED|LCD)/)],
  ["screen","refreshRate","最高刷新率","refreshRate",s => s.refreshRate + " Hz"],
  ["screen","brightness","户外峰值亮度","peakBrightness",s => Number(s.peakBrightness).toLocaleString("en-US") + " 尼特"],
  ["perf","chip","芯片","chip",s => String(s.chip).replace(/\s*芯片$/, "")],
  ["perf","cpu","中央处理器","cpu",s => extract(s.cpu,/^(\d+\s*核)/)],
  ["perf","gpu","图形处理器","gpu",s => extract(s.gpu,/^(\d+\s*核)/)],
  ["perf","network","神经网络引擎","neuralEngine",s => extract(s.neuralEngine,/^(\d+\s*核)/)],
  ["perf","storage","存储容量","storage",(_,d) => d.capacities.map(capacityLabel).join(" / ")],
  ["cam","main","主摄","rearCamera",s => pixels(s.rearCamera)],
  ["cam","focal","主摄焦距","rearCamera",s => extract(s.rearCamera,/主摄[：:]\s*(\d+)\s*毫米/, " mm")],
  ["cam","aperture","主摄光圈","rearCamera",s => extract(s.rearCamera,/(ƒ\/[0-9.]+)/)],
  ["cam","wide","超广角","rearCamera",s => pixels(s.ultraWide) ?? "无"],
  ["cam","tele","独立长焦","rearCamera",(s,d) => d.zoom ? d.zoom + " 倍 · " + extract(s.telephoto,/(\d+)\s*毫米/," mm") : "无"],
  ["cam","front","前置摄像头","frontCamera",s => pixels(s.frontCamera)],
  ["cam","film","4K 视频","videoRecording",s => {
    const speeds = [...String(s.videoRecording).split("；")[0].matchAll(/(\d+)\s*fps/g)].map(match => Number(match[1]));
    return speeds.length ? "最高 " + Math.max(...speeds) + " fps" : undefined;
  }],
  ["battery","video","视频播放","videoPlayback",(_,d) => d.video + " 小时"],
  ["battery","stream","流媒体播放","batteryLife",s => extract(s.batteryLife,/流媒体视频播放[：:]\s*最长可达\s*(\d+)/, " 小时")],
  ["battery","fast","快充至 50%","chargingMethod",s => "约 " + extract(s.chargingMethod,/(\d+)\s*分钟/, " 分钟")],
  ["battery","adapter","适配器功率","chargingMethod",s => extract(s.chargingMethod,/(\d+)\s*瓦/," W 及以上")],
  ["battery","magsafe","MagSafe","hasMagSafe",s => s.hasMagSafe ? "最高 15 W" : undefined],
  ["connect","sim","双卡形式","sim",s => String(s.sim).includes("eSIM") ? "双 eSIM" : "双 nano-SIM"],
  ["connect","wifi","无线局域网","wifi",s => String(s.wifi).includes("802.11be") ? "Wi-Fi 7" : String(s.wifi)],
  ["connect","bt","蓝牙","bluetooth",s => extract(s.bluetooth,/(\d+)/,".0")],
  ["connect","port","接口","port",s => extract(s.port,/(USB-C)/)],
  ["connect","transfer","传输速率","port",s => String(s.port).replace(/.*最高可达\s*(\d+)\s*([MG]b\/s).*/,"最高 $1 $2")],
];

export function comparisonView(query: Query, now = new Date().toISOString()): ComparisonView {
  const mode = first(query.mode);
  const hasIds = Array.from({ length: MAX_COMPARISON_DEVICES }, (_,i) => "device" + (i + 1) in query).some(Boolean);
  const same = mode === "same" || (!hasIds && mode !== "cross" && Boolean(query.series || query.brand || query.window));
  const range = first(query.window);
  const result: ComparisonView = {
    category: deviceCategories.find(item => first(query.category) === item) ?? "phone",
    devices: [], sections: [], options: seriesOptions, diff: first(query.diff) === "1",
    range: range === "all" || range === "recent5" ? range : "recent3",
    suggestions: [], right: 1, secondOnly: false,
  };
  let selected: FlattenedDevice[] = [];
  if (same) {
    const series = resolveCatalogComparisonGroupKey(first(query.series));
    const requested = seriesOptions.find(item => item.key === series);
    const target = first(query.brand);
    const brand = target === "Xiaomi" && requested?.brand === "Redmi" ? "Redmi"
      : seriesOptions.some(item => matchesCatalogBrand(item.brand,target)) ? getCatalogBrandFilter(target)
      : requested?.brand ?? "Apple";
    const available = seriesOptions.filter(item => matchesCatalogBrand(item.brand,brand)
      && (!first(query.category) || item.category === result.category));
    result.series = available.find(item => item.key === series)
      ?? available.find(item => item.key === "apple.phone.iphone.pro")
      ?? available[0] ?? seriesOptions.find(item => matchesCatalogBrand(item.brand,brand)) ?? seriesOptions[0];
    result.category = result.series.category;
    const list = getDevicesByComparisonGroupKeyFlat(result.series.key);
    selected = list.slice(result.range === "all" ? 0 : result.range === "recent5" ? -5 : -3).reverse();
    result.devices = selected.map(item => presentDevice(item, "", "", now));
  } else {
    const requested = hasIds ? Array.from({ length: getComparisonCount(query) }, (_,i) => first(query["device" + (i+1)]))
      : first(query.start) === "1" ? [] : findChoices(result.category,"","",0,2).choices.map(device => device.id);
    if (!query.category) result.category = requested.map(getCatalogDevice).find(Boolean)?.category ?? result.category;
    requested.forEach((id,index) => {
      if (!id) return;
      const device = getCatalogDevice(id);
      if (!device || device.category !== result.category || selected.some(item => item.id === device.id)) {
        result.notice = "已略过重复、不同类别或未收录的机型。";
        return;
      }
      selected.push(device);
      result.devices.push(presentDevice(device,first(query["color"+(index+1)]),first(query["storage"+(index+1)]),now));
    });
    result.secondOnly = selected.length === 1 && !requested[0] && !!requested[1];
  }
  if (selected.length < 2) result.suggestions = findChoices(result.category,"","",0,6).choices.filter(device => device.id !== selected[0]?.id);
  const right = Number(first(query.right)) - 1;
  if (Number.isInteger(right) && right > 0 && right < result.devices.length) result.right = right;
  result.sections = makeSections(selected, result.devices);
  return result;
}
