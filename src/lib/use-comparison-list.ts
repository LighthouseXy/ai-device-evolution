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
  function update(group: DeviceCategory, next: ListedDevice[]) {
    const active = next.length ? group : occupied.find(value => value !== group);
    set({ active, groups: { ...groups, [group]: next } });
  }
  function toggle(group: DeviceCategory, item: ListedDevice) {
    const current = groups[group] ?? [];
    if (contains(group, item.id)) update(group, current.filter(device => device.id !== item.id));
    else if (!full(group)) update(group, [...current, { id: item.id, model: item.model }]);
  }
  function syncEdits(group: DeviceCategory, before: ComparisonItem[], after: ListedDevice[]) {
    const current = groups[group];
    if (!current?.length || before.length !== current.length || before.some((item, i) => item.id !== current[i].id)) return;
    update(group, after.map(({ id, model, color, storage }) => ({ id, model, color, storage })));
  }
  return { category, devices, occupied, contains, full, toggle, syncEdits,
    activate: (active: DeviceCategory) => set({ ...state, active }),
    clear: () => update(category, []), href: compareHref(devices, category) };
}
