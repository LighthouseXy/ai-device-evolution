import "server-only";
import { catalogDevicesFlat, getCatalogDevice, type FlattenedDevice } from "./devices-db";
import { brandLabels } from "./catalog-order";
import { categoryLabels, type DeviceCategory } from "./device-categories";
import { getDeviceImage, type DeviceProductImage } from "./device-images";
import { cachedDeviceImageUrl } from "./device-image-byte-cache";
import type { StudioChoice } from "./studio-compare";

export function choiceFor(device: FlattenedDevice, photo?: DeviceProductImage): StudioChoice {
  const image = photo ?? getDeviceImage(device.id);
  const small = device.chip?.split(/[；，(（]/)[0].replace(/\s*芯片$/, "").trim();
  const summary = [
    device.screenSize && device.screenSize + " 英寸", device.weight && device.weight + " g",
    small && small.length < 24 ? small : device.releaseYear + " 年",
  ].filter(Boolean).join("　·　");
  return { id: device.id, model: device.model, brand: device.brand, category: device.category,
    year: device.releaseYear, summary, image: image && cachedDeviceImageUrl(image), original: image?.originalUrl ?? image?.url };
}

const preferred: Record<DeviceCategory, string[]> = {
  phone: ["iphone-air","iphone-17-pro","iphone-17","samsung-galaxy-s26-2026","xiaomi-17-2025","honor-magic8-pro-2025"],
  tablet: ["ipad-a16-2025","xiaomi-pad-8-2025","vivo-pad6-pro-2026"],
  laptop: ["macbook-air-13-m5-2026","huawei-matebook-14-2024","xiaomi-book-pro-14-2026"],
  watch: ["apple-watch-series-10-2024","xiaomi-watch-s4-2024","samsung-galaxy-watch9-40-2026"],
  band: ["xiaomi-band-9-2024","honor-band-9-2024","huawei-band-11-2026"],
};
const normalize = (text: string) => text.normalize("NFKC").toLocaleLowerCase("zh-CN").replace(/[\s\-·/]+/g, "");
const searchable = catalogDevicesFlat.map(device => {
  const name = normalize(device.model);
  const names = [device.brand, brandLabels[device.brand], categoryLabels[device.category], device.family,
    device.series, device.chip, device.editions?.map(edition => edition.device.model).join(" ")].filter(Boolean).map(value => normalize(value!));
  return { device, name, names };
}).sort((a,b) => b.device.releaseYear - a.device.releaseYear || (b.device.releaseDate ?? "").localeCompare(a.device.releaseDate ?? "")
  || a.name.length - b.name.length || a.name.localeCompare(b.name,"zh-CN"));

export function findChoices(category: DeviceCategory, search: string, brand = "", offset = 0, limit = 18) {
  const q = normalize(search);
  const terms = search.trim().split(/\s+/).map(normalize).filter(Boolean);
  const defaults = preferred[category].map(id => getCatalogDevice(id)?.id);
  const matches = searchable.flatMap(({ device, name, names }) => {
    if (device.category !== category || (brand && device.brand !== brand)) return [];
    const rank = defaults.indexOf(device.id);
    const score = !q ? (rank < 0 ? 100 : rank) : name === q ? 0 : name.startsWith(q) ? 1 : name.includes(q) ? 2
      : terms.every(term => name.includes(term) || names.some(label => label.includes(term))) ? 3 : -1;
    return score < 0 ? [] : [{ device, score }];
  }).sort((a,b) => a.score - b.score);
  return {
    choices: matches.slice(offset,offset+limit).map(entry => choiceFor(entry.device)),
    total: matches.length,
    brands: [...new Set(searchable.filter(entry => entry.device.category === category).map(entry => entry.device.brand))],
  };
}
