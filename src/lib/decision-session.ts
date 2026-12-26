import { ASSISTED_CALL_LIMIT } from "@/lib/advisor-routing";
import { loadDecision, storeDecision, decisionCacheEnabled } from "@/lib/decision-runtime-cache";
import { assessCurrentDeviceUpgrade } from "@/lib/decision-advanced";
import { RECOMMENDATION_POLICY_VERSION } from "@/lib/recommendation-eligibility";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { lstat, mkdir, opendir, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { DeviceAdvisorInput } from "@/lib/device-advisor-types";
import { normalizeDeviceAdvisorInput, normalizeBudget, hasConflictingBudgetBounds } from "@/lib/device-advisor-normalize";
import { statedPriority } from "@/lib/decision-preferences";
import { excludedBrandNames, parseBrandRequirements } from "@/lib/decision-requirements";
import type { CatalogTiming } from "@/lib/decision-domain";
import type { DecisionBundle } from "@/lib/decision-types";

function includeUpgradeAssessment(bundle: DecisionBundle) {
  if (bundle.input.replacementIntent !== "upgrade" || !bundle.input.currentDeviceIds?.length) return;
  const { evidence, upgrade } = assessCurrentDeviceUpgrade(bundle);
  bundle.assessment = { evidence, upgrade };
  bundle.upgrade = { action: upgrade.action, reason: upgrade.reason, currentDeviceIds: upgrade.currentDeviceIds };
}

const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_SESSIONS = 128;
const MAX_SESSION_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_SESSION_BYTES = 32 * 1024 * 1024;
const MAX_EVENTS = 32;
const MAX_OBSERVATIONS = 24;
const MAX_RESEARCH_CALLS_PER_SESSION = 8;
export const MAX_RESEARCH_SOURCES_PER_SESSION = 8;
const ID_PATTERN = /^[0-9a-f-]{36}$/i;
const INPUT_KEYS = new Set([
  "comparisonItems", "onlySelected", "market", "requiredBrands", "excludedBrands", "excludedDeviceIds", "requiredSoftware", "currentDeviceIds", "maxWeightGrams",
  "budget", "category", "performancePreference", "useCases", "intent", "conditionPreference", "batteryPriority",
  "interfaceNeed", "replacementIntent", "maxResults", "minMemoryGb", "minStorageGb",
]);

export type DecisionEvent = { id: number; type: string; at: string; data: Record<string, unknown> };
export type DecisionSession = {
  id: string;
  revision: number;
  input: DeviceAdvisorInput;
  bundle: DecisionBundle;
  status: "active" | "cancelled";
  observations: unknown[];
  modelCallBudgetUsed?: number;
  researchBatches: number;
  researchSourcesSubmitted: number;
  events: DecisionEvent[];
  createdAt: string;
  updatedAt: string;
  expiresAt: number;
};
export type DecisionRunner = (input: DeviceAdvisorInput, options: { catalogTiming?: CatalogTiming; strategy?: "local"; now?: string; revision?: number; decisionId?: string; signal?: AbortSignal; turnText?: string; researchRemaining?: number; modelRemaining?: number }) => DecisionBundle | Promise<DecisionBundle>;
export class DecisionSessionError extends Error {
  constructor(message: string, readonly status: number) { super(message); this.name = "DecisionSessionError"; }
}

type StoredSession = DecisionSession & { tokenHash: string };
type SessionRuntime = {
  sessions: Map<string, StoredSession>;
  researchControllers: Map<string, AbortController>;
  pendingWrites: Map<string, Promise<void>>;
  sessionLocks: Map<string, Promise<void>>;
  activeRuns?: Map<string, { generation: string; controller: AbortController }>;
  loaded: boolean;
  loadingPromise: Promise<void> | null;
};
// Next can instantiate this module once per route bundle or hot reload. Keep one
// bounded store per process and configured backend, rather than one per module.
const runtimeGlobal = globalThis as typeof globalThis & { __deviceDecisionSessionsV2?: Map<string, SessionRuntime> };
const runtimes = runtimeGlobal.__deviceDecisionSessionsV2 ??= new Map<string, SessionRuntime>();
const backendKey = process.env.DECISION_SESSION_STORE_DIR ? path.resolve(process.env.DECISION_SESSION_STORE_DIR) : "memory";
let runtime = runtimes.get(backendKey);
if (!runtime) {
  runtime = { sessions: new Map(), researchControllers: new Map(), pendingWrites: new Map(), sessionLocks: new Map(), loaded: false, loadingPromise: null };
  runtimes.set(backendKey, runtime);
}
const sessionRuntime = runtime;
const { sessions, researchControllers, pendingWrites, sessionLocks } = sessionRuntime;
const activeRuns = sessionRuntime.activeRuns ??= new Map<string, { generation: string; controller: AbortController }>();

export type ParsedPatch = { patch?: Partial<DeviceAdvisorInput>; needsClarification?: string };

/** Returns a normalized, allow-listed input. Request-side history/approval/facts are never copied. */
export function normalizeDecisionInput(value: unknown): DeviceAdvisorInput | null {
  if (!isRecord(value)) return null;
  if (hasConflictingBudgetBounds(value.budget)) return null;
  const selected = Object.fromEntries(Object.entries(value).filter(([key]) => INPUT_KEYS.has(key)));
  if (selected.market !== undefined && (typeof selected.market !== "string" || !selected.market.trim())) return null;
  if (selected.intent !== undefined && (typeof selected.intent !== "string" || selected.intent.length > 500)) return null;
  return normalizeDeviceAdvisorInput(selected);
}

/** Applies only supplied fields; array fields replace that one requirement, except excluded IDs are additive. */
export function applyDecisionPatch(current: DeviceAdvisorInput, rawPatch: unknown): DeviceAdvisorInput | null {
  if (!isRecord(rawPatch) || !Object.keys(rawPatch).some(key => INPUT_KEYS.has(key)) || !validKnownValues(rawPatch)) return null;
  const mergedPatch = { ...rawPatch };
  if (isRecord(rawPatch.budget)) {
    const existingBudget = normalizeBudget(current.budget);
    mergedPatch.budget = { ...(existingBudget ?? {}), ...rawPatch.budget };
  }
  if (hasConflictingBudgetBounds(mergedPatch.budget)) return null;
  const patch = normalizeDecisionInput({ ...current, ...mergedPatch });
  if (!patch) return null;
  const merged = { ...current, ...patch } as DeviceAdvisorInput;
  if (rawPatch.excludedDeviceIds !== undefined) {
    const incoming = normalizedStrings(rawPatch.excludedDeviceIds, 12);
    if (!incoming) return null;
    if (!incoming.length) merged.excludedDeviceIds = [];
    else {
      const combined = [...new Set([...(current.excludedDeviceIds ?? []), ...incoming])];
      if (combined.length > 12) return null;
      merged.excludedDeviceIds = combined;
    }
  }
  return merged;
}

/** Deliberately recognizes a few clear corrections; unsupported text asks for clarification. */
export function parseDecisionPatch(text: unknown, current: DeviceAdvisorInput): ParsedPatch {
  if (typeof text !== "string" || !text.trim() || text.length > 500) return { needsClarification: "请说明要调整的条件。" };
  const value = text.trim().replace(/[。！!？?]+$/, "");
  const parts = value.split(/\s*(?:[，,；;。\n]|并且|同时)\s*/).filter(Boolean);
  if (parts.length > 1) {
    const patch: Partial<DeviceAdvisorInput> = {};
    for (const part of parts) {
      const change = parseDecisionPatch(part, current).patch;
      if (!change || Object.keys(change).some(key => !["budget", "requiredBrands", "excludedBrands", "minStorageGb", "minMemoryGb", "maxWeightGrams", "performancePreference"].includes(key) || key in patch)) {
        return { needsClarification: "请分开说明有冲突或需要确认的条件。" };
      }
      Object.assign(patch, change);
    }
    return { patch };
  }
  const exclusions = excludedBrandNames(value);
  if (exclusions.length) {
    const excludedBrands = [...new Set([...(current.excludedBrands ?? []), ...exclusions])];
    const requiredBrands = current.requiredBrands?.filter(brand => !excludedBrands.some(name => name.toLowerCase() === brand.toLowerCase()));
    return { patch: { excludedBrands, ...(requiredBrands ? { requiredBrands } : {}) } };
  }
  const weight = value.match(/^(?:重量|机身重量)?\s*(?:不超过|最多|上限|控制在|低于|改成|改为)?\s*(\d{2,5})\s*(?:克|g)\s*(?:以下|以内)?$/i);
  if (weight && /重量|克|以内|以下|不超过/.test(value)) {
    const grams = Number(weight[1]) - (value.includes("低于") ? 1 : 0);
    if (grams > 0) return { patch: { maxWeightGrams: grams } };
  }
  if (/^(?:更想|优先|更在意)?(?:单手握持|减轻重量|握持更方便)$/.test(value)) {
    const cases = Array.isArray(current.useCases) ? current.useCases : current.useCases ? [current.useCases] : [];
    const useCases = [...new Set([...cases.filter(item => !["单手握持","减轻重量"].includes(item)), value.includes("握持") ? "单手握持" : "减轻重量"])];
    if (useCases.length > 8) return { needsClarification: "已有 8 个场景，请先移除一个场景。" };
    return { patch: { performancePreference: "portable", useCases } };
  }
  const priority = statedPriority(value);
  if (priority && /^(?:我|还是|现在|改成|改为|请|想|比较|更|最|优先|考虑|侧重|看重|重视|在意|主要|以|重|的|第|一|是|为主|重要|游戏|性能|拍照|续航|轻便|便携|屏幕|存储|摄影|长焦|拍远|影像|电池|重量|容量|打游戏|\s)+$/.test(value)) {
    return { patch: { performancePreference: priority } };
  }
  const ceiling = value.match(/^(?:预算(?:上限)?|上限)\s*(?:改为|改成|调整到|设为|降到|提高到|不超过|最多|为|是)?\s*[¥￥]?\s*(\d{2,7})\s*(?:元|块|人民币|CNY)?$/i);
  if (ceiling) {
    const previous = normalizeBudget(current.budget);
    const max = Number(ceiling[1]);
    return max > 0 && max >= (previous?.min ?? 0)
      ? { patch: { budget: { ...previous, max, currency: "CNY" } } }
      : { needsClarification: "请确认预算下限和上限。" };
  }
  const clauseSignals = [
    /(?:预算|上限|budget)[^\d]{0,12}(?:增加|加|提高|上调|\+)\s*\d{2,7}|^加\s*\d{2,7}/i,
    /(?:更轻|轻一点|轻便|重量更低|lighter)/i,
    /(?:google|谷歌|gms)/i,
    /(?:排除|不要|不考虑)\s*[a-z0-9][a-z0-9._-]{2,100}/i,
    /(?:地区|市场|region)\s*(?:改为|改成|纠正为|设为|to)/i,
    /(?:内存|存储|硬盘)(?:要求)?\s*(?:改为|改成|降低到|降到|提高到|设为)/i,
  ].filter(pattern => pattern.test(value)).length;
  if (clauseSignals > 1) return { needsClarification: "请一次说明一个条件变更，避免遗漏其中一项。" };
  const budgetIncrease = value.match(/(?:预算|上限|budget)[^\d]{0,12}(?:增加|加|提高|上调|\+)\s*(\d{2,7})\s*(?:元|块|人民币|cny)?/i)
    ?? value.match(/^加\s*(\d{2,7})\s*(?:元|块)?$/i);
  if (budgetIncrease) {
    const amount = Number(budgetIncrease[1]);
    const oldBudget = normalizeBudget(current.budget);
    if (!Number.isFinite(amount) || oldBudget?.max === undefined) return { needsClarification: "当前没有明确预算上限，无法安全地增加预算。" };
    return { patch: { budget: { ...oldBudget, max: oldBudget.max + amount } } };
  }
  const { brands, googleService } = parseBrandRequirements(value);
  if (brands.length && googleService) return { needsClarification: "请分别说明品牌和软件要求。" };
  if (brands.length && /存储|内存|硬盘|预算|上限/.test(value)) return { needsClarification: "请用逗号分开品牌和其他条件。" };
  if (brands.length) return { patch: { requiredBrands: brands, ...(current.excludedBrands?.length ? {
    excludedBrands: current.excludedBrands.filter(name => !brands.some(brand => name.toLowerCase() === brand.toLowerCase())),
  } : {}) } };
  if (googleService) {
    const software = [...new Set([...(current.requiredSoftware ?? []), "Google"])];
    return software.length > 12 ? { needsClarification: "软件要求已满 12 项；请先说明要替换哪一项。" } : { patch: { requiredSoftware: software } };
  }
  if (/(?:只要|只看|仅考虑)\s*(?:google|谷歌)(?:\s|$)/i.test(value)) return { needsClarification: "Google 指品牌限制还是需要兼容 Google 服务？" };
  const excluded = value.match(/(?:排除|不要|不考虑)\s*([a-z0-9][a-z0-9._-]{2,100})/i);
  if (excluded) return { patch: { excludedDeviceIds: [...new Set([...(current.excludedDeviceIds ?? []), excluded[1]])] } };
  const market = value.match(/(?:地区|市场|region)\s*(?:改为|改成|纠正为|设为|to)\s*(中国大陆|大陆|中国|美国|英国|日本|全球|cn|us|uk|jp|global)/i);
  if (/^(?:中国大陆|大陆|中国|CN)(?:[，,\s]*人民币)?$/i.test(value)) return { patch: { market: "CN" } };
  if (market) {
    const aliases: Record<string, string> = { "中国大陆": "CN", "大陆": "CN", "中国": "CN", "美国": "US", "英国": "GB", "日本": "JP", "全球": "GLOBAL" };
    return { patch: { market: aliases[market[1].toLowerCase()] ?? market[1].toUpperCase() } };
  }
  const capacity = value.match(/^(?:仍然|还是|仍)?(?:需要|要)?\s*(运行内存|内存|存储|硬盘)(?:要求)?\s*(?:改为|改成|降低到|降到|提高到|设为|至少|最低|不低于)\s*(\d+(?:\.\d+)?)\s*(GB|TB|G|T)\s*(?:即可|就够了)?$/i);
  const reversed = value.match(/^(?:仍然|还是|仍)?(?:需要|要)?\s*(?:至少|最低|不低于)\s*(\d+(?:\.\d+)?)\s*(GB|TB|G|T)\s*(?:的)?\s*(运行内存|内存|存储|硬盘)$/i);
  if (capacity || reversed) {
    const [field, count, unit] = capacity ? capacity.slice(1) : [reversed![3], reversed![1], reversed![2]];
    const key = field.includes("内存") ? "minMemoryGb" : "minStorageGb";
    const amount = Number(count) * (/^T/i.test(unit) ? 1024 : 1);
    return Number.isFinite(amount) && amount > 0 && amount <= 100_000 ? { patch: { [key]: amount } }
      : { needsClarification: "请给出有效的内存或存储容量。" };
  }
  if (/(?:更轻|轻一点|轻便|重量更低|lighter)/i.test(value)) {
    const existingUseCases = Array.isArray(current.useCases) ? current.useCases : typeof current.useCases === "string" ? [current.useCases] : [];
    const nextUseCases = [...new Set([...existingUseCases, "轻便"])];
    if (nextUseCases.length > 8) return { needsClarification: "用途条件已满 8 项；请先说明要替换哪一项。" };
    return { patch: { ...(current.performancePreference ? {} : { performancePreference: "portable" as const }), useCases: nextUseCases } };
  }
  return { needsClarification: "这条修改有歧义；请用明确字段指定预算、品牌、设备 ID 或地区。" };
}

export async function createDecisionSession(input: DeviceAdvisorInput, run: DecisionRunner, options: { now?: string; decisionId?: string; signal?: AbortSignal; timings?: { catalog: CatalogTiming; saveMs?: number } } = {}) {
  await ensureLoaded();
  const normalized = normalizeDecisionInput(input);
  if (!normalized) throw new DecisionSessionError("决策条件格式不正确。", 400);
  const now = options.now ?? new Date().toISOString();
  const id = randomUUID();
  const token = randomBytes(32).toString("base64url");
  const decisionId = options.decisionId ?? id;
  const bundle = await run(normalized, { now, revision: 1, decisionId, signal: options.signal, catalogTiming: options.timings?.catalog });
  includeUpgradeAssessment(bundle);
  if (options.signal?.aborted) throw new DecisionSessionError("Decision cancelled.", 408);
  const session: StoredSession = {
    id, tokenHash: hashToken(token), modelCallBudgetUsed: bundle.trace.modelCalls, revision: 1, input: bundle.input, bundle, status: "active", observations: [],
    events: [], researchBatches: bundle.trace.agent?.researchBatches ?? 0, researchSourcesSubmitted: bundle.trace.agent?.researchSources ?? 0, createdAt: now, updatedAt: now, expiresAt: Date.parse(now) + SESSION_TTL_MS,
  };
  pushEvent(session, "decision.running", { decisionId: bundle.decisionId, revision: 1 });
  pushEvent(session, "decision.completed", { decisionId: bundle.decisionId, status: bundle.status, revision: 1, modelCalls: bundle.trace.modelCalls });
  const saving = performance.now();
  await saveSession(session, token);
  if (options.timings) options.timings.saveMs = performance.now() - saving;
  return { session: publicSession(session), token };
}

export async function getOwnedDecisionSession(id: string, bearer: string | null): Promise<DecisionSession | null> {
  await ensureLoaded();
  if (!ID_PATTERN.test(id) || !bearer) return null;
  const stored = await ownedSession(id, bearer);
  return stored ? publicSession(stored) : null;
}

export async function getOwnedDecisionSessionByDecisionId(decisionId: string, bearer: string | null): Promise<DecisionSession | null> {
  await ensureLoaded();
  if (!decisionId || decisionId.length > 160 || !bearer) return null;
  if (decisionCacheEnabled()) {
    const session = await getOwnedDecisionSession(decisionId, bearer);
    return session?.bundle.decisionId === decisionId ? session : null;
  }
  for (const stored of sessions.values()) {
    const live = liveSession(stored.id);
    if (live && live.bundle.decisionId === decisionId && tokenMatches(live.tokenHash, bearer)) return publicSession(live);
  }
  return null;
}

// 连续调整时，区域缓存可能暂时返回上一次写入前的版本。只重读会话，推荐和写入各执行一次。
async function sessionForUpdate(id: string, bearer: string | null, expected: unknown, signal?: AbortSignal) {
  let record = await ownedSession(id, bearer);
  if (!decisionCacheEnabled() || typeof expected !== "number" || !Number.isSafeInteger(expected)) return record;
  for (const delay of [100, 250, 500]) {
    if (!record || record.status !== "active" || record.revision !== expected - 1) break;
    if (signal?.aborted) throw new DecisionSessionError("Decision cancelled.", 408);
    await new Promise<void>(resolve => setTimeout(resolve, delay));
    if (signal?.aborted) throw new DecisionSessionError("Decision cancelled.", 408);
    record = await ownedSession(id, bearer);
  }
  return record;
}

export async function updateOwnedDecisionSession(id: string, bearer: string | null, expectedRevision: unknown, rawPatch: unknown, run: DecisionRunner, options: { text?: unknown; now?: string; adaptive?: boolean; agentTurn?: boolean; signal?: AbortSignal } = {}) {
  await ensureLoaded();
  const prepared = await serialized(id, async () => {
    const stored = await sessionForUpdate(id, bearer, expectedRevision, options.signal);
    if (!stored) throw new DecisionSessionError("Decision session not found.", 404);
    if (!Number.isInteger(expectedRevision) || expectedRevision !== stored.revision) throw new DecisionSessionError("Decision session revision conflict.", 409);
    if (stored.status !== "active") throw new DecisionSessionError("Decision session is cancelled.", 410);
    if (activeRuns.has(id)) throw new DecisionSessionError("Decision update already running.", 409);
    const adaptive = options.adaptive && process.env.DEVICE_AGENT_MODE !== "tools";
    if (options.agentTurn && options.text !== undefined && (typeof options.text !== "string" || !options.text.trim() || options.text.length > 500)) throw new DecisionSessionError("Invalid turn text.", 400);
    let patch: unknown = rawPatch;
    let local = Boolean(adaptive && options.text === undefined);
    if (options.text !== undefined && (!options.agentTurn || adaptive)) {
      const parsed = parseDecisionPatch(options.text, stored.input);
      if (parsed.needsClarification) {
        const naturalPreference = adaptive && typeof options.text === "string" && /在意|重视|重视程度|偏重|侧重|关注|经常|拿来|平时|用途|看重/.test(options.text)
          && !/\d|预算|上限|品牌|内存|存储|软件|不考虑|只看|排除|必须/.test(options.text);
        if (!naturalPreference) return { clarification: parsed.needsClarification, stored };
      } else {
        patch = parsed.patch;
        local = Boolean(adaptive);
      }
    }
    const nextInput = options.agentTurn && !local && options.text !== undefined ? stored.input : applyDecisionPatch(stored.input, patch);
    if (!nextInput) throw new DecisionSessionError("Decision patch is invalid.", 400);
    const generation = randomUUID(), controller = new AbortController();
    const used = stored.modelCallBudgetUsed ?? stored.events.reduce((sum, event) => sum + (event.type === "decision.completed" && typeof event.data.modelCalls === "number" ? event.data.modelCalls : 0), 0);
    const reserved = options.agentTurn && !local ? Math.max(0, Math.min(adaptive ? ASSISTED_CALL_LIMIT : 6, 24 - used)) : 0;
    const budgeted = { ...stored, modelCallBudgetUsed: used + reserved };
    // Charge worst-case call slots before leaving the lock; cancelled/failed work is not refunded.
    if (reserved) await saveSession(budgeted, bearer);
    activeRuns.set(id, { generation, controller });
    return { stored: budgeted, nextInput, generation, controller, local, adaptive, modelRemaining: local ? 0 : reserved || Math.max(0, 24 - used), budgetBefore: used };
  });
  if (prepared.clarification) return { session: publicSession(prepared.stored), needsClarification: prepared.clarification };
  const { stored, nextInput, generation, controller } = prepared;
  const signal = options.signal ? AbortSignal.any([options.signal, controller!.signal]) : controller!.signal;
  try {
    const now = options.now ?? new Date().toISOString(), nextRevision = stored.revision + 1;
    // Long-running model work is deliberately outside the session lock; commit is CAS below.
    const bundle = await run(nextInput!, { now, revision: nextRevision, decisionId: stored.bundle.decisionId, signal,
      ...(prepared.local ? { strategy: "local" as const } : options.agentTurn && typeof options.text === "string" ? { turnText: options.text } : {}),
      researchRemaining: Math.max(0, MAX_RESEARCH_SOURCES_PER_SESSION - stored.researchSourcesSubmitted), modelRemaining: prepared.modelRemaining });
    includeUpgradeAssessment(bundle);
    return await serialized(id, async () => {
      const current = await sessionForUpdate(id, bearer, expectedRevision, signal);
      if (signal.aborted || !current || current.status !== "active" || activeRuns.get(id)?.generation !== generation) throw new DecisionSessionError("Decision cancelled or superseded.", 408);
      if (current.revision !== expectedRevision) throw new DecisionSessionError("Decision session revision conflict.", 409);
      const updated: StoredSession = { ...current, modelCallBudgetUsed: prepared.adaptive ? (prepared.budgetBefore ?? 0) + bundle.trace.modelCalls : Math.max(current.modelCallBudgetUsed ?? 0, (prepared.budgetBefore ?? 0) + bundle.trace.modelCalls), input: bundle.input, bundle, revision: nextRevision, updatedAt: now, expiresAt: Date.parse(now) + SESSION_TTL_MS, events: [...current.events],
        researchBatches: current.researchBatches + (bundle.trace.agent?.researchBatches ?? 0), researchSourcesSubmitted: current.researchSourcesSubmitted + (bundle.trace.agent?.researchSources ?? 0) };
      pushEvent(updated, "decision.running", { decisionId: bundle.decisionId, revision: nextRevision });
      pushEvent(updated, "decision.completed", { decisionId: bundle.decisionId, status: bundle.status, revision: nextRevision, modelCalls: bundle.trace.modelCalls });
      await saveSession(updated, bearer); researchControllers.get(id)?.abort("revision_changed"); researchControllers.delete(id);
      return { session: publicSession(updated) };
    });
  } catch (error) { if (signal.aborted) throw new DecisionSessionError("Decision cancelled.", 408); throw error; }
  finally { if (activeRuns.get(id)?.generation === generation) activeRuns.delete(id); }
}

export async function cancelOwnedDecisionSession(id: string, bearer: string | null, now = new Date().toISOString()): Promise<DecisionSession | null> {
  await ensureLoaded();
  return serialized(id, async () => {
  const stored = await ownedSession(id, bearer);
  if (!stored) return null;
  activeRuns.get(id)?.controller.abort("cancelled"); activeRuns.delete(id);
  const cancelled: StoredSession = { ...stored, status: "cancelled", updatedAt: now, events: [...stored.events] };
  pushEvent(cancelled, "decision.cancelled", { decisionId: stored.bundle.decisionId, revision: stored.revision });
  await saveSession(cancelled, bearer);
  researchControllers.get(id)?.abort("cancelled");
  researchControllers.delete(id);
  return publicSession(cancelled);
  });
}

export async function appendDecisionObservations(id: string, bearer: string | null, expectedRevision: number, observations: unknown[], now = new Date().toISOString()) {
  await ensureLoaded();
  return serialized(id, async () => {
  const stored = await ownedSession(id, bearer);
  if (!stored) throw new DecisionSessionError("Decision session not found.", 404);
  if (stored.revision !== expectedRevision) throw new DecisionSessionError("Decision session revision conflict.", 409);
  if (stored.status !== "active") throw new DecisionSessionError("Decision session is cancelled.", 410);
  const appended = observations.slice(0, MAX_OBSERVATIONS).map(item => ({ ...sanitizeObservation(item), intentRevision: expectedRevision }));
  const updated: StoredSession = { ...stored, observations: [...stored.observations, ...appended].slice(-MAX_OBSERVATIONS), updatedAt: now, events: [...stored.events] };
  for (const item of appended) pushEvent(updated, "research.observation", { observation: item });
  await saveSession(updated, bearer);
  return publicSession(updated);
  });
}

export async function recordDecisionResearchEvent(id: string, bearer: string | null, expectedRevision: number, type: "research.started" | "research.completed", data: Record<string, unknown> = {}, now = new Date().toISOString()) {
  await ensureLoaded();
  return serialized(id, async () => {
  const stored = await ownedSession(id, bearer);
  if (!stored) throw new DecisionSessionError("Decision session not found.", 404);
  if (stored.revision !== expectedRevision) throw new DecisionSessionError("Decision session revision conflict.", 409);
  if (stored.status !== "active") throw new DecisionSessionError("Decision session is cancelled.", 410);
  const updated: StoredSession = { ...stored, updatedAt: now, events: [...stored.events] };
  pushEvent(updated, type, data);
  await saveSession(updated, bearer);
  return publicSession(updated);
  });
}

export async function withResearchController<T>(id: string, callback: (signal: AbortSignal) => Promise<T>): Promise<T> {
  if (researchControllers.has(id)) throw new DecisionSessionError("Research is already running for this session.", 409);
  const controller = new AbortController();
  researchControllers.set(id, controller);
  try { return await callback(controller.signal); }
  finally { if (researchControllers.get(id) === controller) researchControllers.delete(id); }
}

/** Charges submitted source investigations before research; failures and cache hits consume the same session allowance. */
export async function claimDecisionResearchBatch(id: string, bearer: string | null, expectedRevision: number, sourceCount: number, now = new Date().toISOString()) {
  await ensureLoaded();
  return serialized(id, async () => {
    const stored = await ownedSession(id, bearer);
    if (!stored) throw new DecisionSessionError("Decision session not found.", 404);
    if (stored.revision !== expectedRevision) throw new DecisionSessionError("Decision session revision conflict.", 409);
    if (stored.status !== "active") throw new DecisionSessionError("Decision session is cancelled.", 410);
    if (!Number.isInteger(sourceCount) || sourceCount < 0 || sourceCount > 4) throw new DecisionSessionError("Research source count is invalid.", 400);
    if (sourceCount > 0 && (stored.researchBatches >= MAX_RESEARCH_CALLS_PER_SESSION || stored.researchSourcesSubmitted + sourceCount > MAX_RESEARCH_SOURCES_PER_SESSION)) {
      throw new DecisionSessionError("Research source allowance for this decision has been used.", 429);
    }
    const updated = {
      ...stored,
      researchBatches: stored.researchBatches + Number(sourceCount > 0),
      researchSourcesSubmitted: stored.researchSourcesSubmitted + sourceCount,
      bundle: sourceCount > 0 ? { ...stored.bundle, trace: { ...stored.bundle.trace, toolCalls: stored.bundle.trace.toolCalls + 1 } } : stored.bundle,
      updatedAt: now,
    };
    await saveSession(updated, bearer);
    return { researchBatches: updated.researchBatches, researchSourcesSubmitted: updated.researchSourcesSubmitted };
  });
}

export async function getOwnedDecisionEvents(id: string, bearer: string | null, afterId = 0): Promise<{ session: DecisionSession; events: DecisionEvent[] } | null> {
  const session = await getOwnedDecisionSession(id, bearer);
  if (!session) return null;
  return { session, events: session.events.filter(event => event.id > afterId) };
}

export function bundleEvidence(bundle: DecisionBundle, id: string): unknown | null {
  return bundle.sources.find(item => item.id === id)
    ?? bundle.claims.find(item => item.id === id)
    ?? bundle.offers.find(item => item.id === id)
    ?? bundle.unresolved.find(item => item.id === id)
    ?? null;
}

export function bearerFromRequest(request: Request): string | null {
  const value = request.headers.get("authorization") ?? "";
  const match = /^Bearer ([A-Za-z0-9_-]{32,100})$/.exec(value);
  return match?.[1] ?? null;
}

export function sessionPersistenceMode() {
  return decisionCacheEnabled() ? "runtime-cache" : process.env.DECISION_SESSION_STORE_DIR ? "filesystem" : "memory";
}
export function sessionPersistenceInfo() {
  const mode = sessionPersistenceMode();
  if (mode === "runtime-cache") return { mode, scope: "deployment-region", durability: "ephemeral" };
  return mode === "filesystem"
    ? { mode, scope: "single-host" as const, durability: "platform-dependent" as const }
    : { mode, durability: "process-local" as const, note: "Bounded in-memory sessions are lost when the server process restarts." };
}

/** Browser clients already receive the snapshot at advisor.decision. */
export function sessionForResponse(request: Request, session: DecisionSession) {
  if (request.headers.get("X-Decision-View") !== "advisor") return session;
  const { id, revision, input, status, updatedAt, expiresAt } = session;
  return { id, revision, input, status, updatedAt, expiresAt };
}

function publicSession(session: StoredSession): DecisionSession {
  if (session.bundle.trace.policyVersion !== RECOMMENDATION_POLICY_VERSION) throw new DecisionSessionError("Recommendation policy changed; start a new decision.", 410);
  const publicValue = { ...session };
  delete (publicValue as Partial<StoredSession>).tokenHash;
  return publicValue;
}
async function ownedSession(id: string, bearer: string | null): Promise<StoredSession | null> {
  if (!ID_PATTERN.test(id) || !bearer) return null;
  if (decisionCacheEnabled()) {
    const record = await loadDecision(id, bearer, MAX_SESSION_BYTES);
    if (!isStoredSession(record) || record.id !== id || record.expiresAt <= Date.now() || !tokenMatches(record.tokenHash, bearer)) return null;
    return record;
  }
  const session = liveSession(id);
  return session && tokenMatches(session.tokenHash, bearer) ? session : null;
}
function liveSession(id: string): StoredSession | null {
  const session = sessions.get(id);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) { sessions.delete(id); void removePersisted(id); return null; }
  return session;
}
function tokenMatches(expectedHash: string, token: string): boolean {
  if (!/^[A-Za-z0-9_-]{32,100}$/.test(token)) return false;
  const actual = Buffer.from(hashToken(token), "hex"), expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
function hashToken(token: string): string { return createHash("sha256").update(token).digest("hex"); }
function pushEvent(session: StoredSession, type: string, data: Record<string, unknown>) {
  const id = (session.events.at(-1)?.id ?? 0) + 1;
  session.events.push({ id, type, at: session.updatedAt, data });
  if (session.events.length > MAX_EVENTS) session.events.splice(0, session.events.length - MAX_EVENTS);
}
function validKnownValues(value: Record<string, unknown>): boolean {
  const enums: Record<string, readonly string[]> = {
    category: ["all", "phone", "tablet", "laptop", "watch", "band"],
    performancePreference: ["balanced", "performance", "battery", "portable", "screen", "camera", "storage"],
    conditionPreference: ["new_only", "used_ok", "refurbished_ok"],
    batteryPriority: ["balanced", "high"],
    interfaceNeed: ["any", "usb_c", "magsafe", "pencil"],
    replacementIntent: ["upgrade", "replace", "first_device"],
  };
  for (const [key, allowed] of Object.entries(enums)) if (value[key] !== undefined && !allowed.includes(value[key] as string)) return false;
  if (value.budget !== undefined && !normalizeBudget(value.budget)) return false;
  if (value.useCases !== undefined && !(typeof value.useCases === "string" || (Array.isArray(value.useCases) && value.useCases.length <= 32 && value.useCases.every(item => typeof item === "string" && item.length <= 160)))) return false;
  if (value.intent !== undefined && (typeof value.intent !== "string" || value.intent.length > 500)) return false;
  for (const key of ["maxResults", "minMemoryGb", "minStorageGb"] as const) {
    if (value[key] !== undefined && (typeof value[key] !== "number" || !Number.isFinite(value[key]) || value[key] <= 0 || value[key] > 100000)) return false;
  }
  return true;
}
function normalizedStrings(value: unknown, limit: number): string[] | null {
  if (typeof value === "string") value = [value];
  if (!Array.isArray(value) || value.length > limit || value.some(item => typeof item !== "string" || !item.trim() || item.length > 160)) return null;
  return [...new Set(value.map(item => (item as string).trim()))];
}
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function sanitizeObservation(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return { status: "failed", verification: "unverified" };
  return Object.fromEntries(Object.entries(value).filter(([key]) => ["id", "sourceId", "deviceId", "predicate", "status", "verification", "text", "contentHash", "observedAt", "error"].includes(key))
    .map(([key, item]) => [key, key === "text" && typeof item === "string" ? item.slice(0, 4000) : key === "error" && typeof item === "string" ? item.slice(0, 200) : item]));
}

async function ensureLoaded() {
  if (sessionRuntime.loaded) return;
  if (!sessionRuntime.loadingPromise) sessionRuntime.loadingPromise = loadSessions();
  const currentLoad = sessionRuntime.loadingPromise;
  try { await currentLoad; }
  finally { if (sessionRuntime.loadingPromise === currentLoad) sessionRuntime.loadingPromise = null; }
}

async function loadSessions() {
  const directory = process.env.DECISION_SESSION_STORE_DIR;
  if (directory) {
    const root = path.resolve(directory);
    await mkdir(root, { recursive: true, mode: 0o700 });
    let entriesScanned = 0;
    let readCount = 0;
    const handle = await opendir(root);
    for await (const entry of handle) {
      if (++entriesScanned > MAX_SESSIONS * 16) break;
      const name = entry.name;
      if (!/^[0-9a-f-]{36}\.json$/i.test(name)) continue;
      if (++readCount > MAX_SESSIONS * 4) break;
      // 会话文件由运行时创建，构建阶段无需收集项目中的 JSON 文件。
      const file = path.join(/* turbopackIgnore: true */ root, name);
      let info;
      try { info = await lstat(file); }
      catch (error) { if (isCode(error, "ENOENT")) continue; throw error; }
      if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_SESSION_BYTES) continue;
      let contents: string;
      try { contents = await readFile(/* turbopackIgnore: true */ file, "utf8"); }
      catch (error) { if (isCode(error, "ENOENT")) continue; throw error; }
      let parsed: unknown;
      try { parsed = JSON.parse(contents); }
      catch { continue; /* Corrupt stored records are skipped and never become trusted session state. */ }
      if (!isStoredSession(parsed) || parsed.expiresAt <= Date.now() || parsed.id !== name.slice(0, -5)) continue;
      if (sessions.size >= MAX_SESSIONS || totalStoredBytes() + info.size > MAX_TOTAL_SESSION_BYTES) continue;
      sessions.set(parsed.id, parsed);
    }
  }
  evictExcess();
  sessionRuntime.loaded = true;
}
function isCode(error: unknown, code: string): boolean { return isRecord(error) && error.code === code; }
function isStoredSession(value: unknown): value is StoredSession {
  if (!isRecord(value)) return false;
  return ID_PATTERN.test(String(value.id)) && typeof value.tokenHash === "string" && /^[a-f0-9]{64}$/.test(value.tokenHash)
    && (value.modelCallBudgetUsed === undefined || typeof value.modelCallBudgetUsed === "number" && Number.isSafeInteger(value.modelCallBudgetUsed) && value.modelCallBudgetUsed >= 0 && value.modelCallBudgetUsed <= 24)
    && typeof value.revision === "number" && Number.isInteger(value.revision) && value.revision >= 1 && isRecord(value.input) && isRecord(value.bundle)
    && Array.isArray(value.events) && Array.isArray(value.observations)
    && typeof value.researchBatches === "number" && Number.isInteger(value.researchBatches) && value.researchBatches >= 0 && value.researchBatches <= MAX_RESEARCH_CALLS_PER_SESSION
    && typeof value.researchSourcesSubmitted === "number" && Number.isInteger(value.researchSourcesSubmitted) && value.researchSourcesSubmitted >= 0 && value.researchSourcesSubmitted <= MAX_RESEARCH_SOURCES_PER_SESSION
    && (value.status === "active" || value.status === "cancelled")
    && typeof value.createdAt === "string" && typeof value.updatedAt === "string" && typeof value.expiresAt === "number";
}
const storedBytes = new WeakMap<StoredSession, number>();
function sessionBytes(session: StoredSession) {
  const cached = storedBytes.get(session);
  if (cached !== undefined) return cached;
  const bytes = Buffer.byteLength(JSON.stringify(session));
  storedBytes.set(session, bytes);
  return bytes;
}
function totalStoredBytes() {
  let total = 0;
  for (const session of sessions.values()) total += sessionBytes(session);
  return total;
}
function evictExcess(protectedId?: string) {
  const sorted = [...sessions.values()].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  for (const expired of sorted.filter(session => session.expiresAt <= Date.now())) { sessions.delete(expired.id); void removePersisted(expired.id); }
  while (sessions.size > MAX_SESSIONS || totalStoredBytes() > MAX_TOTAL_SESSION_BYTES) {
    const oldest = [...sessions.values()].filter(session => session.id !== protectedId).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))[0];
    if (!oldest) break;
    sessions.delete(oldest.id); void removePersisted(oldest.id);
  }
}
async function saveSession(session: StoredSession, token: string | null) {
  const serialized = JSON.stringify(session);
  const size = Buffer.byteLength(serialized);
  if (size > MAX_SESSION_BYTES) throw new DecisionSessionError("结果过大，请缩小品类或减少筛选条件。", 413);
  if (decisionCacheEnabled()) {
    if (!token || !tokenMatches(session.tokenHash, token)) throw new DecisionSessionError("Decision session not found.", 404);
    if (!await storeDecision(session.id, token, serialized, session.expiresAt)) {
      throw new DecisionSessionError("结果过大，请缩小品类或减少筛选条件。", 413);
    }
    return;
  }
  storedBytes.set(session, size);
  const directory = process.env.DECISION_SESSION_STORE_DIR;
  if (!directory) { sessions.set(session.id, session); evictExcess(session.id); return; }
  const previous = pendingWrites.get(session.id) ?? Promise.resolve();
  const write = previous.then(async () => {
    const root = path.resolve(directory);
    await mkdir(root, { recursive: true, mode: 0o700 });
    const target = path.join(/* turbopackIgnore: true */ root, `${session.id}.json`);
    const temporary = path.join(root, `.${session.id}.${process.pid}.${randomBytes(5).toString("hex")}.tmp`);
    try {
      if (!sessions.has(session.id)) evictForCapacity(size, session.id);
      else evictForCapacity(size - sessionBytes(sessions.get(session.id)!), session.id);
      await writeFile(temporary, serialized, { flag: "wx", mode: 0o600 });
      await rename(temporary, target);
      sessions.set(session.id, session);
      evictExcess(session.id);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  });
  pendingWrites.set(session.id, write);
  try { await write; } finally { if (pendingWrites.get(session.id) === write) pendingWrites.delete(session.id); }
}
function evictForCapacity(incomingBytes: number, protectedId: string) {
  const boundedIncoming = Math.max(0, incomingBytes);
  while (sessions.size + (sessions.has(protectedId) ? 0 : 1) > MAX_SESSIONS || totalStoredBytes() + boundedIncoming > MAX_TOTAL_SESSION_BYTES) {
    const oldest = [...sessions.values()].filter(session => session.id !== protectedId).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))[0];
    if (!oldest) break;
    sessions.delete(oldest.id);
    void removePersisted(oldest.id);
  }
}
async function serialized<T>(id: string, action: () => Promise<T>): Promise<T> {
  const previous = sessionLocks.get(id) ?? Promise.resolve();
  let unlock!: () => void;
  const gate = new Promise<void>(resolve => { unlock = resolve; });
  const tail = previous.catch(() => undefined).then(() => gate);
  sessionLocks.set(id, tail);
  await previous.catch(() => undefined);
  try { return await action(); }
  finally {
    unlock();
    if (sessionLocks.get(id) === tail) sessionLocks.delete(id);
  }
}
async function removePersisted(id: string) {
  const directory = process.env.DECISION_SESSION_STORE_DIR;
  if (directory && ID_PATTERN.test(id)) await unlink(path.join(/* turbopackIgnore: true */ path.resolve(directory), `${id}.json`)).catch(() => undefined);
}
