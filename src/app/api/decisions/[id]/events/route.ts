import { acquireDecisionQuota, acquireDecisionStream, DecisionRequestError } from "@/lib/decision-governance";
import { bearerFromRequest, getOwnedDecisionEvents, DecisionSessionError } from "@/lib/decision-session";

export const runtime = "nodejs";
const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  let release: (() => void) | undefined;
  let releaseStream: (() => void) | undefined;
  try {
    release = acquireDecisionQuota(request);
    const { id } = await context.params;
    const bearer = bearerFromRequest(request);
    const initial = await getOwnedDecisionEvents(id, bearer, parseEventId(request.headers.get("last-event-id")));
    if (!initial) return Response.json({ error: "Decision session not found." }, { status: 404, headers: PRIVATE_HEADERS });
    releaseStream = acquireDecisionStream(id);
    release?.(); release = undefined;
    const encoder = new TextEncoder();
    let closed = false;
    let finished = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pollTimer: ReturnType<typeof setInterval> | undefined;
    let lastId = parseEventId(request.headers.get("last-event-id"));
    const finish = () => {
      if (finished) return;
      finished = true;
      closed = true;
      if (timer) clearTimeout(timer);
      if (pollTimer) clearInterval(pollTimer);
      request.signal.removeEventListener("abort", abort);
      releaseStream?.(); releaseStream = undefined;
    };
    const abort = () => { finish(); try { controllerClose(); } catch {} };
    let controllerClose = () => {};
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controllerClose = () => controller.close();
        const send = (event: string, data: unknown, eventId?: number) => {
          if (eventId !== undefined) lastId = eventId;
          controller.enqueue(encoder.encode(`${eventId === undefined ? "" : `id: ${eventId}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        };
        const oldest = initial.session.events[0]?.id;
        if (oldest !== undefined && lastId > 0 && lastId < oldest - 1) send("replay-gap", { oldestAvailableEventId: oldest });
        for (const event of initial.events) send(event.type, event.data, event.id);
        if (initial.session.status === "cancelled") { send("end", { status: "cancelled" }); controller.close(); finish(); return; }
        request.signal.addEventListener("abort", abort, { once: true });
        if (lastId === 0) send("checkpoint", { latestEventId: initial.session.events.at(-1)?.id ?? 0 });
        timer = setTimeout(() => {
          if (!closed) { send("end", { status: "checkpoint", latestEventId: lastId }); try { controller.close(); } catch {} finish(); }
        }, 30_000);
        void (async () => {
          try {
            while (!closed && !request.signal.aborted) {
              await new Promise(resolve => { pollTimer = setTimeout(resolve, 1_000); });
              pollTimer = undefined;
              if (closed || request.signal.aborted) break;
              const current = await getOwnedDecisionEvents(id, bearer, lastId);
              if (!current) { send("end", { status: "unavailable" }); break; }
              for (const event of current.events) send(event.type, event.data, event.id);
              if (current.session.status === "cancelled") { send("end", { status: "cancelled" }); break; }
            }
          } catch { /* Client disconnects close the stream; do not log capability data. */ }
          finally {
            if (!closed) { try { controller.close(); } catch {} }
            finish();
          }
        })();
      },
      cancel() { finish(); },
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "private, no-store, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" } });
  } catch (error) {
    if (error instanceof DecisionSessionError || error instanceof DecisionRequestError) {
      const headers = error instanceof DecisionRequestError && error.retryAfterSeconds ? { "Retry-After": String(error.retryAfterSeconds) } : undefined;
      return Response.json({ error: error.message }, { status: error.status, headers: { ...PRIVATE_HEADERS, ...headers } });
    }
    return Response.json({ error: "Decision event stream failed." }, { status: 500, headers: PRIVATE_HEADERS });
  } finally { release?.(); }
}

function parseEventId(value: string | null): number {
  if (!value || !/^\d{1,12}$/.test(value)) return 0;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : 0;
}
