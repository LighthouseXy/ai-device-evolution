import "server-only";
import { categoryLabels, type FlattenedDevice } from "@/lib/devices-db";
import { ANALYSIS_TYPE_SET, type AiAnalysisInput, type AnalysisType, type ChangedField } from "@/lib/ai-analysis-types";
import { resolveDecisionDevice } from "@/lib/decision-domain";
import { isRecord } from "@/lib/ai-analysis-utils";

const FIELD_READERS: Array<{ label: string; read: (device: FlattenedDevice) => string | number | null | undefined }> = [
  { label: "芯片", read: device => device.chip },
  { label: "屏幕尺寸", read: device => device.screenSize },
  { label: "刷新率", read: device => device.refreshRate },
  { label: "主摄像素", read: device => device.mainCameraMp },
  { label: "长焦", read: device => device.telephoto },
  { label: "接口", read: device => device.port },
  { label: "重量", read: device => device.weight },
  { label: "首发价", read: device => device.launchPrice },
  { label: "AI 能力", read: device => device.aiFeatureLevel },
];

function valueText(value: string | number | null | undefined): string | null {
  if (value == null || value === "") return null;
  return String(value);
}

function deriveChangedFields(previous: FlattenedDevice | null, latest: FlattenedDevice | null): ChangedField[] {
  if (!previous || !latest) return [];
  return FIELD_READERS.flatMap(({ label, read }) => {
    const previousValue = valueText(read(previous));
    const currentValue = valueText(read(latest));
    return previousValue && currentValue && previousValue !== currentValue
      ? [{ label, previousValue, currentValue }]
      : [];
  }).slice(0, 6);
}

/** Rebuild all analysis facts from registered catalog IDs; client device objects are IDs only. */
export function resolveAnalysisInput(value: unknown): AiAnalysisInput | null {
  if (!isRecord(value) || !Array.isArray(value.devices) || value.devices.length === 0 || value.devices.length > 12) return null;
  const ids = value.devices.map(item => isRecord(item) && typeof item.id === "string" ? item.id.trim() : "");
  if (ids.some(id => !id)) return null;

  const resolved = ids.map(resolveDecisionDevice);
  if (resolved.some(device => device === null)) return null;
  const devices = [...new Map(resolved.map(device => [device!.id, device!.raw])).values()];
  if (!devices.length || devices.some(device => device.category !== devices[0].category || device.comparisonGroupId !== devices[0].comparisonGroupId)) return null;
  devices.sort((a, b) => a.generationOrder - b.generationOrder || a.releaseYear - b.releaseYear
    || (a.releaseDate ?? "").localeCompare(b.releaseDate ?? "") || a.id.localeCompare(b.id));

  const previousDevice = devices.at(-2) ?? null;
  const latestDevice = devices.at(-1) ?? null;
  const analysisType: AnalysisType = typeof value.analysisType === "string" && ANALYSIS_TYPE_SET.has(value.analysisType as AnalysisType)
    ? value.analysisType as AnalysisType : "generation_summary";
  const category = devices[0].category;
  return {
    seriesName: devices[0].series,
    category,
    analysisType,
    categoryLabel: categoryLabels[category],
    devices,
    latestDevice,
    previousDevice,
    changedFields: deriveChangedFields(previousDevice, latestDevice),
  };
}
