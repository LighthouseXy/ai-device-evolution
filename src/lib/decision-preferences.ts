import type { DeviceAdvisorInput, DeviceAdvisorPerformancePreference } from "@/lib/device-advisor-types";

type Topic = Exclude<DeviceAdvisorPerformancePreference, "balanced">;

export const preferenceLabels = {
  camera: "拍照", performance: "性能", battery: "续航", portable: "轻便", screen: "屏幕", storage: "存储",
} satisfies Record<Topic, string>;

export type PreferenceProfile = {
  primary?: Topic;
  topics: Topic[];
  cameraUse?: "zoom" | "action" | "night" | "portrait" | "video";
  gaming: boolean;
  grip: boolean;
};

const patterns: Record<Topic, RegExp> = {
  camera: /拍照|摄影|影像|相机|长焦|拍远|抓拍|拍娃|拍小孩|拍孩子|拍宠物|夜拍|夜景|人像|拍视频|录像|camera|vlog|演唱会/i,
  performance: /游戏|电竞|吃鸡|原神|王者荣耀|剪辑|开发|编程|性能|performance|gaming/i,
  battery: /续航|电池|待机|battery/i,
  portable: /^轻$|轻便|轻巧|轻薄|轻点|轻一点|更轻|太重|不想太重|轻的|便携|重量|压手|手小|单手|握持|窄一点|portable|出差/i,
  screen: /屏幕|追剧|screen|阅读|高刷/i,
  storage: /容量|存储|硬盘|storage/i,
};
const topics = Object.keys(patterns) as Topic[];
const deprioritized = /(?:不(?:太)?(?:在乎|在意|看重|考虑|需要|玩|打|拍)|无所谓|不用|很少|偶尔|其次|次要)/;
const emphasized = /(?:最|更|主要|首先|特别|优先|重点|第一|偏重|重视|看重|在意|首选|侧重|为主|重要|首要|经常)/;

function matchesTopic(value: string) {
  return topics.filter(key => patterns[key].test(value));
}

/** 同一句出现多个用途时，限定优先词修饰的对象。 */
export function statedPriority(text: string): Topic | undefined {
  const explicit = new Set<Topic>();
  for (const part of text.split(/[，,、。；;！!\n]|但是|但|而且/)) {
    if (deprioritized.test(part) || !emphasized.test(part)) continue;
    const matches = matchesTopic(part);
    if (matches.length === 1) explicit.add(matches[0]);
    else {
      const before = part.match(/([^和与比、及]{1,10})(?:比[^，。]{1,10})?(?:最重要|更重要|优先|第一|为主)/)?.[1];
      const after = part.match(/(?:更看重|更重视|优先考虑|优先|主要用来|最在意)([^和与及]{1,10})/)?.[1];
      const focus = matchesTopic(before ?? after ?? "");
      if (focus.length === 1) explicit.add(focus[0]);
    }
  }
  return explicit.size === 1 ? [...explicit][0] : undefined;
}

export function decisionPreferences(input: DeviceAdvisorInput): PreferenceProfile {
  const intent = input.intent ?? "";
  const cases = Array.isArray(input.useCases) ? input.useCases : [input.useCases ?? ""];
  const text = [intent, ...cases].join("，")
    .replace(/(?:不(?:太)?(?:在乎|在意|看重|考虑|需要|玩|打)|不用|从不|不)(?:拍照|打游戏|玩游戏|游戏|长焦|续航|摄影|追剧|拍视频)/g, "");
  const primary = input.performancePreference && input.performancePreference !== "balanced"
    ? input.performancePreference : statedPriority(text) ?? (input.batteryPriority === "high" ? "battery" : undefined);
  const found = new Set(matchesTopic(text));
  if (primary) found.add(primary);
  if (input.batteryPriority === "high") found.add("battery");
  const cameraUse = /长焦|拍远|演唱会/.test(text) ? "zoom" : /抓拍|拍娃|拍孩子|拍小孩|拍宠物|运动摄影/.test(text) ? "action"
    : /夜景|夜拍/.test(text) ? "night" : /人像|自拍/.test(text) ? "portrait" : /录像|拍视频|vlog/i.test(text) ? "video" : undefined;
  return {
    primary: primary ?? (found.size === 1 ? [...found][0] : undefined),
    topics: [...found], cameraUse, gaming: /游戏|电竞|吃鸡|原神|王者荣耀|gaming/i.test(text),
    grip: !cases.includes("减轻重量") && /手小|单手|握持|窄一点/.test(text),
  };
}

export function widthMm(value: unknown, unit?: string): number | undefined {
  if (typeof value !== "string" || !(unit === "mm" || /毫米|mm/i.test(value))) return;
  const dimensions = value.match(/^\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*(?:毫米|mm)?\s*$/i);
  if (!dimensions) return;
  const [, height, width, depth] = dimensions.map(Number);
  if (height >= width && width >= 40 && width <= 110 && depth < 30) return width;
}

export function preferenceFields(profile: PreferenceProfile) {
  const camera = profile.cameraUse === "action" ? ["rearCamera", "mainCamera"] : profile.cameraUse === "video"
    ? ["videoRecording", "mainCamera"] : profile.cameraUse === "portrait" ? ["mainCamera","frontCamera","telephoto"]
      : profile.cameraUse === "night" ? ["mainCamera","rearCamera"] : ["telephoto","mainCamera","rearCamera"];
  const fields: Record<Topic, string[]> = {
    camera, portable: profile.grip ? ["dimensions", "weight"] : ["weight", "dimensions"],
    performance: profile.gaming ? ["refreshRate", "chip", "gpu"] : ["chip", "cpu", "gpu"],
    screen: ["refreshRate", "screenSize", "displayType"], storage: ["configuration"], battery: ["batteryLife","batteryCapacity"],
  };
  return [...new Set([...(profile.primary ? fields[profile.primary] : []), ...profile.topics.flatMap(t => fields[t])])];
}

/** 只计算有来源的硬件匹配程度。缺少同条件测试时保留体验缺口。 */
export function scorePreferences(profile: PreferenceProfile, category: string, weight: number | null,
  storage: number | null, value: (key: string) => unknown, unit: (key: string) => string | undefined) {
  const dimensions: Record<string, number> = {};
  const basis: string[] = [];
  const has = (field: string) => Boolean(value(field)) && !/无此|不支持|^无$|^否$|^无长焦|^未配备/.test(String(value(field)));
  for (const topic of profile.topics) {
    if (topic === "portable") {
      const width = category === "phone" ? widthMm(value("dimensions"),unit("dimensions")) : undefined;
      if (weight !== null && weight > 0) {
        dimensions.portable = 1 / (1 + weight / (category === "laptop" ? 1000 : 200));
        basis.push("机身重 " + weight + " g");
      }
      if (profile.grip && width) {
        dimensions.portable = (dimensions.portable ?? 0) * 0.3 + Math.min(1, 60 / width) * 0.7;
        basis.push("机身宽 " + width + " mm");
      }
    }
    if (topic === "camera") {
      const lens = has("telephoto");
      const camera = has("mainCamera") || has("rearCamera");
      const description = [value("rearCamera"), value("mainCamera")].join(" ");
      if (profile.cameraUse === "zoom") {
        if (lens) { dimensions.camera = 1; basis.push("有长焦记录，需核对焦段"); }
      } else if (profile.cameraUse === "action" || profile.cameraUse === "night") {
        const action = profile.cameraUse === "action";
        const supported = action ? /自动对焦|相位对焦|双核对焦|追焦|\b(?:PDAF|AF)\b/i.test(description)
          : /光学防抖|光学图像防抖|OIS/i.test(description);
        if (supported && !/不支持|没有|未配备/.test(description)) {
          dimensions.camera = 1; basis.push(action ? "记录了自动对焦功能" : "记录了光学防抖功能");
        }
      } else if (profile.cameraUse === "video") {
        if (has("videoRecording")) { dimensions.camera = 1; basis.push("有视频录制规格"); }
      } else if (camera || lens) {
        dimensions.camera = (camera ? 0.5 : 0) + (lens ? 0.5 : 0);
        basis.push(lens ? "有长焦功能记录" : "有主摄或后摄资料");
      }
    }
    if (topic === "performance" || topic === "screen") {
      const hz = value("refreshRate");
      if ((topic === "screen" || profile.gaming) && typeof hz === "number" && hz > 0 && (!unit("refreshRate") || unit("refreshRate") === "Hz")) {
        dimensions[topic] = Math.min(Math.max(hz - 60, 0) / 105, 1);
        if (!basis.includes("屏幕刷新率 " + hz + " Hz")) basis.push("屏幕刷新率 " + hz + " Hz");
      }
    }
    if (topic === "battery") {
      const capacity = value("batteryCapacity");
      if (category === "phone" && typeof capacity === "number" && capacity > 0 && unit("batteryCapacity") === "mAh") {
        dimensions.battery = Math.min(capacity / 10000, 1);
        basis.push("电池容量 " + capacity + " mAh");
      }
    }
    if (topic === "storage" && storage !== null) {
      dimensions.storage = Math.min(storage, 2048) / 2048;
      basis.push("已核验本配置存储 " + storage + " GB");
    }
  }
  // 主次权重只用于同组排序，保留原始分项供条件试算。
  const score = Object.entries(dimensions).reduce((sum, [topic, score]) => sum + score * (profile.primary === topic ? 3 : 1), 0);
  return { dimensions, basis, score };
}
