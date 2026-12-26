import { getCatalogBrandFilter } from "@/lib/catalog-order";

export const RECOMMENDATION_POLICY_VERSION = "decision-core-3.0.0-preferences";
export const ADVISOR_RESULT_CACHE_KEY = "advisor:v3:preferences:result";

// Reuse the catalog's explicit grouping. Unmapped brands retain existing semantics.
export function isRecommendationBrandEligible(brand: string): boolean {
  return getCatalogBrandFilter(brand) !== "Other";
}
