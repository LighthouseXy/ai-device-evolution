import type { DeviceImageColor, DeviceProductImage } from "@/lib/device-images";

export type DeviceImageView = "reference" | "front" | "back";

// 普通独立视角沿用国行SKU门槛；另行核验的采用素材可记录视角，地区仍独立待审。
export function reviewedDeviceViews(color?: DeviceImageColor) {
  const accepted: { front?: DeviceProductImage; back?: DeviceProductImage } = {};
  for (const view of ["front", "back"] as const) {
    const image = color?.views?.[view];
    const cnSku = image?.region === "cn" && image.sku?.trim();
    const reviewedAsset = image?.region === "unknown" && image.adoptedAssetId && image.url.startsWith("/images/researched/")
      && image.viewEvidence?.exactModelColorVerified && image.viewEvidence.pairId
      && /^[a-f0-9]{64}$/.test(image.viewEvidence.imageSha256);
    if (!image?.referenceOnly && image?.viewScope === view && (cnSku || reviewedAsset)
      && image.modelName?.trim() && image.name?.trim()) accepted[view] = image;
  }
  if (accepted.front && accepted.back && (accepted.front.modelName !== accepted.back.modelName
    || accepted.front.sku !== accepted.back.sku || accepted.front.name !== accepted.back.name
    || accepted.front.material !== accepted.back.material
    || accepted.front.viewEvidence?.pairId !== accepted.back.viewEvidence?.pairId)) return {};
  return accepted;
}

export function selectedDevicePhoto(color: DeviceImageColor, view?: DeviceImageView) {
  const views = reviewedDeviceViews(color);
  const reference = color.image?.region === "global" || color.image?.referenceOnly ? undefined : color.image;
  if (view === "reference") return reference;
  if (view) return views[view];
  return views.front ?? reference ?? views.back;
}
