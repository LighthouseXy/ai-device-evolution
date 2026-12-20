import "server-only";
import originals from "./device-image-originals.json";
import images from "@/data/device-images.json";
import galleries from "@/data/device-image-galleries.json";
import renderRepairs from "@/data/device-image-render-repairs.json";
import adoptedAssets from "@/data/adopted-image-assets.json";
import { getDeviceModelGroup, getDeviceModelName } from "@/lib/device-models";
import { allDevices } from "@/lib/devices-db";
import { reviewedDeviceViews } from "@/lib/device-image-view";

export type DeviceProductImage = {
  url: string;
  originalUrl?: string;
  alt: string;
  modelName: string;
  name?: string;
  sourceUrl: string;
  sourceName: string;
  fetchedAt?: string;
  verifiedAt?: string;
  sourceRegion?: "cn" | "global" | "unknown";
  adoptedAssetId?: string;
  sourceMarket?: string;
  referenceCaption?: string;
  referenceOnly?: boolean;
  licenseStatus?: string;
  attribution?: { title: string; sourceLabel?: string; author: string; authorUrl?: string; sourceUrl: string; licenseName: string; licenseUrl: string; changes: string; copyrightNotice?: string };
  sourceSnapshotHash?: string;
  linkedFromUrl?: string;
  previewFocus?: "top";
  imageScope?: "model_shared";
  colorScope?: "all_colors";
  viewScope?: "front_back" | "front" | "back" | "top" | "side" | "detail";
  viewEvidence?: { imageSha256: string; visualView: string; libraryFileId: string; unoccluded?: boolean; exactModelColorVerified?: boolean; pairId?: string };
  region?: "cn" | "global" | "unknown";
  regionEvidence?: { sourceUrl: string; sourceSnapshotHash: string; proofType: string };
  sku?: string;
  material?: string;
  note?: string;
  usageBoundary?: string;
};

export type DeviceImageColor = {
  name: string;
  image?: DeviceProductImage;
  references?: DeviceProductImage[];
  views?: { front?: DeviceProductImage; back?: DeviceProductImage };
};

export type DeviceImageGallery = {
  modelName: string;
  sourceUrl: string;
  sourceName: string;
  fetchedAt?: string;
  sourceSnapshotHash?: string;
  linkedFromUrl?: string;
  colorAliases?: Record<string, string>;
  displayAliases?: Record<string, string>;
  modelReferences?: DeviceProductImage[];
  fallbackImage?: DeviceProductImage;
  referenceFallback?: DeviceProductImage;
  colors: DeviceImageColor[];
};
type DeviceImageRepair = { modelId: string; originalUrl: string; originalSourceUrl: string; originalModelName: string;
  route: string; displayable: boolean; excludedFromGallery: boolean; replacement?: DeviceProductImage };
const repairRules = renderRepairs as DeviceImageRepair[];
const repairFor = (id: string, image?: DeviceProductImage) => image && repairRules.find(rule => rule.modelId === id
  && rule.originalUrl === image.url && rule.originalSourceUrl === image.sourceUrl && rule.originalModelName === image.modelName);

// 新增品牌的原图地址按 SHA-256 对应 image-ledger 和 adopted-color-assets 台账。
export function displayImageSource(image?: DeviceProductImage): DeviceProductImage | undefined {
  if (!image || process.env.NODE_ENV !== "production") return image;
  if (image.licenseStatus?.startsWith("limited_")) return undefined;
  const hash = image.url.match(/\/([a-f0-9]{64})\.\w+$/)?.[1] ?? "";
  const url = image.url.startsWith("/images/researched/")
    ? image.originalUrl ?? (originals as Record<string, string>)[hash] : image.url;
  if (!url?.startsWith("https://")) return undefined;
  const attribution = image.attribution;
  if (attribution?.licenseUrl.startsWith("/images/researched/")) {
    return { ...image, url, attribution: { ...attribution, licenseUrl: "", changes: "图片由原站提供。" } };
  }
  return url === image.url ? image : { ...image, url };
}

export function getDeviceRenderableImage(id: string, image?: DeviceProductImage): DeviceProductImage | undefined {
  const rule = repairFor(id, image);
  if (!rule || (rule.displayable !== false && rule.excludedFromGallery !== true)) return displayImageSource(image);
  return rule.route === "replace_color_image" ? displayImageSource(rule.replacement) : undefined;
}
function applyGalleryRepairs(id: string, gallery?: DeviceImageGallery): DeviceImageGallery | undefined {
  if (!gallery || (process.env.NODE_ENV !== "production" && !repairRules.some(rule => rule.modelId === id))) return gallery;
  return { ...gallery, colors: gallery.colors.flatMap(color => {
    const rule = repairFor(id, color.image);
    if (rule?.route === "exclude_color" && (rule.displayable === false || rule.excludedFromGallery === true)) return [];
    return [{ ...color, image: getDeviceRenderableImage(id, color.image),
      references: color.references?.map(image => getDeviceRenderableImage(id, image)).filter((image): image is DeviceProductImage => Boolean(image)),
      views: color.views && Object.fromEntries(Object.entries(color.views).map(([view, image]) => [view, getDeviceRenderableImage(id, image)])
        .filter(([, image]) => Boolean(image))) }];
  }) };
}

type AdoptedImageAsset = { modelId: string; color: string; image: DeviceProductImage; views?: DeviceImageColor["views"]; replacesAssetId?: string; appendReference?: boolean };
// 只补精确空槽；显式升级已登记的补充参考时保留旧图，用户新图和独立视角不覆盖。
export function applyAdoptedImageAssets(gallery: DeviceImageGallery | undefined, id: string, modelName: string | undefined,
  assets: AdoptedImageAsset[] = adoptedAssets as AdoptedImageAsset[]): DeviceImageGallery | undefined {
  for (const asset of assets) {
    if (asset.modelId !== id || asset.image.modelName !== modelName || !gallery) continue;
    if (asset.appendReference) {
      if (!asset.image.referenceOnly || asset.image.name !== asset.color || !gallery.colors.some(color => color.name === asset.color)) continue;
      gallery = { ...gallery, colors: gallery.colors.map(color => color.name === asset.color
        && ![color.image, ...(color.references ?? [])].some(photo => photo?.url === asset.image.url)
        ? { ...color, references: [...(color.references ?? []), asset.image] } : color) };
      continue;
    }
    gallery = gallery.colors.some(color => color.name === asset.color && !Object.values(color.views ?? {}).some(Boolean)
      && (!color.image || (asset.replacesAssetId && color.image.adoptedAssetId === asset.replacesAssetId && (color.image.referenceOnly || color.image.region === "global"))))
      ? { ...gallery, colors: gallery.colors.map(color => color.name === asset.color ? { ...color,
        ...(color.image ? { references: [...(color.references ?? []), color.image] } : {}),
        ...(asset.views ? { views: asset.views } : { image: asset.image }) } : color) } : gallery;
  }
  return gallery;
}

const colorFields = new Map(allDevices.map(device => [device.id, { modelName: device.modelName, market: device.market, field: device.specs.colors }]));
function completeStoredColors(id: string): DeviceImageGallery | undefined {
  const known = colorFields.get(id);
  const existing = (galleries as Record<string, DeviceImageGallery>)[id];
  const field = known?.field;
  const verifiedPalette = field?.sourceType === "official" && field.paletteEvidence?.verifiedAt === field.verifiedAt
    && field.paletteEvidence?.snapshotFile.startsWith("docs/research/");
  if (!known || !Array.isArray(field?.value) || !(field.fetchedAt || verifiedPalette) || !field.sourceSnapshotHash) return applyAdoptedImageAssets(existing, id, known?.modelName);
  const aliases = existing?.colorAliases ?? {};
  const colors = new Map<string, DeviceImageColor>();
  for (const color of existing?.colors ?? []) {
    const name = aliases[color.name] ?? color.name;
    const prior = colors.get(name);
    colors.set(name, { ...color, name, image: prior?.image ?? color.image,
      views: prior?.views || color.views ? { ...color.views, ...prior?.views } : undefined });
  }
  for (const rawName of field.value) {
    const name = aliases[rawName] ?? rawName;
    if (name.trim() && !colors.has(name)) colors.set(name, { name });
  }
  return applyAdoptedImageAssets({ ...(existing ?? { modelName: known.modelName, sourceUrl: field.sourceUrl,
    sourceName: field.sourceType === "official" ? "设备官方配色规格" : "设备配色规格来源",
    fetchedAt: field.fetchedAt, sourceSnapshotHash: field.sourceSnapshotHash }), colors: [...colors.values()] }, id, known.modelName);
}

function completeKnownColors(id: string): DeviceImageGallery | undefined {
  return applyGalleryRepairs(id, completeStoredColors(id));
}

export function getDeviceImage(id: string): DeviceProductImage | undefined {
  const photos = images as Record<string, DeviceProductImage>;
  const stored = galleries as Record<string, DeviceImageGallery>;
  const regionMatches = (image?: DeviceProductImage) => image?.region !== "global" || colorFields.get(id)?.market === "GLOBAL";
  const candidates = [getDeviceRenderableImage(id, photos[id]), ...applyGalleryRepairs(id, stored[id])?.colors.flatMap(color => [color.image,
    ...Object.values(reviewedDeviceViews(color))]) ?? []]
    .filter((image): image is DeviceProductImage => Boolean(image) && regionMatches(image) && !image?.referenceOnly);
  const preferred = chooseDefaultDeviceImage(candidates);
  if (preferred) return preferred;
  const group = getDeviceModelGroup(id);
  const reference = group && Object.keys(group.editions).flatMap(recordId => [getDeviceRenderableImage(recordId, photos[recordId]),
    ...applyGalleryRepairs(recordId, stored[recordId])?.colors.flatMap(color => [color.image, ...Object.values(reviewedDeviceViews(color))]) ?? []])
    .find(image => image && regionMatches(image) && !image.referenceOnly);
  return reference ? { ...reference, colorScope: undefined, imageScope: "model_shared", note: "同型号其他版本的参考图；不代表当前版本外观或全部配色。" } : undefined;
}

export function chooseDefaultDeviceImage(candidates: DeviceProductImage[]) {
  const priority = (image: DeviceProductImage) => {
    try {
      const host = new URL(image.sourceUrl).hostname;
      if (/(^|\.)(apple\.com(?:\.cn)?|mi\.com|samsung\.com\.cn|huawei\.com|oppo\.com|opposhop\.cn|vivo\.com\.cn|honor\.com)$/.test(host)) return 0;
      if (/(^|\.)(jd\.com|tmall\.com|taobao\.com|pinduoduo\.com|yangkeduo\.com)$/.test(host)) return 1;
    } catch { /* 没有来源身份时不提升优先级。 */ }
    return 2;
  };
  const ordered = candidates.filter(image => !image.referenceOnly).sort((left, right) => priority(left) - priority(right));
  return ordered.find(image => image.colorScope === "all_colors")
    ?? ordered.find(image => image.viewScope === "front_back")
    ?? ordered[0];
}

export function getDeviceImageGallery(id: string): DeviceImageGallery | undefined {
  const group = getDeviceModelGroup(id);
  if (!group) return completeKnownColors(id);
  const photos = images as Record<string, DeviceProductImage>;
  const first = completeKnownColors(group.id) ?? photos[group.id]
    ?? Object.keys(group.editions).map(recordId => completeKnownColors(recordId) ?? photos[recordId]).find(Boolean);
  if (!first) return undefined;
  return { ...first, modelName: getDeviceModelName(id)!, colors: Object.entries(group.editions).flatMap(([recordId, label]) => {
    const colors = completeKnownColors(recordId)?.colors;
    // 无准确颜色图时保留该款式主图，但不能给它猜一个颜色名称。
    if (!colors?.length) return [{ name: label, image: photos[recordId] }];
    const entries = colors.map(color => ({ ...color, name: label.includes(color.name) ? label : `${label} · ${color.name}` }));
    const primary = photos[recordId];
    const identity = (url: string) => url.replace(/_\d+x\d+(?=\/)/, "");
    // 型号默认合集已经单独展示，不再重复成为一项“配色参考图”。
    if (primary && !(recordId === group.id && primary.colorScope === "all_colors")
      && !colors.some(color => [color.image, ...Object.values(color.views ?? {})].some(image => image && identity(image.url) === identity(primary.url)))) {
      entries.push({ name: `${label} · 参考图`, image: primary });
    }
    return entries;
  }) };
}

export const getDeviceSourceImageGallery = (id: string) => completeKnownColors(id);
