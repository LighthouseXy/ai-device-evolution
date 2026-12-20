import "server-only";
import references from "@/data/device-reference-display.json";
import identity from "@/data/device-gallery-identity.json";
import primaryImages from "@/data/device-images.json";
import { displayImageSource, getDeviceRenderableImage, getDeviceImage, getDeviceSourceImageGallery, type DeviceImageGallery, type DeviceImageColor, type DeviceProductImage } from "@/lib/device-images";
import { getDeviceModelGroup } from "@/lib/device-models";

type Style = { key: string; label: string | null };
const styles = identity as Record<string, Record<string, Style>>;
const unique = (photos: DeviceProductImage[]) => photos.filter((photo, index, all) => all.findIndex(other => other.url === photo.url) === index);

/** Display aliases are separate from the original galleries and strict audit issue ids. */
export function getDeviceDisplayGallery(id: string): DeviceImageGallery | undefined {
  const group = getDeviceModelGroup(id), modelId = group?.id ?? id;
  const ids = Object.entries(group?.editions ?? { [id]: "" });
  const first = ids.map(([record]) => getDeviceSourceImageGallery(record)).find(Boolean);
  const candidates = references.filter(reference => reference.modelId === modelId)
    .flatMap(reference => {
      const image = displayImageSource(reference.image as DeviceProductImage);
      return image ? [{ ...reference, image }] : [];
    });
  const referencePhotos = unique(candidates.map(reference => reference.image as DeviceProductImage));
  if (!first && !referencePhotos.length) return undefined;
  const colors = new Map<string, DeviceImageColor>();
  const aliases: Record<string, string> = {};
  const modelPhotos: DeviceProductImage[] = [];
  for (const [recordId, edition] of ids) {
    const source = getDeviceSourceImageGallery(recordId);
    const style = styles[modelId]?.[recordId] ?? { key: recordId, label: null };
    const primary = getDeviceRenderableImage(recordId, (primaryImages as Record<string, DeviceProductImage>)[recordId]);
    if (primary) modelPhotos.push(primary);
    for (const color of source?.colors ?? []) {
      if (/^(?:标准|NFC|eSIM|蓝牙|Wi-Fi|LTE|5G|GPS)(?:版)?$/i.test(color.name)) continue;
      const colorKey = source?.colorAliases?.[color.name] ?? color.name;
      const key = `${style.key}\u0000${colorKey}`, name = style.label ? `${style.label} · ${colorKey}` : colorKey;
      const previous = colors.get(key);
      const exact = [previous?.image, color.image].find(photo => photo && !photo.referenceOnly && photo.region !== "global");
      const photo = exact ?? previous?.image ?? color.image;
      const retained = unique([...(previous?.references ?? []), ...(color.references ?? []), previous?.image, color.image].filter((image): image is DeviceProductImage => Boolean(image) && image?.url !== photo?.url));
      colors.set(key, { ...(previous ?? color), name, image: photo, references: retained, views: previous?.views ?? color.views });
      aliases[edition.includes(color.name) ? edition : `${edition} · ${color.name}`] = name;
      aliases[color.name] ??= name;
    }
  }
  const exactFallback = getDeviceImage(id);
  const qualified = candidates.find(reference => reference.scope === "model-reference")?.image as DeviceProductImage | undefined;
  return { ...(first ?? referencePhotos[0]), modelName: group?.model ?? first?.modelName ?? referencePhotos[0].modelName,
    colors: [...colors.values()], displayAliases: aliases, modelReferences: unique([...modelPhotos, ...referencePhotos]).filter(photo => photo.url !== exactFallback?.url && ![...colors.values()].some(color => [color.image, ...Object.values(color.views ?? {})].some(image => image?.url === photo.url))),
    fallbackImage: exactFallback ?? qualified, referenceFallback: qualified };
}
