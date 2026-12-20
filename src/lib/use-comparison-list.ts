"use client";

import { MAX_COMPARISON_DEVICES } from "./comparison-selection";
import { deviceCategories, type DeviceCategory } from "./device-categories";
import { useSessionState } from "./use-session-state";
import { compareHref, type ComparisonItem } from "./studio-compare";

export type ListedDevice = ComparisonItem & { model: string };
type Lists = { active?: DeviceCategory; groups: Partial<Record<DeviceCategory, ListedDevice[]>> };
const empty: Lists = { groups: {} };

// 每个品类保留一组，所有入口共用当前标签页的手动选择。
export function useComparisonList(preferred?: DeviceCategory) {
  const [state, set] = useSessionState<Lists>("studio:comparison-lists", empty);
  const groups = state.groups;
  const occupied = deviceCategories.filter(key => groups[key]?.length);
  const category = preferred ?? state.active ?? occupied[0] ?? "phone";
  const devices = groups[category] ?? [];
  const contains = (group: DeviceCategory, id: string) => groups[group]?.some(item => item.id === id) ?? false;
  const full = (group: DeviceCategory) => (groups[group]?.length ?? 0) >= MAX_COMPARISON_DEVICES;
  function update(group: DeviceCategory, change: (current: ListedDevice[]) => ListedDevice[]) {
    // 脚本就绪后可能连续处理多次点选，每次都使用最新清单。
    set(previous => {
      const current = previous.groups[group] ?? [];
      const next = change(current);
      if (next === current) return previous;
      const groups = { ...previous.groups, [group]: next };
      const active = next.length ? group : deviceCategories.find(value => groups[value]?.length);
      return { active, groups };
    });
  }
  function toggle(group: DeviceCategory, item: ListedDevice) {
    update(group, current => {
      if (current.some(device => device.id === item.id)) return current.filter(device => device.id !== item.id);
      if (current.length >= MAX_COMPARISON_DEVICES) return current;
      return [...current, { id: item.id, model: item.model }];
    });
  }
  function syncEdits(group: DeviceCategory, before: ComparisonItem[], after: ListedDevice[]) {
    update(group, current => {
      if (!current.length || before.length !== current.length || before.some((item, i) => item.id !== current[i].id)) return current;
      return after.map(({ id, model, color, storage }) => ({ id, model, color, storage }));
    });
  }
  return { category, devices, occupied, contains, full, toggle, syncEdits,
    activate: (active: DeviceCategory) => set({ ...state, active }),
    clear: () => update(category, () => []), href: compareHref(devices, category) };
}
