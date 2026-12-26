import { decisionRegion } from "@/lib/decision-response";
import { decisionForResponse } from "@/lib/decision-view";
import { advisorRunnerFor } from "@/lib/decision-agent";
import { AgentStop } from "@/lib/decision-agent-model";
import { NextResponse } from "next/server";
import { sessionForResponse } from "@/lib/decision-session";
import { DecisionInputError, decisionToAdvisorOutput } from "@/lib/decision-core";
import { acquireDecisionQuota, DecisionRequestError, readDecisionJson } from "@/lib/decision-governance";
import { bearerFromRequest, cancelOwnedDecisionSession, DecisionSessionError, getOwnedDecisionSession, updateOwnedDecisionSession } from "@/lib/decision-session";

export const runtime = "nodejs";
const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  let release: (() => void) | undefined;
  try {
    release = acquireDecisionQuota(request);
    const { id } = await context.params;
    const session = await getOwnedDecisionSession(id, bearerFromRequest(request));
    if (!session) return NextResponse.json({ error: "Decision session not found." }, { status: 404, headers: PRIVATE_HEADERS });
    return NextResponse.json({ session: sessionForResponse(request, session), advisor: decisionToAdvisorOutput(decisionForResponse(request, session.bundle)) }, { headers: PRIVATE_HEADERS });
  } catch (error) { return errorResponse(error); }
  finally { release?.(); }
}

export async function PATCH(request: Request, context: RouteContext) {
  const started = performance.now();
  let release: (() => void) | undefined;
  try {
    release = acquireDecisionQuota(request);
    const { id } = await context.params;
    const body: unknown = await readDecisionJson(request);
    if (!isRecord(body)) throw new DecisionSessionError("A patch object is required.", 400);
    if (body.expectedRevision === undefined) throw new DecisionSessionError("expectedRevision is required.", 400);
    if (body.text !== undefined && (typeof body.text !== "string" || body.text.length > 500)) throw new DecisionSessionError("text must be a short string.", 400);
    const result = await updateOwnedDecisionSession(id, bearerFromRequest(request), body.expectedRevision, body.patch, advisorRunnerFor(request), { text: body.text, agentTurn: true, adaptive: true, signal: request.signal });
    const response = NextResponse.json({ ...result, session: sessionForResponse(request, result.session), advisor: decisionToAdvisorOutput(decisionForResponse(request, result.session.bundle)) }, { headers: PRIVATE_HEADERS });
    response.headers.set("Server-Timing", `region;desc="${decisionRegion()}", handler;dur=${(performance.now() - started).toFixed(1)}`);
    return response;
  } catch (error) { return errorResponse(error); }
  finally { release?.(); }
}

export async function DELETE(request: Request, context: RouteContext) {
  let release: (() => void) | undefined;
  try {
    release = acquireDecisionQuota(request);
    const { id } = await context.params;
    const session = await cancelOwnedDecisionSession(id, bearerFromRequest(request));
    if (!session) return NextResponse.json({ error: "Decision session not found." }, { status: 404, headers: PRIVATE_HEADERS });
    return NextResponse.json({ session: sessionForResponse(request, session) }, { headers: PRIVATE_HEADERS });
  } catch (error) { return errorResponse(error); }
  finally { release?.(); }
}

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function errorResponse(error: unknown) {
  if (error instanceof AgentStop) return NextResponse.json({ error: "Decision cancelled." }, { status: 408, headers: { "Cache-Control": "private, no-store" } });
  if (error instanceof DecisionInputError || error instanceof DecisionSessionError || error instanceof DecisionRequestError) {
    const headers = error instanceof DecisionRequestError && error.retryAfterSeconds ? { "Retry-After": String(error.retryAfterSeconds) } : undefined;
    return NextResponse.json({ error: error.message }, { status: error.status, headers: { ...PRIVATE_HEADERS, ...headers } });
  }
  return NextResponse.json({ error: "Decision request failed." }, { status: 500, headers: PRIVATE_HEADERS });
}
