import { createHash } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";

export type DecisionResearchRequest = { id: string; sourceId: string; deviceId: string; predicate: string };
export type DecisionResearchGap = { id: string; deviceId?: string; predicate: string; sourceId?: string; sourceIds?: string[] };
export type DecisionResearchSource = { id: string; url: string };
export type SourceObservation = DecisionResearchRequest & {
  intentRevision?: number;
  status: "observed" | "failed" | "blocked" | "cancelled" | "budget_exhausted";
  verification: "unverified";
  text: string;
  contentHash?: string;
  observedAt: string;
  error?: string;
};

export type ResearchSummary = {
  status: "no_sources" | "already_investigated" | "observed_unverified" | "partial" | "failed" | "blocked" | "cancelled" | "budget_exhausted";
  counts: Record<SourceObservation["status"], number>;
  reason: string;
};

export function summarizeDecisionResearch(observations: readonly SourceObservation[], emptyReason: "no_sources" | "already_investigated" | "budget_exhausted" = "no_sources"): ResearchSummary {
  const counts = { observed: 0, failed: 0, blocked: 0, cancelled: 0, budget_exhausted: 0 };
  for (const item of observations) counts[item.status]++;
  const status: ResearchSummary["status"] = !observations.length ? emptyReason : counts.observed === observations.length ? "observed_unverified"
    : counts.observed > 0 ? "partial" : counts.cancelled > 0 ? "cancelled" : counts.budget_exhausted > 0 ? "budget_exhausted"
      : counts.blocked === observations.length ? "blocked" : "failed";
  const reasons: Record<ResearchSummary["status"], string> = {
    no_sources: "关键缺口没有可用的已登记来源；未执行抓取。",
    already_investigated: "本次需求下可用来源已调查；不重复消耗同一来源任务。",
    observed_unverified: "已取得资料，尚未经字段与适用范围核验，未改变决策事实。",
    partial: "仅部分来源取得资料；失败及未核验项仍保留。",
    failed: "来源获取失败，未补齐证据。",
    blocked: "来源被安全策略阻断，未补齐证据。",
    cancelled: "研究已取消，不能视为证据已补齐。",
    budget_exhausted: "研究时间、流量或会话来源额度已耗尽，剩余缺口待处理。",
  };
  return { status, counts, reason: reasons[status] };
}

export class DecisionResearchError extends Error {
  constructor(message: string) { super(message); this.name = "DecisionResearchError"; }
}

export type DecisionResearchResponse = { status: number; contentType: string | null; body: Uint8Array };
export type DecisionResearchOptions = {
  signal?: AbortSignal;
  deadlineMs?: number;
  maxBytes?: number;
  now?: () => Date;
  resolveHost?: (hostname: string, signal: AbortSignal) => Promise<Array<{ address: string }>>;
  requestSource?: (url: URL, pinnedAddress: string, signal: AbortSignal, byteLimit: number) => Promise<DecisionResearchResponse>;
};

const MAX_RESEARCH_CALLS = 4;
const DEFAULT_BYTE_LIMIT = 128 * 1024;
const DEFAULT_DEADLINE_MS = 8_000;
const MAX_CACHE_ENTRIES = 100;
const CACHE_TTL_MS = 10 * 60_000;
const cache = new Map<string, { expiresAt: number; contentHash: string; text: string; observedAt: string }>();

/** Selects only gaps tied to a known server-side source ID, with deterministic deduplication. */
export function planDecisionResearch(
  gaps: readonly DecisionResearchGap[],
  sources: ReadonlyMap<string, DecisionResearchSource>,
  maxCalls = MAX_RESEARCH_CALLS,
  previous: readonly unknown[] = [],
): DecisionResearchRequest[] {
  const limit = Math.max(0, Math.min(MAX_RESEARCH_CALLS, Math.floor(Number.isFinite(maxCalls) ? maxCalls : MAX_RESEARCH_CALLS)));
  const planned: DecisionResearchRequest[] = [];
  const seenGaps = new Set<string>();
  const seenRequests = new Set(previous.flatMap(value => {
    if (!value || typeof value !== "object") return [];
    const item = value as SourceObservation;
    return validRequest(item) && ["observed", "failed", "blocked"].includes(item.status)
      ? [JSON.stringify([item.sourceId, item.deviceId, item.predicate])] : [];
  }));
  for (const gap of gaps) {
    if (planned.length >= limit) break;
    if (!validIdentifier(gap?.id) || !validIdentifier(gap.deviceId) || !validIdentifier(gap.predicate) || seenGaps.has(gap.id)) continue;
    seenGaps.add(gap.id);
    const sourceIds = Array.isArray(gap.sourceIds) ? gap.sourceIds : [];
    const sourceId = [gap.sourceId, ...sourceIds].find(id => typeof id === "string" && sources.has(id)
      && !seenRequests.has(JSON.stringify([id, gap.deviceId, gap.predicate])));
    if (!sourceId) continue;
    const fingerprint = JSON.stringify([sourceId, gap.deviceId, gap.predicate]);
    if (seenRequests.has(fingerprint)) continue;
    seenRequests.add(fingerprint);
    planned.push({ id: gap.id, sourceId, deviceId: gap.deviceId, predicate: gap.predicate });
  }
  return planned;
}

/** Fetches at most four server-registered sources. All observations remain unverified evidence. */
export async function researchDecisionSources(
  requests: readonly DecisionResearchRequest[],
  sources: ReadonlyMap<string, DecisionResearchSource>,
  options: DecisionResearchOptions = {},
): Promise<SourceObservation[]> {
  const uniqueRequests = (Array.isArray(requests) ? dedupeRequests(requests) : []).slice(0, MAX_RESEARCH_CALLS);
  const observations: SourceObservation[] = [];
  const startedAt = Date.now();
  const requestedDeadline = Number.isFinite(options.deadlineMs) ? options.deadlineMs! : DEFAULT_DEADLINE_MS;
  const requestedBytes = Number.isFinite(options.maxBytes) ? options.maxBytes! : DEFAULT_BYTE_LIMIT;
  const deadlineMs = Math.max(1, Math.min(30_000, requestedDeadline));
  const byteLimit = Math.max(1, Math.min(256 * 1024, requestedBytes));
  let remainingBytes = byteLimit;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("deadline"), deadlineMs);
  const onExternalAbort = () => controller.abort("cancelled");
  if (options.signal?.aborted) onExternalAbort();
  else options.signal?.addEventListener("abort", onExternalAbort, { once: true });

  try {
    for (let index = 0; index < uniqueRequests.length; index++) {
      const request = uniqueRequests[index];
      const now = options.now ?? (() => new Date());
      const urlValue = sources.get(request.sourceId)?.url;
      if (!validRequest(request) || !urlValue) {
        observations.push(observation(request, "blocked", now(), "Source is not registered."));
        continue;
      }

      const parsedUrl = validateSourceUrl(urlValue);
      if (!parsedUrl) {
        observations.push(observation(request, "blocked", now(), "Source URL is not allowed."));
        continue;
      }

      if (options.signal?.aborted || controller.signal.aborted) {
        observations.push(observation(request, isDeadline(controller) ? "budget_exhausted" : "cancelled", now()));
        continue;
      }
      if (Date.now() - startedAt >= deadlineMs) {
        controller.abort("deadline");
        observations.push(observation(request, "budget_exhausted", now()));
        continue;
      }

      const cacheKey = parsedUrl.href;
      const cached = cache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        observations.push({ ...request, status: "observed", verification: "unverified", text: cached.text, contentHash: cached.contentHash, observedAt: cached.observedAt });
        continue;
      }
      if (cached) cache.delete(cacheKey);

      if (remainingBytes <= 0) {
        observations.push(observation(request, "budget_exhausted", now(), "Research batch byte budget is exhausted."));
        continue;
      }

      try {
        const resolveHost = options.resolveHost ?? resolvePublicHost;
        const resolved = await raceAbort(resolveHost(parsedUrl.hostname, controller.signal), controller.signal);
        if (!resolved.length || resolved.some(({ address }) => !isPublicResearchAddress(address))) {
          observations.push(observation(request, "blocked", now(), "Source resolves to a non-public address."));
          continue;
        }
        const pinnedAddress = resolved[0].address;
        const transport = options.requestSource ?? requestPinnedHttps;
        const response = await raceAbort(transport(parsedUrl, pinnedAddress, controller.signal, remainingBytes), controller.signal);
        const receivedBytes = response.body.byteLength;
        if (receivedBytes > remainingBytes) {
          remainingBytes = 0;
          observations.push(observation(request, "budget_exhausted", now(), "Source exceeded the byte budget."));
          continue;
        }
        remainingBytes -= receivedBytes;
        if (response.status >= 300 && response.status < 400) {
          observations.push(observation(request, "blocked", now(), "Redirects are not followed."));
          continue;
        }
        if (response.status < 200 || response.status >= 300) {
          observations.push(observation(request, "failed", now(), `Source returned HTTP ${response.status}.`));
          continue;
        }
        const contentType = response.contentType;
        if (!isTextContentType(contentType)) {
          observations.push(observation(request, "failed", now(), "Source did not return a supported text document."));
          continue;
        }
        const contentHash = createHash("sha256").update(response.body).digest("hex");
        const text = inertText(response.body, contentType);
        const observedAt = now().toISOString();
        const result: SourceObservation = { ...request, status: "observed", verification: "unverified", text, contentHash, observedAt };
        remember(cacheKey, { contentHash, text, observedAt });
        observations.push(result);
      } catch (error) {
        if (controller.signal.aborted || options.signal?.aborted) {
          observations.push(observation(request, isDeadline(controller) ? "budget_exhausted" : "cancelled", now()));
        } else if (error instanceof ResearchBudgetError) {
          remainingBytes = Math.max(0, remainingBytes - error.bytesReceived);
          observations.push(observation(request, "budget_exhausted", now(), error.message));
        } else {
          const candidateBytes = error && typeof error === "object" && "bytesReceived" in error && typeof error.bytesReceived === "number" ? error.bytesReceived : 0;
          const bytesReceived = Number.isFinite(candidateBytes) ? Math.max(0, candidateBytes) : 0;
          remainingBytes = Math.max(0, remainingBytes - bytesReceived);
          observations.push(observation(request, "failed", now(), error instanceof Error ? error.message.slice(0, 160) : "Source request failed."));
        }
      }
    }
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onExternalAbort);
  }
  return observations;
}

export function isPublicResearchAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return isPublicIPv4(address);
  if (family !== 6) return false;
  const bytes = ipv6ToBytes(address);
  if (!bytes) return false;
  const ipv4Mapped = bytes.slice(0, 10).every(byte => byte === 0) && bytes[10] === 0xff && bytes[11] === 0xff;
  if (ipv4Mapped) return isPublicIPv4(bytes.slice(12).join("."));
  if ((bytes[0] & 0xe0) !== 0x20) return false; // Global-unicast allocation only.
  const documentation2001 = bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8;
  const special2001 = bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] <= 1;
  const sixToFour = bytes[0] === 0x20 && bytes[1] === 0x02;
  const documentation3fff = bytes[0] === 0x3f && (bytes[1] & 0xf0) === 0xf0;
  if (special2001 || documentation2001 || sixToFour || documentation3fff) return false;
  return true;
}

function validIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 160 && !/[\u0000-\u001f\u007f]/.test(value);
}

function validRequest(value: DecisionResearchRequest): boolean {
  return Boolean(value && validIdentifier(value.id) && validIdentifier(value.sourceId) && validIdentifier(value.deviceId) && validIdentifier(value.predicate));
}

function dedupeRequests(requests: readonly DecisionResearchRequest[]): DecisionResearchRequest[] {
  const byFingerprint = new Map<string, DecisionResearchRequest>();
  const seenIds = new Set<string>();
  for (const request of requests) {
    if (!validRequest(request)) continue;
    if (seenIds.has(request.id)) continue;
    seenIds.add(request.id);
    const key = JSON.stringify([request.id, request.sourceId, request.deviceId, request.predicate]);
    if (!byFingerprint.has(key)) byFingerprint.set(key, request);
  }
  return [...byFingerprint.values()];
}

function validateSourceUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    const authority = value.match(/^https:\/\/([^/?#]+)/i)?.[1] ?? "";
    const rawPath = value.match(/^https:\/\/[^/?#]+([^?#]*)/i)?.[1] ?? "/";
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    if (url.protocol !== "https:" || url.username || url.password || !authority || authority.includes(":") || authority.includes("@") || url.port) return null;
    if (!host || isIP(host) || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(host)) return null;
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return null;
    let pathToCheck = rawPath;
    for (let i = 0; i < 2; i++) {
      if (pathToCheck.includes("\\") || pathToCheck.split("/").some(part => part === "." || part === "..")) return null;
      try { pathToCheck = decodeURIComponent(pathToCheck); } catch { return null; }
    }
    if (pathToCheck.includes("\\") || pathToCheck.split("/").some(part => part === "." || part === "..")) return null;
    url.hostname = host;
    url.hash = "";
    return url;
  } catch { return null; }
}

function isPublicIPv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b, c] = parts;
  return !(a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 0 && c === 0) || (a === 192 && b === 0 && c === 2) ||
    (a === 192 && b === 88 && c === 99) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113) || a >= 224);
}

function ipv6ToBytes(address: string): Uint8Array | null {
  let input = address.toLowerCase();
  if (input.includes("%")) return null;
  const ipv4Tail = input.match(/(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  if (ipv4Tail) {
    const parts = ipv4Tail.split(".").map(Number);
    if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return null;
    input = input.slice(0, -ipv4Tail.length) + ((parts[0] << 8) | parts[1]).toString(16) + ":" + ((parts[2] << 8) | parts[3]).toString(16);
  }
  const [left, right = ""] = input.split("::");
  const leftWords = left ? left.split(":") : [];
  const rightWords = right ? right.split(":") : [];
  const missing = 8 - leftWords.length - rightWords.length;
  const words = input.includes("::") ? [...leftWords, ...Array(Math.max(0, missing)).fill("0"), ...rightWords] : leftWords;
  if (words.length !== 8 || words.some(word => !/^[0-9a-f]{1,4}$/.test(word))) return null;
  return Uint8Array.from(words.flatMap(word => {
    const value = Number.parseInt(word, 16);
    return [value >> 8, value & 255];
  }));
}

async function resolvePublicHost(hostname: string, signal: AbortSignal): Promise<Array<{ address: string }>> {
  const records = await raceAbort(dnsLookup(hostname, { all: true, verbatim: true }), signal);
  return records.map(record => ({ address: record.address }));
}

function requestPinnedHttps(url: URL, pinnedAddress: string, signal: AbortSignal, byteLimit: number): Promise<DecisionResearchResponse> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    const family = isIP(pinnedAddress);
    const request = httpsRequest(url, {
      method: "GET",
      signal,
      headers: { accept: "text/html,application/xhtml+xml,text/plain;q=0.9", "user-agent": "DecisionResearch/1.0" },
      lookup: (hostname, lookupOptions, callback) => {
        if (hostname.toLowerCase() !== url.hostname.toLowerCase()) return callback(new Error("Unexpected DNS lookup host"), "0.0.0.0", 4);
        if (lookupOptions?.all) return callback(null, [{ address: pinnedAddress, family }]);
        return callback(null, pinnedAddress, family);
      },
    }, response => {
      const status = response.statusCode ?? 0;
      const rawType = response.headers["content-type"];
      const contentType = Array.isArray(rawType) ? rawType[0] ?? null : rawType ?? null;
      if (status >= 300 && status < 400) {
        settled = true;
        response.destroy();
        resolve({ status, contentType, body: new Uint8Array() });
        return;
      }
      const declared = Number(response.headers["content-length"]);
      if (Number.isFinite(declared) && declared > byteLimit) {
        const error = new ResearchBudgetError("Source exceeded the byte budget.", 0);
        response.destroy(error);
        fail(error);
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer | string) => {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += bytes.byteLength;
        if (size > byteLimit) {
          const error = new ResearchBudgetError("Source exceeded the byte budget.", size);
          response.destroy(error);
          fail(error);
        } else chunks.push(bytes);
      });
      response.on("end", () => {
        if (settled) return;
        settled = true;
        resolve({ status, contentType, body: new Uint8Array(Buffer.concat(chunks)) });
      });
      response.on("error", error => fail(new ResearchTransportError(error.message, size)));
      response.on("aborted", () => fail(new ResearchTransportError("Source response was interrupted.", size)));
    });
    request.on("error", error => fail(new ResearchTransportError(error.message, 0)));
    request.end();
  });
}

function isTextContentType(value: string | null): value is string {
  return Boolean(value && /^(text\/(?:html|plain)|application\/(?:xhtml\+xml|html))(?:\s*;|$)/i.test(value));
}

function inertText(body: Uint8Array, contentType: string): string {
  let text = new TextDecoder("utf-8").decode(body);
  if (/html|xhtml/i.test(contentType)) {
    text = text.replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ").replace(/<[^>]*>/g, " ");
    text = text.replace(/&(?:amp|lt|gt|quot|apos|nbsp);/gi, entity => ({ "&amp;": "&", "&quot;": '"', "&apos;": "'", "&nbsp;": " " }[entity.toLowerCase()] ?? entity));
    text = text.replace(/&#(x[0-9a-f]+|\d+);/gi, (_match, code: string) => {
      const value = code[0].toLowerCase() === "x" ? Number.parseInt(code.slice(1), 16) : Number.parseInt(code, 10);
      if (value === 60 || value === 62) return `&#${code};`;
      return Number.isFinite(value) && value >= 32 && value <= 0x10ffff ? String.fromCodePoint(value) : " ";
    });
  }
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 32_000);
}

function remember(key: string, content: { contentHash: string; text: string; observedAt: string }): void {
  cache.delete(key);
  while (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value as string);
  cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, ...content });
}

function observation(request: DecisionResearchRequest, status: SourceObservation["status"], at: Date, error?: string): SourceObservation {
  return { ...request, status, verification: "unverified", text: "", observedAt: at.toISOString(), ...(error ? { error } : {}) };
}

function isDeadline(controller: AbortController): boolean {
  return controller.signal.aborted && controller.signal.reason === "deadline";
}

function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error("Operation cancelled."));
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => signal.removeEventListener("abort", onAbort);
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("Operation cancelled."));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(value => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    }, error => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    });
  });
}

class ResearchBudgetError extends Error {
  constructor(message: string, readonly bytesReceived: number) { super(message); this.name = "ResearchBudgetError"; }
}

class ResearchTransportError extends Error {
  constructor(message: string, readonly bytesReceived: number) { super(message); this.name = "ResearchTransportError"; }
}
