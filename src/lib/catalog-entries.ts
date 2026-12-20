import "server-only";
import { catalogDevicesFlat } from "@/lib/devices-db";
import { getCatalogProductSeries } from "@/lib/catalog-order";
import { categoryLabels } from "@/lib/device-categories";
import { compareCatalogEntries, type CatalogEntry } from "@/lib/catalog-list";

export const entries: CatalogEntry[] = catalogDevicesFlat.map(device => {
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
