import type { DeviceAdvisorInput } from "@/lib/device-advisor-types";
import type { EvidenceStatus } from "@/lib/decision-domain";

export const evidenceStatusLabel: Record<EvidenceStatus, string> = {
  verified: "已核验", reported: "来源记载，非独立实测", estimated: "估计，不能当作确定事实",
  conflicting: "证据冲突，待核验", missing: "信息缺失", stale: "已过期，需刷新", failed: "核验失败",
};
const labels: Record<string, string> = {
  category: "设备类型", brand: "品牌", excludedBrand: "排除品牌", dimensions: "机身尺寸", videoRecording: "视频录制", excluded: "排除清单", storage: "存储", memory: "内存", weight: "重量",
  interface: "接口", budget: "到手预算", market: "地区", configuration: "确切配置", availability: "库存与配送",
  telephoto: "拍照需求 / 长焦", mainCamera: "拍照需求 / 主摄", rearCamera: "拍照需求 / 后摄", frontCamera: "拍照需求 / 前摄",
  batteryLife: "续航需求 / 续航记载", batteryCapacity: "续航需求 / 电池容量", chargingMethod: "续航需求 / 充电",
  chip: "性能需求 / 芯片", cpu: "性能需求 / CPU", gpu: "性能需求 / GPU",
  displayType: "屏幕需求 / 面板", screenSize: "屏幕需求 / 尺寸", refreshRate: "屏幕与性能需求 / 刷新率",
};
export function constraintLabel(key: string) { return key.startsWith("software:") ? `软件 ${key.slice(9)}` : labels[key] ?? key; }
export function requirementText(input: DeviceAdvisorInput, key: string): string {
  if (key === "storage" && input.minStorageGb) return `存储至少 ${input.minStorageGb}GB`;
  if (key === "memory" && input.minMemoryGb) return `内存至少 ${input.minMemoryGb}GB`;
  if (key === "weight" && input.maxWeightGrams) return `重量不超过 ${input.maxWeightGrams}g`;
  if (key === "budget" && input.budget !== undefined) {
    const budget = typeof input.budget === "number" ? { max: input.budget } : input.budget;
    return `到手预算 ${budget.min !== undefined ? `至少 ¥${budget.min}` : ""}${budget.min !== undefined && budget.max !== undefined ? "，" : ""}${budget.max !== undefined ? `不超过 ¥${budget.max}` : ""}`;
  }
  return constraintLabel(key);
}
