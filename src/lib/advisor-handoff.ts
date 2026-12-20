export type AdvisorHandoff = {
  intent: "buy" | "upgrade";
  category: string;
  items: Array<{ id: string; storage?: string; color?: string }>;
  currentId?: string;
  query: string;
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
