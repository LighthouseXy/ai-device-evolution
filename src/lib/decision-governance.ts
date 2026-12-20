const MAX_JSON_BYTES = 32 * 1024;
const MAX_JSON_READ_MS = 5_000;
const ANONYMOUS_WINDOW_MS = 60_000;
const ANONYMOUS_REQUESTS_PER_WINDOW = 12;
const MAX_CONCURRENT_DECISION_REQUESTS = 3;
const MAX_CONCURRENT_DECISION_STREAMS = 3;

export class DecisionRequestError extends Error {
  readonly status: number;
  readonly retryAfterSeconds?: number;

  constructor(status: number, message: string, retryAfterSeconds?: number) {
    super(message);
    this.name = "DecisionRequestError";
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** Read a small JSON request without allowing Content-Length to bypass the stream cap. */
export async function readDecisionJson(request: Request, options: { timeoutMs?: number } = {}): Promise<unknown> {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/json" && !/^application\/[a-z0-9.+-]+\+json$/.test(contentType ?? "")) {
    throw new DecisionRequestError(415, "Content-Type must be JSON.");
  }

  const declaredLength = request.headers.get("content-length");
  if (declaredLength && (!/^\d+$/.test(declaredLength) || Number(declaredLength) > MAX_JSON_BYTES)) {
    throw new DecisionRequestError(413, "Request body exceeds 32 KiB.");
  }
  if (!request.body || request.bodyUsed) throw new DecisionRequestError(400, "A JSON request body is required.");

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const timeoutMs = Math.min(MAX_JSON_READ_MS, Math.max(1, options.timeoutMs ?? MAX_JSON_READ_MS));
  const deadline = Date.now() + timeoutMs;
  const abortListener = () => interrupt("Request body read was cancelled.");
  let interrupted = false;
  let interruptionError: DecisionRequestError | undefined;
  let interruptReject: ((error: DecisionRequestError) => void) | undefined;
  const interruption = new Promise<never>((_resolve, reject) => { interruptReject = reject; });
  const interrupt = (message: string) => {
    if (interrupted) return;
    interrupted = true;
    interruptionError = new DecisionRequestError(408, message);
    void reader.cancel(message).catch(() => undefined);
    interruptReject?.(interruptionError);
  };
  if (request.signal.aborted) abortListener();
  else request.signal.addEventListener("abort", abortListener, { once: true });
  const timer = setTimeout(() => interrupt("Request body read timed out."), timeoutMs);
  try {
    while (true) {
      if (size > MAX_JSON_BYTES) throw new DecisionRequestError(413, "Request body exceeds 32 KiB.");
      if (request.signal.aborted) throw new DecisionRequestError(408, "Request body read was cancelled.");
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) throw new DecisionRequestError(408, "Request body read timed out.");
      const { done, value } = await Promise.race([reader.read(), interruption]);
      if (interrupted) throw interruptionError;
      if (done) break;
      size += value.byteLength;
      if (size > MAX_JSON_BYTES) {
        void reader.cancel("request body limit exceeded").catch(() => undefined);
        throw new DecisionRequestError(413, "Request body exceeds 32 KiB.");
      }
      chunks.push(value);
    }
  } catch (error) {
    if (!interrupted) void reader.cancel("request body read failed").catch(() => undefined);
    if (error instanceof DecisionRequestError) throw error;
    throw interruptionError ?? new DecisionRequestError(400, "Could not read request body.");
  } finally {
    clearTimeout(timer);
    request.signal.removeEventListener("abort", abortListener);
    try { reader.releaseLock(); } catch { /* A pending cancelled read may still hold the lock. */ }
  }

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch {
    throw new DecisionRequestError(400, "Request body must be valid UTF-8 JSON.");
  }
}

type GovernanceRuntime = { quotaWindowStartedAt: number; anonymousRequestCount: number; concurrentRequests: number; activeDecisionStreams: Set<string> };
const runtimeGlobal = globalThis as typeof globalThis & { __deviceDecisionGovernanceV2?: GovernanceRuntime };
const governance = runtimeGlobal.__deviceDecisionGovernanceV2 ??= { quotaWindowStartedAt: Date.now(), anonymousRequestCount: 0, concurrentRequests: 0, activeDecisionStreams: new Set<string>() };

/** Anonymous callers share a process-local bucket; forwarding headers are deliberately ignored. */
export function acquireDecisionQuota(request: Request): () => void {
  void request; // Anonymous traffic intentionally shares one bucket until trusted auth/proxy identity exists.
  const now = Date.now();
  if (now - governance.quotaWindowStartedAt >= ANONYMOUS_WINDOW_MS) {
    governance.quotaWindowStartedAt = now;
    governance.anonymousRequestCount = 0;
  }

  if (governance.concurrentRequests >= MAX_CONCURRENT_DECISION_REQUESTS) {
    throw new DecisionRequestError(429, "Too many decision requests are running.", 1);
  }
  if (governance.anonymousRequestCount >= ANONYMOUS_REQUESTS_PER_WINDOW) {
    const retryAfter = Math.max(1, Math.ceil((governance.quotaWindowStartedAt + ANONYMOUS_WINDOW_MS - now) / 1000));
    throw new DecisionRequestError(429, "Anonymous decision request quota exceeded.", retryAfter);
  }

  governance.anonymousRequestCount += 1;
  governance.concurrentRequests += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    governance.concurrentRequests = Math.max(0, governance.concurrentRequests - 1);
  };
}

/** Bounds long-lived event streams separately from short request work. Call after session ownership is checked. */
export function acquireDecisionStream(sessionId: string): () => void {
  if (!sessionId || governance.activeDecisionStreams.has(sessionId) || governance.activeDecisionStreams.size >= MAX_CONCURRENT_DECISION_STREAMS) {
    throw new DecisionRequestError(429, "Too many decision event streams are open.", 1);
  }
  governance.activeDecisionStreams.add(sessionId);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    governance.activeDecisionStreams.delete(sessionId);
  };
}
