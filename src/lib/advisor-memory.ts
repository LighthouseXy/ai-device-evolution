import { advisorScenarios, commonScenarios } from "./advisor-scenarios";
import { statedPriority } from "./decision-preferences";
import { excludedBrandNames, parseBrandRequirements, requestedProductBrand } from "./decision-requirements";
import { brandLabels } from "./catalog-order";
import { normalizeDeviceAdvisorInput } from "./device-advisor-normalize";
import type { DeviceAdvisorCategory, DeviceAdvisorInput } from "./device-advisor-types";
import { isRecord } from "./device-advisor-utils";

export const preferenceKey = (category: DeviceAdvisorCategory, upgrade: boolean) =>
  `advisor:preferences:v1:${category}:${upgrade ? "upgrade" : "buy"}`;

const scenarios = new Set([...commonScenarios, "导航", "轻便", "便携", "长焦", "长焦拍照", "变焦拍照", "续航",
  "长续航", "阅读", "单手握持", "减轻重量"]);
const negative = /不|无所谓|没必要|很少|偶尔|放弃|排除|别选/;

function rememberedScenarios(input: DeviceAdvisorInput) {
  const chosen = new Set(advisorScenarios(input.useCases).filter(item => scenarios.has(item)));
  const clauses = (input.intent ?? "").split(/[，,。；;！!\n]/).filter(part => !negative.test(part));
  for (const part of clauses) {
    for (const item of commonScenarios) if (part.includes(item)) chosen.add(item);
    if (!chosen.has("减轻重量") && !chosen.has("单手握持")) {
      if (/单手|握持|手小/.test(part)) chosen.add("单手握持");
      else if (/更轻|轻一点|轻点|减轻重量|太重/.test(part)) chosen.add("减轻重量");
    }
  }
  return [...chosen].slice(0, 8);
}

const brands = (items?: string[]) => items?.filter(item => Object.hasOwn(brandLabels, item) && item !== "Other");

// 只保存用户可预览的结构化字段，描述、追问、软件名称与对比候选留在当前任务。
export function advisorPreference(input: DeviceAdvisorInput) {
  const budget = input.budget;
  if (!budget || typeof budget !== "object" || budget.min === undefined || budget.max === undefined ||
    budget.currency !== "CNY" || !input.category || !input.conditionPreference || !input.batteryPriority) return null;
  const current = input.replacementIntent === "upgrade" && input.currentDeviceIds?.length === 1
    ? input.currentDeviceIds[0] : undefined;
  const { minStorageGb, minMemoryGb, maxWeightGrams, interfaceNeed } = input;
  const text = input.intent ?? "";
  const performancePreference = input.performancePreference ?? statedPriority(text);
  const parsed = parseBrandRequirements(text).brands;
  const product = requestedProductBrand(input);
  const requiredBrands = brands(input.requiredBrands ?? (parsed.length ? parsed : product ? [product] : []));
  const excludedBrands = brands(input.excludedBrands ?? excludedBrandNames(text));
  return {
    category: input.category, upgrade: input.replacementIntent === "upgrade",
    budgetMin: budget.min, budgetMax: budget.max, conditionPreference: input.conditionPreference,
    batteryPriority: input.batteryPriority, currentId: current ?? "",
    scenarios: rememberedScenarios(input),
    filters: {
      ...(minStorageGb ? { minStorageGb } : {}), ...(minMemoryGb ? { minMemoryGb } : {}),
      ...(maxWeightGrams ? { maxWeightGrams } : {}), ...(performancePreference ? { performancePreference } : {}),
      ...(interfaceNeed ? { interfaceNeed } : {}),
      ...(requiredBrands?.length ? { requiredBrands } : {}), ...(excludedBrands?.length ? { excludedBrands } : {}),
    },
  };
}
export type AdvisorPreference = NonNullable<ReturnType<typeof advisorPreference>>;

export function applicableFilters(input: DeviceAdvisorInput, saved: AdvisorPreference) {
  const filters = { ...saved.filters };
  const text = input.intent ?? "";
  if (input.requiredBrands || input.excludedBrands || parseBrandRequirements(text).brands.length ||
      requestedProductBrand(input) || excludedBrandNames(text).length || input.onlySelected) {
    delete filters.requiredBrands;
    delete filters.excludedBrands;
  }
  if (statedPriority(text) || negative.test(text)) delete filters.performancePreference;
  if (/\d\s*(克|g\b)/i.test(text)) delete filters.maxWeightGrams;
  return filters;
}

export function readPreference(raw: string, key: string) {
  if (!raw || raw.length > 4096) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value) || !isRecord(value.filters) || typeof value.upgrade !== "boolean" ||
      typeof value.currentId !== "string" || !Array.isArray(value.scenarios) ||
      !Number.isInteger(value.budgetMin) || !Number.isInteger(value.budgetMax)) return null;
    const input = normalizeDeviceAdvisorInput({
      ...value.filters, category: value.category, conditionPreference: value.conditionPreference,
      batteryPriority: value.batteryPriority, useCases: value.scenarios,
      budget: { min: value.budgetMin, max: value.budgetMax, currency: "CNY" },
      replacementIntent: value.upgrade ? "upgrade" : undefined,
      currentDeviceIds: value.currentId ? [value.currentId] : undefined,
    });
    const safe = input && advisorPreference(input);
    return safe && preferenceKey(safe.category, safe.upgrade) === key && JSON.stringify(safe) === raw ? safe : null;
  } catch { return null; }
}
