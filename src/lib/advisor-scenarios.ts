import { normalizeUseCases } from "@/lib/device-advisor-normalize";

export const commonScenarios: readonly string[] = ["学习", "办公", "剪辑", "游戏", "拍照", "通勤", "追剧"];
const combined = new RegExp(commonScenarios.join("|"), "g");

const aliases = new Map(Object.entries({
  commute: "通勤", commuting: "通勤", "daily commute": "通勤", photography: "拍照", camera: "拍照",
  photos: "拍照", navigation: "导航", "gps navigation": "导航", lightweight: "轻便", portable: "便携",
  portability: "便携", telephoto: "长焦", "telephoto photography": "长焦拍照", "zoom photography": "变焦拍照",
  battery: "续航", "battery life": "续航", "long battery life": "长续航",
  study: "学习", learning: "学习", work: "办公", office: "办公", editing: "剪辑", "video editing": "剪辑",
  gaming: "游戏", games: "游戏", streaming: "追剧", "video streaming": "追剧", reading: "阅读",
}));

/** 已知场景与按钮共用中文名称，保留用户自定义的场景。 */
export function advisorScenarios(value: unknown) {
  const items = [...new Set(normalizeUseCases(value).map(item =>
    aliases.get(item.toLowerCase().replace(/[-_]+/g, " ")) ?? item))];
  const expanded = new Set(items.flatMap(item => {
    const matches = item.match(combined);
    return matches && matches.join("") === item ? matches : [item];
  }));
  return expanded.size <= 8 ? [...expanded] : items;
}
