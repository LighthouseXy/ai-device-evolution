import { NextResponse } from "next/server";
import { planDecisionResearch, researchDecisionSources, summarizeDecisionResearch, type DecisionResearchSource } from "@/lib/decision-research";
import { acquireDecisionQuota, DecisionRequestError, readDecisionJson } from "@/lib/decision-governance";
import { appendDecisionObservations, bearerFromRequest, claimDecisionResearchBatch, DecisionSessionError, getOwnedDecisionSession, MAX_RESEARCH_SOURCES_PER_SESSION, recordDecisionResearchEvent, withResearchController } from "@/lib/decision-session";

export const runtime = "nodejs";
const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };
type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext) {
  let release: (() => void) | undefined;
  try {
    release = acquireDecisionQuota(request);
    const { id } = await context.params;
    const body: unknown = await readDecisionJson(request);
    if (!isRecord(body) || !Number.isInteger(body.expectedRevision)) throw new DecisionSessionError("expectedRevision is required.", 400);
    const bearer = bearerFromRequest(request);
    const session = await getOwnedDecisionSession(id, bearer);
    if (!session) throw new DecisionSessionError("Decision session not found.", 404);
    if (session.revision !== body.expectedRevision) throw new DecisionSessionError("Decision session revision conflict.", 409);
    if (session.status !== "active") throw new DecisionSessionError("Decision session is cancelled.", 410);
    const sourceMap = new Map<string, DecisionResearchSource>(session.bundle.sources.map(source => [source.id, { id: source.id, url: source.sourceUrl }]));
    const gaps = session.bundle.unresolved.filter((gap): gap is typeof gap & { deviceId: string } => typeof gap.deviceId === "string");
    const remaining = Math.max(0, MAX_RESEARCH_SOURCES_PER_SESSION - session.researchSourcesSubmitted);
    const previous = session.observations.filter(item => isRecord(item) && item.intentRevision === session.revision);
    const requests = planDecisionResearch(gaps, sourceMap, Math.min(4, remaining), previous);
    const emptyReason = remaining === 0 ? "budget_exhausted" : planDecisionResearch(gaps, sourceMap).length ? "already_investigated" : "no_sources";
    const result = await withResearchController(id, async signal => {
      const usage = await claimDecisionResearchBatch(id, bearer, session.revision, requests.length);
      if (requests.length) await recordDecisionResearchEvent(id, bearer, session.revision, "research.started", {
        sourceCountSubmitted: requests.length,
        researchBatches: usage.researchBatches,
        researchSourcesSubmitted: usage.researchSourcesSubmitted,
      });
      const observations = await researchDecisionSources(requests, sourceMap, { signal: AbortSignal.any([signal, request.signal]) });
      const summary = summarizeDecisionResearch(observations, emptyReason);
      await appendDecisionObservations(id, bearer, session.revision, observations);
      const updated = await recordDecisionResearchEvent(id, bearer, session.revision, "research.completed", { observationCount: observations.length, ...summary });
      return { observations, researchUsage: usage, summary, session: updated };
    });
    return NextResponse.json({ decisionId: session.bundle.decisionId, ...result }, { headers: PRIVATE_HEADERS });
  } catch (error) {
    if (error instanceof DecisionSessionError || error instanceof DecisionRequestError) {
      const headers = error instanceof DecisionRequestError && error.retryAfterSeconds ? { "Retry-After": String(error.retryAfterSeconds) } : undefined;
      return NextResponse.json({ error: error.message }, { status: error.status, headers: { ...PRIVATE_HEADERS, ...headers } });
    }
    return NextResponse.json({ error: "Decision research failed." }, { status: 500, headers: PRIVATE_HEADERS });
  } finally { release?.(); }
}

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
