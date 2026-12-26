import { decisionPreferences } from "@/lib/decision-preferences";
import type { DeviceAdvisorInput } from "@/lib/device-advisor-types";

export const ASSISTED_CALL_LIMIT = 2;

/** 结构化操作和已识别的短句可直接用目录重算。复杂描述交给模型在候选范围内取舍。 */
export function isCatalogRequest(input: DeviceAdvisorInput): boolean {
  const intent = input.intent?.trim();
  if (!intent) return true;
  if (input.onlySelected && input.comparisonItems?.length && !input.useCases?.length && !input.performancePreference) {
    return /^(?:对比|比较|看看)?(?:所选|已选)?(?:型号|设备|机型)?(?:的)?(?:差异|参数)?$/.test(intent);
  }
  const profile = decisionPreferences(input);
  if (intent.length > 80 || /适合|值不值|值得|建议|取舍|是否|要不要|为什么|还是|帮我分析|省钱|哪个|相对|如果|兼容|软件|支持|不低于.*且/.test(intent)) return false;
  if (input.replacementIntent === "upgrade" && input.currentDeviceIds?.length) {
    return profile.topics.length === 1 && profile.primary === "portable" &&
      /^(?:我|现在|手上|在用|用|的是|想|要|换|成|一|台|个|部|款|更|轻|点|的|机|器|手机|单手|握持|方便|[a-zA-Z0-9 ,，。])+$/u.test(intent);
  }
  const remaining = intent.replace(/(?:预算|元以[内下]|以[内下]|最多|上限|至少|最低|不超过|只看|不考虑|日常|优先|更重要|更看重|主要|都要|拍照|抓拍|拍小孩|拍孩子|宠物|演唱会|长焦|拍远|夜景|续航|游戏|屏幕|便携|轻便|性能|追剧|存储|内存|手机|笔记本|平板|手环|手表|推荐|买|选|打|用|和|与|的|元|块|克|[0-9]+\s*[tg]b?|[0-9，,、。 +¥￥-])/gi, "");
  return !remaining && (profile.topics.length > 0 || Boolean(input.budget || input.minStorageGb || input.minMemoryGb));
}
