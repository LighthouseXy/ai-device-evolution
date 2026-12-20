import { getCatalogBrandFilter } from "@/lib/catalog-order";

export const RECOMMENDATION_POLICY_VERSION = "decision-core-2.2.0-other-excluded";
export const ADVISOR_RESULT_CACHE_KEY = "advisor:v2:other-excluded:result";

// Reuse the catalog's explicit grouping. Unmapped brands retain existing semantics.
export function isRecommendationBrandEligible(brand: string): boolean {
  return getCatalogBrandFilter(brand) !== "Other";
}
