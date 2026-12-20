import { categoryNames, getCatalogSeriesOptions, getDevicesByComparisonGroupKeyFlat, resolveCatalogComparisonGroupKey } from "@/lib/devices-db";
import { getCatalogBrandFilter, matchesCatalogBrand } from "@/lib/catalog-order";
import { trendDevice } from "@/lib/trend-series";
import SeriesHistory from "@/components/studio/SeriesHistory";

export const metadata = { title: "趋势观察｜数码观察站" };

type SearchParams = {
  brand?: string | string[];
  category?: string | string[];
  series?: string | string[];
  metric?: string | string[];
};

function normalizeCategory(value: string | string[] | undefined) {
  const raw = Array.isArray(value) ? value[0] : value;
  return categoryNames.includes(raw as (typeof categoryNames)[number]) ? (raw as (typeof categoryNames)[number]) : "phone";
}

function normalizeSeries(value: string | string[] | undefined) {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === "string" ? raw : "";
}

const catalogGroups = getCatalogSeriesOptions(2).map(({ key, brand, category, label }) => ({ key, brand, category, label }));

export default async function TrendsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const resolvedSearchParams = await searchParams;
  const requestedSeries = normalizeSeries(resolvedSearchParams.series);
  const requestedGroupId = resolveCatalogComparisonGroupKey(requestedSeries);
  const requestedBrand = normalizeSeries(resolvedSearchParams.brand) === "Xiaomi"
    && catalogGroups.some((group) => group.key === requestedGroupId && group.brand === "Redmi")
    ? "Redmi" : normalizeSeries(resolvedSearchParams.brand);
  const selectedBrand = catalogGroups.some((group) => matchesCatalogBrand(group.brand, requestedBrand)) ? getCatalogBrandFilter(requestedBrand)
    : getCatalogBrandFilter(catalogGroups.find((group) => group.key === requestedGroupId)?.brand ?? "Apple");
  const brandGroups = catalogGroups.filter((group) => matchesCatalogBrand(group.brand, selectedBrand));
  const requestedCategory = normalizeCategory(resolvedSearchParams.category ?? brandGroups.find(group => group.key === requestedGroupId)?.category);
  const selectedCategory = brandGroups.some((group) => group.category === requestedCategory) ? requestedCategory
    : brandGroups[0]?.category ?? "phone";
  const seriesOptions = brandGroups.filter((group) => group.category === selectedCategory);
  const selectedSeries = seriesOptions.some((group) => group.key === requestedGroupId)
    ? requestedGroupId
    : seriesOptions[0]?.key ?? "";
  const devices = getDevicesByComparisonGroupKeyFlat(selectedSeries).map(trendDevice);
  const metric = normalizeSeries(resolvedSearchParams.metric);
  return <main className="site-main studio inside history-view">
    <div className="bound">
      <SeriesHistory key={selectedSeries + ":" + metric} groups={catalogGroups} brand={selectedBrand}
        category={selectedCategory} series={selectedSeries} devices={devices} initialMetric={metric}/>
    </div>
  </main>;
}
