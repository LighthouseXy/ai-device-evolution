import { loadTsModule } from "./load-ts-module.mjs";
import { appleFamily, storeProvider, readAppleSelection, readOppoSelection, readStorePage, observation } from "./store-price-sources.mjs";

const { allDevicesFlat } = loadTsModule("@/lib/devices-db");
const { getPriceConfiguration } = loadTsModule("@/lib/device-configurations");
const { DEFAULT_DECISION_FRESHNESS_POLICY, storePrice } = loadTsModule("@/lib/price-snapshots");
const devices = new Map(allDevicesFlat.map(device => [device.id,device]));
const hour = 3600_000;
const lifetime = DEFAULT_DECISION_FRESHNESS_POLICY.currentDays * 24 * hour;

export function validateTargets(targets) {
  const urls = new Set();
  for (const target of targets) {
    const device = devices.get(target.deviceId);
    const provider = storeProvider(target);
    if (urls.has(target.sourceUrl)) throw new Error("重复的商品地址 " + target.sourceUrl);
    urls.add(target.sourceUrl);
    if (!device || device.model !== target.model || device.market !== "CN" || device.brand !== provider || device.category !== "phone")
      throw new Error("机型或地区不匹配 " + target.model);
    const config = getPriceConfiguration(device, storePrice(target));
    if (!target.color?.trim() || config?.storage !== target.storage || (provider !== "Apple" && (!target.ram || config.memory !== target.ram)))
      throw new Error("配置待核对 " + target.model + " " + target.storage);
  }
}

export function validateObservation(row, target, now, previous) {
  const captured = Date.parse(row.observedAt);
  if (!target || ["deviceId","model","sourceUrl","color","storage","ram"].some(key => row[key] !== target[key]))
    throw new Error("商品与目标不符");
  if (!Number.isFinite(captured) || captured > now || !/(?:Z|[+-]\d\d:\d\d)$/.test(row.observedAt) ||
      (previous && captured <= Date.parse(previous.observedAt))) throw new Error("观测时间无效或早于已有报价");
  if (!Number.isSafeInteger(row.value) || row.value < 300 || row.value > 100000 || !/^[0-9a-f]{64}$/.test(row.sourceSnapshotHash))
    throw new Error("金额或来源摘要无效");
  if (!row.sourceName || !row.condition?.startsWith("全新") || /秒杀|限时|已下架|缺货|预售|预估/.test(row.condition))
    throw new Error("请复核报价条件");
  if (previous && Math.abs(row.value - previous.value) * 10 > previous.value * 3) throw new Error("与上次价格相差超过 30%，待人工复核");
}

export function validateHistory(targets, history, now) {
  const byUrl = new Map(targets.map(target => [target.sourceUrl, target]));
  const latest = new Map();
  for (const row of history) {
    const previous = latest.get(row.sourceUrl);
    validateObservation(row, byUrl.get(row.sourceUrl), now, previous);
    latest.set(row.sourceUrl, row);
  }
}

export function planRefresh(targets, history, now, { failures = {}, deviceId, limit = 4 } = {}) {
  validateTargets(targets);
  if (!Number.isInteger(limit) || limit < 1 || limit > 30) throw new Error("单轮页数须在 1–30 之间");
  if (deviceId && !targets.some(row => row.deviceId === deviceId)) throw new Error("未登记的目标型号");
  const latest = new Map();
  for (const row of history) {
    const when = Date.parse(row.observedAt);
    if (when <= now && when > Date.parse(latest.get(row.sourceUrl)?.observedAt ?? "1970-01-01")) latest.set(row.sourceUrl, row);
  }
  const rows = targets.filter(target => !deviceId || target.deviceId === deviceId).map(target => {
    const provider = storeProvider(target);
    const previous = latest.get(target.sourceUrl);
    const expires = previous ? Date.parse(previous.observedAt) + lifetime : 0;
    const state = !previous ? "missing" : expires < now ? "expired" : expires - now <= 24 * hour ? "due" : "fresh";
    const page = provider === "Apple" ? appleFamily(target) : target.sourceUrl;
    const retryAfter = failures[page]?.retryAfter ?? 0;
    return { target, previous, provider, page, expires, state, retryAfter };
  }).sort((a,b) => a.expires - b.expires || a.page.localeCompare(b.page));
  const pending = rows.filter(row => row.state !== "fresh");
  const pages = new Map();
  for (const row of pending) {
    if (row.provider === "vivo" || row.retryAfter > now) continue;
    if (!pages.has(row.page) && pages.size >= limit) continue;
    if (!pages.has(row.page)) pages.set(row.page, []);
    pages.get(row.page).push(row);
  }
  const nextCheck = rows.reduce((earliest, row) => Math.min(earliest,
    Math.max(now, row.expires - 24 * hour, row.retryAfter)), Infinity);
  return { rows, pending, pages, nextCheckAt: Number.isFinite(nextCheck) ? new Date(nextCheck).toISOString() : null };
}

// 每组只下载一个商品页。网络错误和结构变化都保留旧快照，冷却后再核对。
export async function refreshPages(plan, failures, readPage = readStorePage, clock = Date.now) {
  const added = [], errors = [];
  for (const [key, rows] of plan.pages) {
    try {
      const { html, observedAt } = await readPage(rows[0].target);
      const batch = rows.map(({ target, provider, previous }) => {
        const value = provider === "Apple" ? readAppleSelection(html, target) : readOppoSelection(html, target);
        const row = observation(target, value, observedAt, html);
        validateObservation(row, target, clock(), previous);
        return row;
      });
      added.push(...batch);
      delete failures[key];
    } catch (error) {
      failures[key] = { retryAfter: clock() + 6 * hour };
      errors.push({ page: key, reason: error.message });
    }
  }
  return { added, errors, requests: plan.pages.size };
}
