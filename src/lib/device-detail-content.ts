import type { FlattenedDevice } from "@/lib/devices-db";
import { formatDeviceSpec, getDeviceSpecFields, getDeviceSpecNote } from "@/lib/device-spec-fields";

export function detailContent(device: FlattenedDevice) {
  let rows = getDeviceSpecFields([device]).map(field => {
    const note = String(getDeviceSpecNote(device, field.key) ?? "");
    return { ...field, value: formatDeviceSpec(device, field), note: /冲突|不一致|来源存在差异/.test(note) ? `资料存在差异：${note}` : note };
  });
  for (const [first, second, label, evidence] of [
    ["batteryLife", "wirelessWebBrowsing", "无线上网", /无线上网/],
    ["chargingMethod", "powerAdapter", "电源适配器", /电源适配器/],
  ] as const) {
    const left = rows.find(row => row.key === first), right = rows.find(row => row.key === second);
    if (left && right && left.value.replace(/\s/g, "") === right.value.replace(/\s/g, "") && evidence.test(left.value)) {
      rows = rows.filter(row => row.key !== second).map(row => row.key === first ? { ...row, label } : row);
    }
  }
  const repeated = new Map<string, typeof rows>();
  for (const row of rows) if (row.note && /健康记录、研究和风险提示不等于医疗诊断|配置|SKU|容量|价格|组合|独立单值|多值ROM|可选值|发布原文明确对应本型号；不继承冲突字段/.test(row.note)) repeated.set(row.note, [...(repeated.get(row.note) ?? []), row]);
  const notes = [...repeated].filter(([, fields]) => fields.length > 1).map(([note, fields]) => ({ note, labels: fields.map(field => field.label), group: fields.find(field => field.group === "健康与运动")?.group ?? fields[0].group }));
  return { rows: rows.map(row => notes.some(shared => shared.note === row.note) ? { ...row, note: "" } : row), notes };
}

export function hasEditionDifferences(device: FlattenedDevice) {
  const editions = device.editions ?? [];
  return editions.length > 1 && getDeviceSpecFields([device]).some(field => field.key !== "colors" && new Set(editions.map(edition => `${formatDeviceSpec(edition.device, field)}\u0000${getDeviceSpecNote(edition.device, field.key) ?? ""}`)).size > 1);
}
