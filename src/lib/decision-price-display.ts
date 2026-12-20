import "server-only";
import type { FlattenedDevice } from "@/lib/devices-db";
import { formatMaybeCurrency } from "@/lib/number-format";
import { buildDecisionCatalog, isEstimatedOffer } from "@/lib/decision-domain";

/** The table uses the same configuration, condition and freshness boundary as the core. */
export function formatDecisionPriceSnapshots(device: FlattenedDevice, kind: "current" | "used", now = new Date().toISOString()): string {
  const ids = device.editions?.length ? device.editions.map(edition => edition.device.id) : [device.id];
  const catalog = buildDecisionCatalog(ids, now);
  const condition = kind === "current" ? "new" : "used";
  const variants = new Map(catalog.variants.map(variant => [variant.id, variant]));
  const offers = catalog.offers.filter(offer => offer.originalPriceKind === kind && offer.condition === condition)
    .sort((a, b) => (b.observedAt ?? "").localeCompare(a.observedAt ?? "") || a.id.localeCompare(b.id));
  return offers.length ? offers.map(offer => {
    const variant = variants.get(offer.variantId);
    const configuration = offer.configurationText || variant?.exactConfiguration?.description || "配置待核验";
    const time = offer.observedAt ?? "时间未登记";
    const stock = offer.stock === "out_of_stock" ? "最后记录为缺货；" : "";
    return `${configuration} · ${isEstimatedOffer(offer) ? "预估金额 " : ""}${formatMaybeCurrency(offer.itemPrice.amount)}（${offer.stale ? "历史快照，需刷新" : "报价快照"}；观测 ${time}；${stock}库存及到手费用待核验${variant?.identityStatus === "unresolved" ? "；完整配置待核验" : ""}）`;
  }).join("\n") : "暂无已绑定的对应成色报价快照";
}
