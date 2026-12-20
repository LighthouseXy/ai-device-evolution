import { catalogDevicesFlat, getCatalogFamilyOptions } from "@/lib/devices-db";
import DeviceCatalog from "@/components/DeviceCatalog";
import { getDeviceImage } from "@/lib/device-images";
import { cachedDeviceImageUrl } from "@/lib/device-image-byte-cache";
import { getCatalogProductSeries } from "@/lib/catalog-order";
import { categoryLabels } from "@/lib/device-categories";
import { compareCatalogEntries, getCatalogListing, type CatalogEntry } from "@/lib/catalog-list";

export const metadata = { title: "设备库｜数码观察站" };
const entries: CatalogEntry[] = catalogDevicesFlat.map(device => {
  return {
    id: device.id, model: device.model, brand: device.brand, category: device.category,
    series: device.comparisonGroupId,
    seriesLabel: getCatalogProductSeries({ ...device, key: device.comparisonGroupId, label: device.series }).label,
    chip: device.chip, releaseYear: device.releaseYear, releaseDate: device.releaseDate,
    screenSize: device.screenSize, weight: device.weight, launchPrice: device.launchPrice,
    searchNames: [categoryLabels[device.category], device.series,
      ...device.editions?.flatMap(edition => [edition.label, edition.device.model]) ?? []],
  };
}).sort(compareCatalogEntries);
const groups = getCatalogFamilyOptions();
const options = groups.map(({ key, label, brand, category }) => ({ key, label, brand, category }));

export default async function DevicesPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = new URLSearchParams(Object.entries(await searchParams)
    .flatMap(([key, value]) => value == null ? [] : [[key, Array.isArray(value) ? value[0] : value]]));
  const { devices, ...page } = getCatalogListing(entries, groups, query);
  const cards = devices.map(({ id, model, category, releaseYear, weight, screenSize, launchPrice }) => {
    const image = getDeviceImage(id);
    return { id, model, category, releaseYear, weight, screenSize, launchPrice,
      image: image && { url: cachedDeviceImageUrl(image), previewFocus: image.previewFocus } };
  });
  return <main className="site-main studio inside library">
    <div className="bound">
      <DeviceCatalog listing={{ ...page, devices: cards }} groups={options} search={query.get("q") ?? ""} />
    </div>
  </main>;
}
