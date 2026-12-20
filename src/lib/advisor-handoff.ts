import { removeCapacity } from "./search-capacity";
import { searchBudget } from "./search-budget";

export type AdvisorHandoff = {
  intent: "buy" | "upgrade";
  category: string;
  items: Array<{ id: string; storage?: string; color?: string }>;
  currentId?: string;
  query: string;
  search?: { budgetMax?: number; budgetMin?: number; storageGB?: number; memoryGB?: number };
  onlySelected: boolean;
};

export const handoffKey = (token: string) => `advisor:handoff:${token}`;
export const advisorStateKey = (scope: string, key: string) => scope ? `${scope}:${key}` : key;

export function prepareAdvisorHandoff(task: AdvisorHandoff): string {
  const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
  const currentId = task.intent === "upgrade" ? task.currentId : undefined;
  const items = task.items.filter(item => item.id !== currentId);
  try {
    window.sessionStorage.setItem(handoffKey(token), JSON.stringify({ ...task, currentId, items }));
  } catch {
    // 顾问页会提示重新填写，避免把个人需求写进地址。
  }
  return `/advisor?intent=${task.intent}&handoff=${token}`;
}

export function advisorSearchDraft(search?: AdvisorHandoff["search"]) {
  const amount = (value?: number) => value !== undefined && Number.isInteger(value)
    && value >= 0 && value <= 1_000_000_000 ? value : undefined;
  const max = amount(search?.budgetMax);
  const min = amount(search?.budgetMin) ?? (max === undefined ? 3000 : 0);
  const storage = amount(search?.storageGB);
  const memory = amount(search?.memoryGB);
  return {
    budgetMin: max !== undefined && min > max ? 0 : min,
    budgetMax: max ?? Math.max(10000, min),
    filters: { ...(storage ? { minStorageGb: storage } : {}), ...(memory ? { minMemoryGb: memory } : {}) },
  };
}

export function removeSearchStorage(text: string, storageGB: number) {
  return tidyIntent(removeCapacity(text, "storageGB", storageGB));
}

export function removeSearchMemory(text: string, memoryGB: number) {
  return tidyIntent(removeCapacity(text, "memoryGB", memoryGB));
}

function tidyIntent(text: string) {
  return text.trim().replace(/^[\s，,、]+|[\s，,、]+$/g, "").replace(/([，,、])[\s，,、]+/g, "$1").replace(/ {2,}/g, " ");
}

export function removeSearchBudget(text: string, search?: AdvisorHandoff["search"]) {
  if (!search?.budgetMax && !search?.budgetMin) return text;
  const budget = searchBudget(text);
  if (budget.budgetMax !== search.budgetMax || budget.budgetMin !== search.budgetMin) return text;
  return tidyIntent(budget.terms.reduce((value, term) => value.replace(term, ""), text));
}
