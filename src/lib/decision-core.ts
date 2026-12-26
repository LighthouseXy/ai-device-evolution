import { decisionPreferences, scorePreferences } from "@/lib/decision-preferences";
import { excludedBrandNames, parseBrandRequirements, requestedProductBrand } from "@/lib/decision-requirements";
import { isRecommendationBrandEligible, RECOMMENDATION_POLICY_VERSION } from "@/lib/recommendation-eligibility";
import { getCatalogDevice } from "@/lib/devices-db";
import "server-only";
import { createHash } from "node:crypto";
import { buildDecisionCatalog, isEstimatedOffer, resolveDecisionDevice, type CatalogTiming, type DecisionCatalog, type Claim, type CanonicalVariant, type OfferSnapshot } from "@/lib/decision-domain";
import { normalizeBudget, normalizeDeviceAdvisorInput, normalizeUseCases } from "@/lib/device-advisor-normalize";
import { CATEGORY_KEYWORDS, type DeviceAdvisorInput, type DeviceAdvisorOutput } from "@/lib/device-advisor-types";
import type { ConstraintResult, DecisionBundle, DecisionCandidate, EvidenceGap } from "@/lib/decision-types";
import { reviewConfigurationFields } from "@/lib/decision-source-adapter";

export type { DecisionBundle } from "@/lib/decision-types";
export const DECISION_POLICY_VERSION = RECOMMENDATION_POLICY_VERSION;
export class DecisionInputError extends Error { readonly status = 400; }
export type DecisionOptions = { catalogTiming?: CatalogTiming; now?: string; deviceIds?: string[]; revision?: number; decisionId?: string; includeAllExclusions?: boolean };
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 24);
const fold = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[\s_-]+/g, "");
const capacity = (value: string | null | undefined) => {
  const match = value?.match(/^(\d+(?:\.\d+)?)\s*(GB|TB)$/i);
  return match ? Number(match[1]) * (match[2].toUpperCase() === "TB" ? 1024 : 1) : null;
};
const supported = (claim: Claim) => claim.value !== null && claim.evidenceIds.length > 0 && ["verified", "reported"].includes(claim.status);

/** Text adds only narrow explicit requirements; uncertain interpretation stays visible. */
export function resolveDecisionIntent(input: DeviceAdvisorInput): DeviceAdvisorInput {
  const text = [input.intent, ...normalizeUseCases(input.useCases)].filter(Boolean).join("，");
  const next = { ...input };
  const purchase = input.intent?.trim() ?? "";
  const clauses = purchase.split(/[，,。；;]/).map(value => value.trim());
  const mainland = /^(?:我?(?:想|计划|准备|打算)?在\s*(?:中国)?大陆\s*(?:买|购买|选购)(?!的|过|了)|购买地区\s*(?:是|为|[:：])?\s*(?:中国)?大陆$)/;
  if (next.market === undefined && clauses.some(value => mainland.test(value)) && !/或|还是|也可|改在|改到|境外|海外/.test(purchase)) {
    next.market = "CN";
  }
  const newOnly = /^我?(?:想|计划|准备|打算)?(?:在\s*(?:中国)?大陆\s*)?(?:购买|选购|买|只看|只要)\s*(?:一[台部个款])?全新/;
  if (next.conditionPreference === undefined && clauses.some(value => newOnly.test(value))
    && !/二手|翻新|旧机也|都行|也可/.test(purchase)) {
    next.conditionPreference = "new_only";
  }
  const exclusions = excludedBrandNames(text);
  if (next.excludedBrands === undefined && exclusions.length) next.excludedBrands = exclusions;
  const weight = text.match(/(?:重量(?:控制在|最多|上限|不超过|低于)|不超过|轻于)\s*(\d{2,5})\s*(?:克|g\b)|(\d{2,5})\s*(?:克|g)\s*(?:以内|以下)/i);
  if (weight && next.maxWeightGrams === undefined) {
    const grams = Number(weight[1] ?? weight[2]) - (/轻于|低于/.test(weight[0]) ? 1 : 0);
    if (grams > 0) next.maxWeightGrams = grams;
  }
  if (!next.category) {
    next.category = Object.entries(CATEGORY_KEYWORDS).find(([, keywords]) => keywords.some(word => text.toLowerCase().includes(word)))?.[0] as DeviceAdvisorInput["category"] ?? "all";
  }
  const { brands, googleService } = parseBrandRequirements(text);
  if (next.requiredSoftware === undefined && googleService) next.requiredSoftware = ["Google"];
  if (next.requiredBrands === undefined) {
    const productBrand = brands.length ? undefined : requestedProductBrand(next);
    if (brands.length) next.requiredBrands = brands;
    else if (productBrand) next.requiredBrands = [productBrand];
  }
  const inferredCapacity: Partial<Record<"minMemoryGb" | "minStorageGb", number>> = {};
  for (const match of text.matchAll(/(?:至少|最低|不低于)\s*(\d+(?:\.\d+)?)\s*(GB|TB|G|T)\s*(?:的)?\s*(运行内存|内存|存储|硬盘)/gi)) {
    const key = /内存/.test(match[3]) ? "minMemoryGb" : "minStorageGb";
    inferredCapacity[key] = Math.max(inferredCapacity[key] ?? 0, Number(match[1]) * (/^T/i.test(match[2]) ? 1024 : 1));
  }
  for (const match of text.matchAll(/(运行内存|内存|存储|硬盘)\s*(?:至少|最低|不低于)\s*(\d+(?:\.\d+)?)\s*(GB|TB|G|T)/gi)) {
    const key = /内存/.test(match[1]) ? "minMemoryGb" : "minStorageGb";
    inferredCapacity[key] = Math.max(inferredCapacity[key] ?? 0, Number(match[2]) * (/^T/i.test(match[3]) ? 1024 : 1));
  }
  // Explicit fields include later corrections; old intent text must not restore a superseded requirement.
  for (const key of ["minMemoryGb", "minStorageGb"] as const) if (next[key] === undefined && inferredCapacity[key] !== undefined) next[key] = inferredCapacity[key];
  return next;
}

// 目录中的来源事实已冻结，可跨同一快照的不同查询复用索引。报价在每次决策时单独检查。
function claimIndex(claims: Claim[]) {
  const map = new Map<string, Claim[]>();
  for (const claim of claims) {
    const key = claim.subject.id;
    const list = map.get(key);
    if (list) list.push(claim);
    else map.set(key, [claim]);
  }
  return map;
}
const indexes = new WeakMap<Claim[], ReturnType<typeof claimIndex>>();

function budgetDistance(amount: number, budget: ReturnType<typeof normalizeBudget>) {
  return Math.max(0, (budget?.min ?? 0) - amount, amount - (budget?.max ?? Infinity));
}

function chooseOffer(offers: OfferSnapshot[], input: DeviceAdvisorInput, nowMs: number) {
  const allowed = input.conditionPreference === "used_ok" ? ["new", "used"] : input.conditionPreference === "refurbished_ok" ? ["new", "refurbished"] : ["new"];
  const budget = normalizeBudget(input.budget);
  const requestedMarket = input.market === "中国大陆" ? "CN" : input.market;
  return offers.filter(offer => allowed.includes(offer.condition) && offer.priceKind !== "launch"
    && (!offer.observedAt || Date.parse(offer.observedAt) <= nowMs)
    && (!requestedMarket || (offer.market === "中国大陆" ? "CN" : offer.market) === requestedMarket))
    .sort((a, b) => Number(a.stale) - Number(b.stale)
      || Number(isEstimatedOffer(a)) - Number(isEstimatedOffer(b))
      || budgetDistance(a.itemPrice.amount, budget) - budgetDistance(b.itemPrice.amount, budget)
      || a.itemPrice.amount - b.itemPrice.amount || a.id.localeCompare(b.id))[0];
}

export function assessDecisionConstraints(input: DeviceAdvisorInput, device: DecisionCatalog["devices"][number], variant: CanonicalVariant, offer: OfferSnapshot | undefined, claims: Claim[]): ConstraintResult[] {
  const results: ConstraintResult[] = [];
  const add = (key: string, status: ConstraintResult["status"], reason: string, evidence: Claim[] = []) => results.push({ key, status, reason, claimIds: evidence.map(claim => claim.id) });
  const facts = (predicate: string) => claims.filter(claim => claim.predicate === predicate && supported(claim));
  const configurationEvidence = facts("configuration").filter(claim => claim.subject.type === "variant" && claim.subject.id === variant.id);
  add("category", !input.category || input.category === "all" || input.category === device.category ? "pass" : "fail", `目录分类：${device.category}`);
  if (input.requiredBrands?.length) add("brand", input.requiredBrands.some(brand => fold(brand) === fold(device.brand)) ? "pass" : "fail", `品牌要求：${input.requiredBrands.join(" / ")}`);
  if (input.excludedBrands?.length) add("excludedBrand", input.excludedBrands.some(brand => fold(brand) === fold(device.brand)) ? "fail" : "pass", "排除品牌 " + input.excludedBrands.join(" / "));
  if (input.excludedDeviceIds?.length) add("excluded", variant.legacyIds.some(id => input.excludedDeviceIds!.includes(id)) || input.excludedDeviceIds.includes(device.id) ? "fail" : "pass", "用户排除清单");
  for (const [key, requested] of [["memory", input.minMemoryGb], ["storage", input.minStorageGb]] as const) {
    if (requested) {
      const value = capacity(variant.exactConfiguration?.[key]);
      const quoted = capacity(offer?.configuration?.[key]);
      // 报价本身低于下限时排除该配置。报价符合下限仍需独立配置证据才能确认满足。
      if (quoted !== null && quoted < requested) {
        add(key, "fail", `报价配置 ${quoted}GB，低于要求的 ${requested}GB`, claims.filter(claim => claim.id === offer?.claimId));
        continue;
      }
      const known = value !== null && variant.identityStatus === "exact" && configurationEvidence.length > 0;
      add(key, !known ? "unknown" : value >= requested ? "pass" : "fail", !known ? "缺少确切配置组合的直接证据" : `对应配置 ${value}GB；要求至少 ${requested}GB`, configurationEvidence);
    }
  }
  if (input.maxWeightGrams) {
    const weight = weightGrams(facts("weight"));
    add("weight", weight === null ? "unknown" : weight <= input.maxWeightGrams ? "pass" : "fail", weight === null ? "缺少适用版本的重量证据" : `重量 ${weight}g；上限 ${input.maxWeightGrams}g`, facts("weight"));
  }
  if (input.interfaceNeed && input.interfaceNeed !== "any") {
    const fields = input.interfaceNeed === "magsafe" ? facts("hasMagSafe") : input.interfaceNeed === "pencil" ? facts("pencilSupport") : [...facts("port"), ...facts("usbC"), ...facts("thunderbolt")];
    const text = fields.map(claim => String(claim.value)).join(" ");
    const negative = /不支持|无此|unsupported|not supported/i.test(text) || (fields.length > 0 && fields.every(claim => claim.value === false));
    const positive = input.interfaceNeed === "magsafe" ? fields.some(claim => claim.value === true) : input.interfaceNeed === "pencil" ? /pencil|手写笔/i.test(text) : /usb[ -]?(?:c|type[ -]?c)|type[ -]?c|thunderbolt|雷雳/i.test(text);
    add("interface", negative ? "fail" : positive ? "pass" : "unknown", negative ? "来源明确不支持所需接口" : positive ? "来源记录该接口；附件与协议仍需单独核验" : "所需接口缺少直接证据", fields);
  }
  for (const software of input.requiredSoftware ?? []) {
    // OS name and brand never prove GMS, app availability or workload compatibility.
    const fields = claims.filter(claim => ["compatibility", "softwareSupport"].includes(claim.predicate) && supported(claim) && String(claim.value).toLowerCase().includes(software.toLowerCase()));
    const text = fields.map(claim => String(claim.value)).join(" ");
    const negative = /不支持|不可用|无法|unsupported|not supported/i.test(text);
    const explicit = /支持|兼容|supported|compatible/i.test(text);
    add(`software:${software}`, negative ? "fail" : explicit ? "pass" : "unknown", negative ? `来源记录不支持 ${software}` : explicit ? `${software}：依来源中的版本和地区条件` : `${software} 缺少该地区及版本的明确兼容证据`, fields);
  }
  const market = input.market ?? "CN";
  const matchingMarket = offer && ["CN", "中国大陆"].includes(market) && ["CN", "中国大陆"].includes(offer.market ?? "");
  add("market", matchingMarket ? "pass" : "unknown", matchingMarket ? "报价记录适用中国大陆；未承诺可配送" : `缺少 ${market} 的适用报价与服务证据`);
  const budget = normalizeBudget(input.budget);
  if (budget) {
    const price = offer?.itemPrice.amount;
    const total = offer?.landedTotal;
    if (!offer || offer.stale || offer.priceKind !== "current" || !matchingMarket || offer.itemPrice.currency !== "CNY"
      || !claims.some(claim => claim.id === offer.claimId && supported(claim))) add("budget", "unknown", "缺少当前适用且有证据支持的报价；历史价和首发价不用于预算结论", offer ? claims.filter(claim => claim.id === offer.claimId) : []);
    else if (price !== undefined && budget.max !== undefined && price > budget.max) add("budget", "fail", `已记录商品价 ¥${price} 超预算上限 ¥${budget.max}；未核实的折扣不能抵扣`, claims.filter(claim => claim.id === offer.claimId));
    else if (total === null || total === undefined || offer.completeness !== "complete" || offer.discountEligibility.status !== "unconditional") add("budget", "unknown", `商品价 ¥${price}；税运费及优惠资格未完整核验，无法确认到手预算`, claims.filter(claim => claim.id === offer.claimId));
    else add("budget", (budget.min === undefined || total >= budget.min) && (budget.max === undefined || total <= budget.max) ? "pass" : "fail", `完整到手价 ¥${total}`, claims.filter(claim => claim.id === offer.claimId));
  }
  const configurationKnown = variant.identityStatus === "exact" && configurationEvidence.length > 0;
  add("configuration", configurationKnown ? "pass" : "unknown", configurationKnown ? "对应有来源支持的已解析配置" : "具体配置组合的直接证据尚待核验", configurationEvidence);
  add("availability", offer && !offer.stale && offer.stock === "out_of_stock" ? "fail" : "unknown", offer?.stock === "out_of_stock" ? "最后记录为缺货，不能承诺当前可购买" : "库存及配送尚未复核");
  return results;
}

function priceDescription(offer: OfferSnapshot | undefined, variant: CanonicalVariant) {
  const config = variant.exactConfiguration;
  const label = config ? config.description ?? [config.memory, config.storage].filter(Boolean).join(" + ") : "配置待核验";
  if (!offer) return `暂无对应配置和成色的报价 · ${label}`;
  const condition = { new: "全新", used: "二手", refurbished: "翻新", unknown: "成色未知" }[offer.condition];
  return `${offer.stale ? "历史" : "已记录"}${condition}${isEstimatedOffer(offer) ? "预估" : ""}商品价 ¥${offer.itemPrice.amount}（${offer.observedAt?.slice(0, 10) ?? "时间未知"}；${offer.stale ? "需刷新；" : ""}到手费用及库存待核验） · ${offer.configurationText || label}${variant.identityStatus === "unresolved" ? "；完整配置尚待核验" : ""}`;
}

function weightGrams(claims: Claim[]): number | null {
  const values = claims.flatMap(claim => {
    if (!supported(claim) || typeof claim.value !== "number") return [];
    if (["g", "克"].includes(claim.unit ?? "")) return [claim.value];
    if (["kg", "千克", "公斤"].includes(claim.unit ?? "")) return [claim.value * 1000];
    return [];
  });
  return new Set(values).size === 1 ? values[0] : null;
}

export function selectionEvidence(recommendations: DecisionCandidate[], claims: Claim[], input: DeviceAdvisorInput, general: EvidenceGap[] = []) {
  const sources = new Map(claims.map(claim => [claim.id, claim.evidenceIds]));
  const gaps = new Map<string, EvidenceGap>();
  for (const row of recommendations) {
    for (const item of row.constraintResults) {
      if (item.status !== "unknown") continue;
      const id = "gap:" + row.variantId + ":" + item.key;
      const sourceIds = [...new Set(item.claimIds.flatMap(claimId => sources.get(claimId) ?? []))];
      gaps.set(id, { id, deviceId: row.deviceId, predicate: item.key, reason: item.reason, sourceIds, priority: "high" });
    }
  }
  for (const gap of general) if (!gap.deviceId) gaps.set(gap.id, gap);
  const anyQuote = recommendations.some(row => row.offerId);
  const recent = recommendations.some(row => row.purchaseReadiness === "unknown_stock");
  const confirmed = recommendations.length > 0 && recommendations.every(row => row.constraintResults.some(item => item.key === "budget" && item.status === "pass"));
  const budget: DecisionBundle["budget"] = { status: confirmed ? "pass" : "unknown",
    reason: !input.budget ? "未指定预算" : confirmed ? "已核验完整到手价符合预算" : !anyQuote ? "暂无能核对预算的报价。以下机型可供比较规格，购买前请先核价。" :
      recent ? "已参考近期标价。到手价待核实，请确认库存、运费、税费和优惠资格。" :
      "到手价待核实。历史报价用于筛选参考，税费、运费和优惠资格仍需确认。" };
  return { unresolved: [...gaps.values()], budget };
}

export function runDecision(rawInput: DeviceAdvisorInput, options: DecisionOptions = {}): DecisionBundle {
  const now = options.now ?? new Date().toISOString();
  if (!Number.isFinite(Date.parse(now))) throw new Error("Invalid decision clock");
  const normalized = Object.keys(rawInput).length ? normalizeDeviceAdvisorInput(rawInput) : {};
  if (!normalized) throw new DecisionInputError("Invalid decision input");
  const input = resolveDecisionIntent(normalized);
  if (input.currentDeviceIds?.some(id => !resolveDecisionDevice(id))) throw new DecisionInputError("Unknown current device ID");
  const selectedItems = input.comparisonItems?.map(item => {
    const device = resolveDecisionDevice(item.id);
    if (!device) throw new DecisionInputError("Unknown comparison device ID");
    return { ...item, id: device.id };
  });
  const started = performance.now();
  const catalog = buildDecisionCatalog(options.deviceIds, now, undefined, options.catalogTiming);
  if (options.catalogTiming) options.catalogTiming.ms = performance.now() - started;
  if (options.deviceIds?.some(id => !catalog.devices.some(device => device.id === id || device.legacyIds.includes(id)))) throw new DecisionInputError("Unknown decision device ID");
  const nowMs = Date.parse(now);
  const preference = decisionPreferences(input);
  const tasks = {
    camera: preference.topics.includes("camera"), performance: preference.topics.includes("performance"),
    battery: preference.topics.includes("battery"), portable: preference.topics.includes("portable"),
    screen: preference.topics.includes("screen"),
  };
  const evidenceFields = new Set(["chip", "cpu", "gpu", "operatingSystem", "weight", "memory", "storage", "refreshRate", "port", "usbC", "thunderbolt", "pencilSupport", "hasMagSafe", "compatibility", "softwareSupport", "configuration", "price",
    ...(tasks.portable || input.replacementIntent === "upgrade" ? ["dimensions"] : []),
    ...(tasks.camera ? ["mainCamera", "telephoto", "rearCamera", "frontCamera", "videoRecording"] : []), ...(tasks.battery ? ["batteryLife", "batteryCapacity", "chargingMethod"] : []), ...(tasks.screen ? ["screenSize", "displayType"] : [])]);
  const devices = new Map(catalog.devices.map(device => [device.id, device]));
  let claimsBySubject = indexes.get(catalog.claims);
  if (!claimsBySubject) { claimsBySubject = claimIndex(catalog.claims); indexes.set(catalog.claims, claimsBySubject); }
  const offersByVariant = new Map<string, OfferSnapshot[]>();
  for (const offer of catalog.offers) { const offers = offersByVariant.get(offer.variantId) ?? []; offers.push(offer); offersByVariant.set(offer.variantId, offers); }
  const text = [input.intent, ...normalizeUseCases(input.useCases)].filter(Boolean).join(" ");
  const query = fold(text);
  const namedDevices = catalog.devices.filter(device => query.includes(fold(device.model)));
  const longestName = Math.max(0, ...namedDevices.map(device => fold(device.model).length));
  const exactNames = new Set(namedDevices.filter(device => fold(device.model).length === longestName).map(device => device.id));
  const taskGroups = [tasks.camera ? ["telephoto", "mainCamera", "rearCamera", "frontCamera"] : [], tasks.battery ? ["batteryLife", "batteryCapacity", "chargingMethod"] : [], tasks.performance ? ["chip", "cpu", "gpu"] : [], tasks.portable ? ["weight"] : [], tasks.screen ? ["displayType", "screenSize", "refreshRate"] : []];
  const taskFields = [...new Set(taskGroups.flat())];
  const current = catalog.devices.filter(row => input.currentDeviceIds?.some(id => row.id === id || row.legacyIds.includes(id)));
  const rows: DecisionCandidate[] = [];
  for (const variant of catalog.variants) {
    const device = devices.get(variant.deviceId);
    if (!device || !isRecommendationBrandEligible(device.brand) || (input.category !== "all" && input.category !== device.category)) continue;
    if (input.replacementIntent === "upgrade" && current.some(row => row.id === device.id)) continue;
    const selections = selectedItems?.filter(item => item.id === device.id);
    if (input.onlySelected && !selections?.length) continue;
    const configuration = variant.exactConfiguration ?? variant.quoteConfiguration;
    const matched = selections?.filter(item => !item.storage || fold(item.storage) === fold(configuration?.storage ?? ""));
    if (selections?.length && !matched?.length) continue;
    const claims = [...(claimsBySubject.get(device.id) ?? []), ...(claimsBySubject.get(variant.id) ?? [])]
      .filter(claim => variant.legacyIds.includes(claim.rawDeviceId) && evidenceFields.has(claim.predicate));
    const facts = (predicate: string) => claims.filter(claim => claim.predicate === predicate && supported(claim));
    const value = (predicate: string) => {
      const values = [...new Set(facts(predicate).map(claim => claim.value))];
      return values.length === 1 ? values[0] : undefined;
    };
    const unit = (predicate: string) => facts(predicate)[0]?.unit;
    const applicableOffers = (offersByVariant.get(variant.id) ?? []).filter(offer =>
      !matched?.length || matched.some(item => !item.color || offer.configurationText?.includes(item.color)));
    const offer = chooseOffer(applicableOffers, input, nowMs);
    const constraints = assessDecisionConstraints(input, device, variant, offer, claims);
    const storage = constraints.find(item => item.key === "configuration")?.status === "pass" ? capacity(variant.exactConfiguration?.storage) : null;
    const utility = scorePreferences(preference, device.category, weightGrams(facts("weight")), storage, value, unit);
    // Coverage makes a model worth investigating; number of fields is not product quality.
    const semantic = taskGroups.filter(fields => fields.some(field => facts(field).length)).length
      + (tasks.battery && facts("batteryLife").length ? 1 : 0);
    const lexical = exactNames.has(device.id) ? 10 : matched?.length ? 5 : 0;
    const relationship = input.currentDeviceIds?.some(id => device.legacyIds.includes(id)) ? 2 : current.some(row => row.category === device.category && device.releaseYear > row.releaseYear) ? 1 : 0;
    const branches = [lexical ? "keyword" : "", semantic ? "scenario" : "", relationship ? "relationship" : "", "structured"].filter(Boolean);
    rows.push({ deviceId: device.id, variantId: variant.id, model: device.model, brand: device.brand, ...(offer ? { offerId: offer.id } : {}), priceText: priceDescription(offer, variant), constraintResults: constraints, claimIds: claims.map(claim => claim.id),
      retrieval: { relevance: 0, branches, reasons: [`keyword:${lexical}`, `scenario:${semantic}`, `relationship:${relationship}`, ...taskFields.map(field => `${field}:${facts(field).length ? "有资料" : "待核验"}`)] },
      utility,
      evidenceQuality: { supported: claims.filter(supported).length, missing: constraints.filter(item => item.status === "unknown").length, conflicting: claims.filter(claim => claim.status === "conflicting").length },
      tradeoffs: [...utility.basis, ...(tasks.camera ? ["画质和抓拍表现需同场景样张验证"] : []), ...(tasks.battery ? ["电池容量不能代替同条件续航实测"] : []), ...(tasks.performance ? ["缺少同工作负载持续性能测试，不能据芯片名称推导实测差距"] : []), ...constraints.filter(item => item.status === "unknown").map(item => item.reason)], pareto: false,
      purchaseReadiness: !offer ? "missing_offer" : offer.stale ? "needs_refresh" : "unknown_stock" });
  }
  const excluded = rows.filter(row => row.constraintResults.some(item => item.status === "fail"));
  const eligible = rows.filter(row => !row.constraintResults.some(item => item.status === "fail"));
  const branchScore = (row: DecisionCandidate, branch: string) => Number(row.retrieval.reasons.find(reason => reason.startsWith(`${branch}:`))?.split(":")[1] ?? 0);
  // Only constraint evaluation can confirm affordability. Historical prices guide the order of further checks.
  const requestedBudget = normalizeBudget(input.budget);
  const priceRanks = new Map<string, number>();
  const currentAmounts = new Map<string, number>();
  if (requestedBudget) {
    const offers = new Map(catalog.offers.map(offer => [offer.id, offer]));
    for (const row of eligible) {
      const offer = row.offerId && offers.get(row.offerId);
      if (!offer || offer.itemPrice.currency !== "CNY" || !["CN", "中国大陆"].includes(offer.market ?? "")) continue;
      const distance = budgetDistance(offer.itemPrice.amount, requestedBudget);
      const confirmed = row.constraintResults.some(item => item.key === "budget" && item.status === "pass");
      const provisional = offer.stale || isEstimatedOffer(offer);
      const rank = confirmed ? 0 : distance ? 4 + distance / (1 + distance) : provisional ? 2 : 1;
      priceRanks.set(row.variantId, rank);
      if (!provisional) currentAmounts.set(row.variantId, offer.landedTotal ?? offer.itemPrice.amount);
    }
  }
  const pricedDevices = new Set(rows.filter(row => row.offerId).map(row => row.deviceId));
  const priceRank = (row: DecisionCandidate) => !requestedBudget ? 0 :
    priceRanks.get(row.variantId) ?? (pricedDevices.has(row.deviceId) ? 6 : 3);
  const specGaps = new Map(eligible.map(row => [row.variantId, row.constraintResults.filter(item =>
    ["memory", "storage", "weight", "interface"].includes(item.key) && item.status === "unknown").length]));
  const unverifiedSpecs = (row: DecisionCandidate) => specGaps.get(row.variantId) ?? 0;
  const byRequirements = (a: DecisionCandidate, b: DecisionCandidate) =>
    unverifiedSpecs(a) - unverifiedSpecs(b) || priceRank(a) - priceRank(b);
  // 同一型号的配置在需求、预算和使用偏好上打平时，优先采用较低的近期标价。
  const byModel = (a: DecisionCandidate, b: DecisionCandidate) => a.deviceId.localeCompare(b.deviceId)
    || (currentAmounts.get(a.variantId) ?? Number.MAX_SAFE_INTEGER) - (currentAmounts.get(b.variantId) ?? Number.MAX_SAFE_INTEGER)
    || a.variantId.localeCompare(b.variantId);
  const pool = new Set<DecisionCandidate>();
  const branchLimit = Math.min(eligible.length, text || input.currentDeviceIds?.length ? 48 : 32);
  for (const branch of ["structured", "keyword", "scenario", "relationship"]) {
    const branchRows = branch === "structured" ? eligible : eligible.filter(row => branchScore(row, branch) > 0);
    const ordered = [...branchRows].sort((a, b) => branchScore(b, branch) - branchScore(a, branch) || byRequirements(a, b) || b.utility.score - a.utility.score || Number(Boolean(b.offerId)) - Number(Boolean(a.offerId)) || (devices.get(b.deviceId)?.releaseYear ?? 0) - (devices.get(a.deviceId)?.releaseYear ?? 0) || byModel(a, b));
    // Each branch gives distinct models a seat before adding another configuration.
    const seen = new Set<string>();
    const diverse = ordered.filter(row => { if (seen.has(row.deviceId)) return false; seen.add(row.deviceId); return true; });
    for (const [index, row] of diverse.slice(0, branchLimit).entries()) { pool.add(row); row.retrieval.relevance += 1 / (60 + index + 1); }
  }
  if (options.deviceIds) for (const row of eligible) pool.add(row);
  const candidates = [...pool].sort((a, b) => branchScore(b, "keyword") - branchScore(a, "keyword") || byRequirements(a, b) || b.utility.score - a.utility.score || b.retrieval.relevance - a.retrieval.relevance || byModel(a, b));
  const dimensions = [...new Set(candidates.flatMap(row => Object.keys(row.utility.dimensions)))];
  for (const row of candidates) row.pareto = !dimensions.length || !candidates.some(other => other !== row && dimensions.every(key => (other.utility.dimensions[key] ?? 0) >= (row.utility.dimensions[key] ?? 0)) && dimensions.some(key => (other.utility.dimensions[key] ?? 0) > (row.utility.dimensions[key] ?? 0)));
  const seen = new Set<string>();
  const selected = candidates.filter(row => { if (seen.has(row.deviceId)) return false; seen.add(row.deviceId); return true; });
  const bestSpecCoverage = selected.length ? unverifiedSpecs(selected[0]) : 0;
  const matchingPrices = selected.filter(row => priceRank(row) <= 2 && unverifiedSpecs(row) <= bestSpecCoverage);
  const preferred = requestedBudget && matchingPrices.length && !exactNames.size ? matchingPrices : selected;
  const recommendations = preferred.slice(0, input.maxResults ?? 3);
  const alternatives = selected.filter(row => !recommendations.includes(row)).slice(0, 6);
  const evidenceReviews = reviewConfigurationFields(catalog, [...recommendations, ...alternatives].map(row => row.variantId), now);
  const promoted = evidenceReviews.flatMap(review => review.status === "promoted" && review.claim ? [review.claim] : []);
  for (const review of evidenceReviews.filter(review => review.status === "conflicting")) {
    for (const row of candidates.filter(row => row.variantId === review.variantId)) for (const constraint of row.constraintResults.filter(item => item.key === "storage")) {
      constraint.status = "unknown"; constraint.reason = "配置摘录与字段证据冲突，存储要求尚不能确认";
    }
  }
  for (const row of candidates) for (const claim of promoted.filter(claim => claim.subject.id === row.variantId)) {
    row.claimIds.push(claim.id);
    for (const constraint of row.constraintResults.filter(item => item.key === "storage")) constraint.claimIds.push(claim.id);
  }
  const { unresolved, budget } = selectionEvidence(recommendations, catalog.claims, input);
  if (tasks.battery || tasks.performance || tasks.camera) unresolved.push({ id: "gap:comparable-workload", predicate: "benchmark", reason: "需要同配置、同协议与同工作负载的实测证据", sourceIds: [], priority: "normal" });
  const assumptions = [...(!input.market ? ["暂按中国大陆资料；地区尚待确认"] : []), ...(!input.conditionPreference ? ["未指定成色，暂只考虑全新"] : [])];
  const followUp = preference.topics.includes("camera") && preference.topics.includes("performance") && !preference.primary
    ? "如果只能优先一项，你更在意拍照还是游戏性能？"
    : input.replacementIntent === "upgrade" && tasks.portable && !input.maxWeightGrams && !preference.grip && !input.performancePreference
      ? "更想减轻重量，还是希望单手握持更方便？" : "";
  const questions = [!input.market ? "购买地区是中国大陆吗？" : "", (input.requiredSoftware?.length && unresolved.some(gap => gap.predicate.startsWith("software:"))) ? "需要运行的软件、系统版本和服务地区是什么？" : "", followUp].filter(Boolean).slice(0, 1);
  // Scoped comparisons and counterfactuals require every row. Sessions retain the visible sample and exact counts.
  const exclusions = options.deviceIds || options.includeAllExclusions ? excluded : excluded.slice(0, 6);
  const failed = (row: DecisionCandidate) => row.constraintResults.filter(item => item.status === "fail");
  const exclusionSummary = exclusions.length < excluded.length
    ? { count: excluded.length, keys: [...new Set(excluded.flatMap(row => failed(row).map(item => item.key)))] } : undefined;
  const relevantClaimIds = new Set(candidates.flatMap(row => row.claimIds));
  for (const row of exclusions) for (const result of failed(row)) for (const id of result.claimIds) relevantClaimIds.add(id);
  const claims = [...catalog.claims.filter(claim => relevantClaimIds.has(claim.id)), ...promoted];
  const sourceIds = new Set(claims.flatMap(claim => claim.evidenceIds));
  const relevantVariants = new Set([...candidates, ...exclusions].map(row => row.variantId));
  const status: DecisionBundle["status"] = !recommendations.length ? "insufficient_evidence" : unresolved.length ? "partial" : "completed";
  const explanation = recommendations.length ? `以下是按明确需求整理的${status === "partial" ? "条件" : ""}候选：${recommendations.map(row => `${row.model}（${row.priceText}）`).join("；")}。${unresolved.length ? "关键未知需核验后才能确认购买。" : ""}` : "当前推荐范围内暂无符合条件的机型。可在设备库查看其他品牌组的参数，或调整筛选条件。";
  return { schemaVersion: "2", decisionId: options.decisionId ?? `decision:${digest([input, catalog.snapshotId, options.revision ?? 1])}`, intentRevision: options.revision ?? 1, snapshotId: catalog.snapshotId, evaluatedAt: now,
    status, input, preference, recommendations, alternatives, candidates, ...(exclusionSummary ? { exclusionSummary } : {}), excluded: exclusions.map(row => ({ deviceId: row.deviceId, variantId: row.variantId, model: row.model, constraints: failed(row) })), unresolved, assumptions, questions, budget,
    claims, evidenceReviews, sources: catalog.sources.filter(source => sourceIds.has(source.id)).map(source => ({ ...source, ...(source.rawText ? { rawText: source.rawText.slice(0, 500) } : {}) })), offers: catalog.offers.filter(offer => relevantVariants.has(offer.variantId)), variants: catalog.variants.filter(variant => relevantVariants.has(variant.id)), coverage: catalog.coverage, explanation,
    trace: { policyVersion: DECISION_POLICY_VERSION, retrievalPoolSize: candidates.length, toolCalls: 0, modelCalls: 0, stages: ["intent", "catalog", "recommendation_eligibility", "constraints", "retrieval", "ranking", "local_field_promotion", "claim_validation", "result"], ...(options.deviceIds ? { catalogDeviceIds: [...options.deviceIds] } : {}) },
    upgrade: { action: input.currentDeviceIds?.length ? "needs_evidence" : "keep", currentDeviceIds: input.currentDeviceIds ?? [], reason: input.currentDeviceIds?.length ? "先确认现有设备瓶颈；缺同条件证据时可以继续使用或延后购买，不生成提升百分比" : "未指定现有设备，不推断升级收益" },
    sensitivity: dimensions.map(preference => { const winner = [...candidates].sort((a, b) => (b.utility.dimensions[preference] ?? 0) - (a.utility.dimensions[preference] ?? 0) || a.deviceId.localeCompare(b.deviceId))[0]; return { preference, winnerDeviceId: winner?.deviceId ?? "", reason: `仅优先比较 ${preference} 的已记录指标；未知实测仍未知` }; }) };
}

export function decisionToAdvisorOutput(decision: DecisionBundle): DeviceAdvisorOutput {
  return { answer: decision.explanation, devices: decision.recommendations.map(row => {
    const device = resolveDecisionDevice(row.deviceId);
    return { quoteId: row.offerId ?? row.variantId, deviceId: row.deviceId, model: row.model, series: device?.raw.series ?? "", category: device?.raw.category ?? "phone", releaseYear: device?.releaseYear ?? 0, priceText: row.priceText };
  }), confidence: 0, source: decision.trace.agent?.mode === "model" && decision.trace.modelCalls > 0 ? "ai" : "rules", disclaimer: "基于服务端证据的条件决策；相关度、效用和证据覆盖分别记录，未校准为匹配概率。报价不是实时库存或完整到手价。", decision };
}

export function decisionToAnalysisOutput(decision: DecisionBundle): import("@/lib/ai-analysis-types").AiAnalysisOutput {
  const facts = decision.recommendations.slice(0, 3).map(candidate => `${candidate.model}：${candidate.priceText}`);
  return {
    summary: decision.explanation,
    facts: facts.length ? facts : ["当前证据不足以形成满足条件的设备选择"],
    insights: [...new Set(decision.recommendations.flatMap(candidate => candidate.tradeoffs))].slice(0, 3).length
      ? [...new Set(decision.recommendations.flatMap(candidate => candidate.tradeoffs))].slice(0, 3) : ["使用场景与同条件实测尚未充分明确"],
    buyingAdvice: decision.budget.reason,
    prediction: "缺少已核验的未来产品资料，不推断下一代名称、性能或价格。",
    missingData: decision.unresolved.length ? [...new Set(decision.unresolved.map(gap => gap.reason))].slice(0, 3) : ["实时购买条件仍需复核"],
    confidence: 0, source: decision.trace.agent?.mode === "model" && decision.trace.modelCalls > 0 ? "ai" : "rules", disclaimer: "与设备顾问共用事实、配置、约束和证据快照；未校准为事实概率。", upgradeHighlights: facts,
  };
}

/** Model output is a reference selection only; values and prose never become facts. */
export function validateDecisionClaims(decision: DecisionBundle, value: unknown): { valid: boolean; errors: string[]; claimIds: string[] } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { valid: false, errors: ["invalid_object"], claimIds: [] };
  const object = value as Record<string, unknown>;
  if (Object.keys(object).some(key => !["variantId", "offerId", "claimIds"].includes(key))) return { valid: false, errors: ["unexpected_untrusted_fact_or_prose"], claimIds: [] };
  const candidate = decision.candidates.find(row => row.variantId === object.variantId);
  const errors: string[] = [];
  if (!candidate) errors.push("unknown_variant");
  if (candidate) {
    const actual = getCatalogDevice(candidate.deviceId);
    if (!actual || !isRecommendationBrandEligible(actual.brand)) errors.push("recommendation_ineligible");
  }
  if (object.offerId !== undefined && !decision.offers.some(offer => offer.id === object.offerId && offer.variantId === object.variantId && !offer.stale && offer.priceKind === "current")) errors.push("invalid_offer_scope_or_freshness");
  const ids = Array.isArray(object.claimIds) && object.claimIds.length <= 20 && object.claimIds.every(id => typeof id === "string") ? object.claimIds as string[] : null;
  if (!ids) errors.push("invalid_claim_ids");
  for (const id of ids ?? []) {
    const claim = decision.claims.find(item => item.id === id);
    if (!candidate?.claimIds.includes(id) || !claim || !supported(claim) || !claim.evidenceIds.every(sourceId => decision.sources.some(source => source.id === sourceId))) errors.push(`unsupported_claim:${id}`);
    if (claim?.predicate === "price" && !decision.offers.some(offer => offer.id === object.offerId && offer.claimId === id && offer.variantId === object.variantId && !offer.stale && offer.priceKind === "current")) errors.push(`unselected_price_claim:${id}`);
  }
  return { valid: errors.length === 0, errors, claimIds: errors.length ? [] : ids ?? [] };
}
