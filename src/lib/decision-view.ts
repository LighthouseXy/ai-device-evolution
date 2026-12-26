import { nextPriceChange } from "./price-freshness";
import type { DecisionBundle } from "@/lib/decision-types";

/** 顾问页面展示推荐项、排除样例和待核查来源。完整候选池留在会话内供追问与试算使用。 */
export function decisionForResponse(request: Request, decision: DecisionBundle): DecisionBundle {
  if (request.headers.get("X-Decision-View") !== "advisor") return decision;
  const rows = decision.recommendations;
  const excluded = decision.excluded.slice(0, 6);
  const shownBrands = new Set(rows.map(row => row.brand));
  const priceLeads = decision.input.budget && rows.some(row => row.purchaseReadiness === "unknown_stock") && !decision.input.onlySelected
    ? decision.alternatives.filter(row => {
      if (shownBrands.has(row.brand) || !["needs_refresh","missing_offer"].includes(row.purchaseReadiness)
        || row.constraintResults.some(item => item.status === "fail")
        || (decision.preference?.primary && !row.utility.dimensions[decision.preference.primary])) return false;
      shownBrands.add(row.brand);
      return true;
    }).slice(0, 2).map(({deviceId,model}) => ({ deviceId, model })) : [];
  const variantIds = new Set(rows.map(row => row.variantId));
  const offerIds = new Set(rows.map(row => row.offerId));
  const offers = decision.offers.filter(offer => offerIds.has(offer.id));
  const claimIds = new Set([
    ...rows.flatMap(row => [...row.claimIds, ...row.constraintResults.flatMap(item => item.claimIds)]),
    ...excluded.flatMap(row => row.constraints.flatMap(item => item.claimIds)),
  ]);
  const claims = decision.claims.filter(claim => claimIds.has(claim.id));
  const sourceIds = new Set([
    ...claims.flatMap(claim => claim.evidenceIds),
    ...offers.map(offer => offer.sourceId),
    ...decision.unresolved.flatMap(gap => gap.sourceIds),
  ]);
  return {
    ...decision, nextPriceChangeAt: nextPriceChange(decision.offers, Date.parse(decision.evaluatedAt)),
    priceLeads, candidates: rows, alternatives: [], excluded,
    exclusionSummary: decision.exclusionSummary ?? {
      count: decision.excluded.length,
      keys: [...new Set(decision.excluded.flatMap(row => row.constraints.map(item => item.key)))],
    },
    claims, offers, sources: decision.sources.filter(source => sourceIds.has(source.id)),
    variants: decision.variants.filter(variant => variantIds.has(variant.id)),
    evidenceReviews: decision.evidenceReviews?.filter(review => variantIds.has(review.variantId)),
  };
}
