import type { DeviceCategory } from "@/lib/devices-db";

export type DeviceAdvisorCategory = DeviceCategory | "all";

export type DeviceAdvisorBudget = {
  min?: number;
  max?: number;
  currency?: string;
};

export type DeviceAdvisorPerformancePreference =
  | "balanced"
  | "performance"
  | "battery"
  | "portable"
  | "screen"
  | "camera"
  | "storage";

export type DeviceAdvisorInput = {
  comparisonItems?: Array<{ id: string; storage?: string; color?: string }>;
  onlySelected?: boolean;
  market?: string;
  requiredBrands?: string[];
  excludedBrands?: string[];
  excludedDeviceIds?: string[];
  requiredSoftware?: string[];
  currentDeviceIds?: string[];
  maxWeightGrams?: number;
  budget?: number | DeviceAdvisorBudget;
  category?: DeviceAdvisorCategory;
  performancePreference?: DeviceAdvisorPerformancePreference;
  useCases?: string[] | string;
  intent?: string;
  conditionPreference?: "new_only" | "used_ok" | "refurbished_ok";
  batteryPriority?: "balanced" | "high";
  interfaceNeed?: "any" | "usb_c" | "magsafe" | "pencil";
  replacementIntent?: "upgrade" | "replace" | "first_device";
  maxResults?: number;
  minMemoryGb?: number;
  minStorageGb?: number;
};

export type DeviceAdvisorDevice = {
  quoteId: string;
  deviceId: string;
  model: string;
  series: string;
  category: DeviceCategory;
  releaseYear: number;
  priceText: string;
};

export type DeviceAdvisorOutput = {
  decision?: import("@/lib/decision-types").DecisionBundle;
  answer: string;
  devices: DeviceAdvisorDevice[];
  confidence: number;
  source: "ai" | "rules";
  disclaimer: string;
};

export type DeviceAdvisorModelOutput = {
  answer: string;
  recommendedDeviceIds: string[];
  recommendedQuoteIds: string[];
  confidence: number;
};

export type Candidate = {
  deviceId: string;
  brand: string;
  model: string;
  series: string;
  category: DeviceCategory;
  releaseYear: number;
  referencePrice: number | null;
  priceText: string;
  facts: Record<string, string | number>;
  quotes: Array<{
    quoteId: string;
    priceType: "current" | "used" | null;
    sourceName?: string;
    observedAt?: string;
    referencePrice: number | null;
    priceText: string;
    facts: Record<string, string | number>;
  }>;
};

export const DEFAULT_DEVICE_ADVISOR_DISCLAIMER = "基于已收录设备数据生成，仅供参考";
export const RULES_DEVICE_ADVISOR_DISCLAIMER = "AI 不可用，当前仅按设备类型、明确的接口兼容性、已收录的对应成色价格和发布时间筛选排序；缺失价格不参与预算匹配，仅供参考";
export const MAX_SHORTLIST = 12;
export const MAX_RECOMMENDATIONS = 3;

export const CATEGORY_KEYWORDS: Record<Exclude<DeviceAdvisorCategory, "all">, string[]> = {
  watch: ["手表", "watch"],
  band: ["手环"],
  phone: ["手机", "iphone", "拍照", "通勤", "随身", "移动"],
  tablet: ["平板", "ipad", "手写", "阅读", "追剧", "笔记", "pencil"],
  laptop: ["电脑", "macbook", "办公", "开发", "编程", "出差", "创作"],
};

export const PERFORMANCE_KEYWORDS = ["性能", "游戏", "剪辑", "ai", "多任务", "重度"];
export const BATTERY_KEYWORDS = ["续航", "电池", "长续航", "外出", "通勤", "全天"];
export const PORTABLE_KEYWORDS = ["便携", "轻薄", "轻便", "随身", "通勤", "出差"];
export const SCREEN_KEYWORDS = ["屏幕", "追剧", "阅读", "观影", "大屏", "分屏"];
export const STORAGE_KEYWORDS = ["存储", "容量", "素材", "照片", "视频", "文件"];
export const CAMERA_KEYWORDS = ["拍照", "摄影", "视频", "vlog", "相机"];
