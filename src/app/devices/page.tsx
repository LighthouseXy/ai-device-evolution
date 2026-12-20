import { getCatalogDevice, getCatalogFamilyOptions } from "@/lib/devices-db";
import { cardListing } from "@/lib/price-overview";
import DeviceCatalog from "@/components/DeviceCatalog";
import { getDeviceImage } from "@/lib/device-images";
import { cachedDeviceImageUrl } from "@/lib/device-image-byte-cache";
import { entries } from "@/lib/catalog-entries";
import { getCatalogListing } from "@/lib/catalog-list";

export const metadata = { title: "设备库｜数码观察站" };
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
    return { id, model, category, releaseYear, weight, screenSize, launchPrice, listing: cardListing(getCatalogDevice(id)!),
      image: image && { url: cachedDeviceImageUrl(image), previewFocus: image.previewFocus } };
  });
  return <main className="site-main studio inside library">
    <div className="bound">
      <DeviceCatalog listing={{ ...page, devices: cards }} groups={options} search={query.get("q") ?? ""} />
    </div>
  </main>;
}
