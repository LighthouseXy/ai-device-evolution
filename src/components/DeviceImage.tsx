"use client";

import Image from "next/image";
import ImageAttribution from "@/components/ImageAttribution";
import { cachedDeviceImageUrl } from "@/lib/device-image-byte-cache";
import { useState, useSyncExternalStore } from "react";
import type { DeviceImageGallery, DeviceProductImage } from "@/lib/device-images";
import { reviewedDeviceViews, selectedDevicePhoto, type DeviceImageView } from "@/lib/device-image-view";

type PreviewImage = Pick<DeviceProductImage, "url" | "previewFocus">;
function hasImageEvidence(photo: DeviceProductImage | PreviewImage): photo is DeviceProductImage {
  return "sourceUrl" in photo;
}
import DevicePhotoZoom from "@/components/DevicePhotoZoom";

const subscribeHash = (listener: () => void) => { window.addEventListener("hashchange", listener); return () => window.removeEventListener("hashchange", listener); };
const readHash = () => window.location.hash;
const serverHash = () => "";

export default function DeviceImage({ image, gallery, showColors = false, model, className = "" }: {
  image?: DeviceProductImage | PreviewImage;
  gallery?: DeviceImageGallery;
  showColors?: boolean;
  model: string;
  className?: string;
}) {
  const [failedUrls, setFailedUrls] = useState<string[]>([]);
  const [showCoverage, setShowCoverage] = useState(false);
  const [colorName, setColorName] = useState<string>();
  const [view, setView] = useState<DeviceImageView>();
  const [zoomUrl, setZoomUrl] = useState<string>();
  const [referenceUrl, setReferenceUrl] = useState<string>();
  const [loadedUrl, setLoadedUrl] = useState<string>();
  // 图片通常先于脚本显示。表单操作按点击顺序恢复用户选择的配色。
  function selectPhoto(data: FormData) {
    if (data.has("coverage")) {
      setShowCoverage(value => !value);
      return;
    }
    const color = data.get("color");
    if (typeof color !== "string" || (color && !gallery?.colors.some(item => item.name === color))) return;
    setColorName(color);
    setView(undefined);
    setReferenceUrl(undefined);
  }
  const selectable = (photo: PreviewImage) => Boolean(cachedDeviceImageUrl(photo)) && !failedUrls.includes(photo.url);
  const modelReferences = gallery?.modelReferences?.filter(selectable);
  const hash = useSyncExternalStore(subscribeHash, readHash, serverHash);
  let hashColor: string | undefined;
  try { if (hash.startsWith("#color=")) hashColor = decodeURIComponent(hash.slice(7)); } catch { /* Invalid external hash falls back to the model image. */ }
  const initialColor = hashColor ? gallery?.displayAliases?.[hashColor] ?? hashColor : undefined;
  const selected = showColors ? gallery?.colors.find((color) => color.name === (colorName ?? initialColor)) : undefined;
  const views = reviewedDeviceViews(selected);
  const globalReference = (selected?.image?.region === "global" || selected?.image?.referenceOnly) && selected.image.adoptedAssetId ? selected.image : undefined;
  const references = selected?.references?.filter(selectable);
  const retainedReference = references?.find(photo => photo.url === referenceUrl) ?? modelReferences?.find(photo => photo.url === referenceUrl);
  const standardAvailable = Boolean(selected && selectedDevicePhoto(selected));
  const referenceStatus = standardAvailable ? "补充参考，不计标准覆盖" : "补充参考，标准图待补";
  const fallback = gallery?.fallbackImage ?? image;
  const preferred = retainedReference ?? (selected ? selectedDevicePhoto(selected, view) ?? globalReference ?? fallback : image ?? gallery?.referenceFallback);
  const photo = preferred && !selectable(preferred) && gallery?.referenceFallback && selectable(gallery.referenceFallback) ? gallery.referenceFallback : preferred;
  const photoUrl = photo && selectable(photo) ? cachedDeviceImageUrl(photo) : "";
  const canZoom = Boolean(photoUrl && loadedUrl === photoUrl);
  const usingModelReference = Boolean(selected && !retainedReference && !selectedDevicePhoto(selected, view) && !globalReference && fallback);
  const visualView = photo && hasImageEvidence(photo) ? photo.viewEvidence?.visualView : undefined;
  const topLabel = visualView?.includes("closed_lid") ? "合盖顶面"
    : visualView?.includes("keyboard") ? "键盘俯视" : "俯视";
  const viewLabel = photo && hasImageEvidence(photo) && photo.viewScope
    ? photo.referenceOnly ? referenceStatus : ({ front: visualView === "front_on_wrist" ? "正面佩戴照片" : "正面", back: photo.viewEvidence?.unoccluded === false ? "手持背面参考（侧边有遮挡）" : "背面", top: topLabel, side: "侧面", front_back: "正反同框", detail: visualView === "front_display_scene_color_reference" ? "展台同框参考（表带有遮挡）" : "局部特写，非完整机身" }[photo.viewScope])
    : undefined;
  const selectedColorPhotos = selected ? [selectedDevicePhoto(selected, view), globalReference, ...(references ?? [])] : [];
  const matchesSelectedColor = photo && selectedColorPhotos.some(candidate => candidate?.url === photo.url);
  const photoAlt = selected && !matchesSelectedColor
    ? `${model} 型号参考图，非所选配色`
    : `${model}${selected ? ` ${selected.name}` : ""} 产品外观参考${viewLabel ? `（${viewLabel}）` : ""}`;
  const source = photo ?? gallery;
  const foreignReferences = gallery?.colors.filter(color => color.image?.region === "global" && color.image.adoptedAssetId).length ?? 0;
  const supplementalReferences = gallery?.colors.filter(color => color.image?.referenceOnly && color.image.region !== "global").length ?? 0;
  const available = gallery?.colors.filter(color => selectedDevicePhoto(color)).length ?? 0;
  const cnAvailable = gallery?.colors.filter(color => selectedDevicePhoto(color)?.region === "cn").length ?? 0;
  const unknownRegionAvailable = available - cnAvailable;
  return (
    <div>
      {photo && hasImageEvidence(photo) && photo.referenceCaption && <p className="mb-2 text-center text-xs leading-5 text-[var(--text-muted)]" role="note">{standardAvailable && photo.region !== "global" ? photo.referenceCaption.replace(/标准图仍待补/g, "此参考不计标准覆盖") : photo.referenceCaption}</p>}
      <div className={`relative flex items-center justify-center overflow-hidden rounded-2xl bg-white ${className}`}>
        {photo && photoUrl ? (
          <Image key={photoUrl} src={photoUrl} alt={photoAlt} width={320} height={240}
            unoptimized loading={showColors ? "eager" : "lazy"} fetchPriority={showColors ? "high" : "auto"} referrerPolicy="no-referrer"
            className={`h-full w-full p-3 ${photo.previewFocus === "top" ? "object-cover object-top" : "object-contain"}`}
            onLoad={event => { if (event.currentTarget.naturalWidth > 0) setLoadedUrl(photoUrl); }}
            onError={() => { setLoadedUrl(undefined); setFailedUrls(previous => previous.includes(photo.url) ? previous : [...previous, photo.url]); }} />
        ) : (
          <span className="text-xs text-[var(--text-soft)]" role="status">
            {photo ? "图片暂无法加载" : selected ? `${selected.name}图片待补充` : "暂无图片"}
          </span>
        )}
        {showColors && photo && canZoom && <button type="button" aria-label={`放大查看${model}图片`}
          className="absolute inset-0 cursor-zoom-in rounded-2xl focus-visible:outline-2 focus-visible:outline-[var(--primary)]"
          onClick={() => setZoomUrl(photo.url)}><span className="absolute bottom-2 right-3 rounded-full bg-white/90 px-3 py-1 text-xs text-[#14584b]">放大查看</span></button>}
      </div>
      {photo && canZoom && hasImageEvidence(photo) && zoomUrl === photo.url && <DevicePhotoZoom image={photo} standardAvailable={standardAvailable} model={model} onClose={() => setZoomUrl(undefined)} />}
      {showColors && gallery && (
        <form className="mt-3" action={selectPhoto}>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
            <span>配色与款式</span>
            <button type="submit" name="coverage" value="toggle" className="coverage-toggle" aria-expanded={showCoverage}>
              {showCoverage ? "收起图片说明" : "图片说明"}
            </button>
            <span className="w-full" hidden={!showCoverage}>国行配色图 {cnAvailable}/{gallery.colors.length} 种；全球版参考图 {foreignReferences}/{gallery.colors.length} 种{unknownRegionAvailable ? `；地区未核实配色图 ${unknownRegionAvailable}/${gallery.colors.length} 种` : ""}{supplementalReferences ? `；补充参考图 ${supplementalReferences} 种` : ""}</span>
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label={`${model}颜色图片`}>
            {image && <button type="submit" name="color" value="" className={`tag ${!selected ? "tag-green" : "tag-neutral"}`}
              aria-pressed={!selected}>{hasImageEvidence(image) && image.colorScope === "all_colors" ? "多色宣传图" : "外观参考"}</button>}
            {gallery.colors.map((color) => <button key={color.name} type="submit" name="color" value={color.name}
              className={`tag ${selected?.name === color.name ? "tag-green" : "tag-neutral"}`}
              aria-pressed={selected?.name === color.name}>
              {color.name}{color.image?.region === "global" && color.image.adoptedAssetId ? " · 全球版参考" : color.image?.referenceOnly ? " · 补充参考" : !selectedDevicePhoto(color) ? " · 待补图" : ""}
            </button>)}
          </div>
          {modelReferences?.length ? <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={`${model}型号参考图片`}>
            {modelReferences.map((reference, index) => <button type="button" key={reference.url} className={`tag ${photo?.url === reference.url ? "tag-green" : "tag-neutral"}`} aria-pressed={photo?.url === reference.url}
              onClick={() => { setReferenceUrl(reference.url); setView(undefined); }}>参考图 {index + 1}</button>)}
          </div> : null}
          {references?.length ? <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={`${model}补充参考图片`}>
            <button type="button" className={`tag ${!retainedReference ? "tag-green" : "tag-neutral"}`} aria-pressed={!retainedReference}
              onClick={() => setReferenceUrl(undefined)}>配色图片</button>
            {references.map((reference, index) => <button key={reference.url} type="button"
              className={`tag ${retainedReference === reference ? "tag-green" : "tag-neutral"}`} aria-pressed={retainedReference === reference}
              onClick={() => setReferenceUrl(reference.url)}>补充参考 {index + 1}{reference.sourceMarket ? ` · ${reference.sourceMarket}` : ""}</button>)}
          </div> : null}
          {selected?.views && <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={`${model}图片视角`}>
            {(["front", "back"] as const).map(side => <button type="button" key={side}
              disabled={!views[side]} aria-pressed={photo === views[side] && Boolean(photo)}
              className={`tag ${photo === views[side] && photo ? "tag-green" : "tag-neutral"} disabled:opacity-50`}
              onClick={() => setView(side)}>{side === "front" ? "正面" : "背面"}{!views[side] ? " · 待核验或补图" : ""}</button>)}
            {selected.image && <button type="button" aria-pressed={photo === selected.image}
              className={`tag ${photo === selected.image ? "tag-green" : "tag-neutral"}`}
              onClick={() => setView("reference")}>{selected.image.viewScope === "front_back" ? "正反同框" : "参考图"}</button>}
          </div>}
          {selected?.views && Object.keys(views).length < Object.keys(selected.views).length && <p className="mt-2 text-xs leading-5 text-[var(--text-soft)]" role="status">部分视角的地区或视角尚待核验，暂不展示。</p>}
          <p className="mt-2 text-xs leading-5 text-[var(--text-soft)]" hidden={!showCoverage}>配色仅切换外观图片。价格、配置和库存请向销售方核实。</p>
        </form>
      )}
      {usingModelReference && <p className="mt-2 text-xs leading-5 text-[var(--text-soft)]" role="status">型号参考，图片颜色可能不同。</p>}
      {showColors && source && "sourceUrl" in source && <p className="mt-2 text-center text-xs leading-5 text-[var(--text-soft)]">
        外观参考{selected ? ` · ${selected.name}` : photo && hasImageEvidence(photo) && photo.colorScope === "all_colors" ? " · 全配色宣传图" : ""}{viewLabel ? ` · ${viewLabel}` : ""} · <a href={source.sourceUrl}
          target="_blank" rel="noopener noreferrer" className="text-[var(--primary)]">{source.sourceName}</a>
        {photo && hasImageEvidence(photo) && <span> · {photo.region === "cn" ? "国行素材" : photo.region === "global" ? "全球版参考，不计国行覆盖" : "素材地区未登记"}{photo.referenceOnly ? ` · ${referenceStatus}` : ""}</span>}
      </p>}
      {photo && hasImageEvidence(photo) && <ImageAttribution image={photo} />}
      {showColors && photo && hasImageEvidence(photo) && photo.note && <p className="mt-2 text-center text-xs leading-5 text-[var(--text-soft)]">
        {photo.note}{photo.imageScope === "model_shared" ? "；画面中的键盘、手写笔等配件不代表标配。" : ""}
      </p>}
    </div>
  );
}
