import "server-only";
import type { FlattenedDevice } from "./devices-db";
import { getPricesForComparison } from "./device-configurations";
import { isPriceStale } from "./price-freshness";

type Quote = ReturnType<typeof getPricesForComparison>[number];

export function recentListings(quotes: Quote[], now: number) {
  // 目录只展示本次维护的具体国行配置，保留原价、优惠和到手价的边界。
  return quotes.filter(quote => quote.listing && !quote.estimated && !quote.availabilityNote &&
    !isPriceStale(quote.observedAt, "current", now))
    .sort((a,b) => a.value - b.value);
}

export function currentListing(quotes: Quote[], now: number) {
  return recentListings(quotes, now)[0];
}

export function priceOverview(device: FlattenedDevice, now = Date.now()) {
  const current = getPricesForComparison(device, "current", now);
  const used = getPricesForComparison(device, "used", now);
  return { current, used, listings: recentListings(current, now), now };
}

export function cardListing(device: FlattenedDevice, now = Date.now()) {
  if (!device.currentPrices?.some(price => price.availableFrom)) return undefined;
  const quote = currentListing(getPricesForComparison(device, "current", now), now);
  return quote && { amount: quote.value, storage: quote.configuration.storage };
}
