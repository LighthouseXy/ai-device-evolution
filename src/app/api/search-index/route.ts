import { getPricesForComparison } from "@/lib/device-configurations";
import { recentListings } from "@/lib/price-overview";
import { entries } from "@/lib/catalog-entries";
import { catalogDevicesFlat, getCatalogSeriesOptions } from "@/lib/devices-db";
import { detailContent } from "@/lib/device-detail-content";
import { getCatalogBrandFilter } from "@/lib/catalog-order";
import { searchableFields, type SearchIndex } from "@/lib/search-actions";
import { trendDevice } from "@/lib/trend-series";

export const dynamic = "force-static";

// 构建时生成一次。搜索词只在浏览器中解析，索引仅含展示字段和近期标价。
export function GET() {
  const now = Date.now();
  const devices = new Map(catalogDevicesFlat.map(device => [device.id, device]));
  const groups = getCatalogSeriesOptions(2).map(({key,label,category,brand}) => ({
    key, label, category, brand: getCatalogBrandFilter(brand), metrics: [] as string[],
  }));
  const series = new Map(groups.map(group => [group.key, group]));
  const items = entries.map(entry => {
    const device = devices.get(entry.id)!;
    const group = series.get(entry.series);
    if (group) for (const [key, value] of Object.entries(trendDevice(device).values)) {
      if (Number.isFinite(value) && !group.metrics.includes(key)) group.metrics.push(key);
    }
    const fields = detailContent(device).rows.filter(row => searchableFields.has(row.key)).map(row => row.key);
    const prices = device.currentPrices?.some(price => price.availableFrom)
      ? recentListings(getPricesForComparison(device, "current", now), now)
        .map(quote => ({ storage: quote.configuration.storage, memory: quote.listing?.includes("运行内存") ? quote.configuration.memory : null,
          value: quote.value, date: quote.observedAt! }))
      : undefined;
    return { ...entry, fields, prices, refresh: device.refreshRate,
      battery: typeof device.specs?.batteryCapacity === "number" ? device.specs.batteryCapacity : undefined };
  });
  return Response.json({ items, groups } satisfies SearchIndex, {
    headers: { "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400" },
  });
}
