import { decisionForResponse } from "@/lib/decision-view";
import { advisorRunnerFor } from "@/lib/decision-agent";
import { AgentStop } from "@/lib/decision-agent-model";
import { NextResponse } from "next/server";
import { sessionForResponse } from "@/lib/decision-session";
import { DecisionInputError, decisionToAdvisorOutput } from "@/lib/decision-core";
import { acquireDecisionQuota, DecisionRequestError, readDecisionJson } from "@/lib/decision-governance";
import { bearerFromRequest, DecisionSessionError, updateOwnedDecisionSession } from "@/lib/decision-session";

export const runtime = "nodejs";
const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };
type RouteContext = { params: Promise<{ id: string }> };

/** A turn is only interpreted against the owned server-side intent; submitted history/facts are ignored. */
export async function POST(request: Request, context: RouteContext) {
  let release: (() => void) | undefined;
  try {
    release = acquireDecisionQuota(request);
    const { id } = await context.params;
    const body: unknown = await readDecisionJson(request);
    if (!isRecord(body) || !Number.isInteger(body.expectedRevision) || typeof body.text !== "string") {
      throw new DecisionSessionError("expectedRevision and text are required.", 400);
    }
    const result = await updateOwnedDecisionSession(id, bearerFromRequest(request), body.expectedRevision, undefined, advisorRunnerFor(request), { text: body.text, agentTurn: true, adaptive: true, signal: request.signal });
    return NextResponse.json({ ...result, session: sessionForResponse(request, result.session), advisor: decisionToAdvisorOutput(decisionForResponse(request, result.session.bundle)) }, { headers: PRIVATE_HEADERS });
  } catch (error) {
    if (error instanceof AgentStop) return NextResponse.json({ error: "Decision cancelled." }, { status: 408 });
    if (error instanceof DecisionInputError || error instanceof DecisionSessionError || error instanceof DecisionRequestError) {
      const headers = error instanceof DecisionRequestError && error.retryAfterSeconds ? { "Retry-After": String(error.retryAfterSeconds) } : undefined;
      return NextResponse.json({ error: error.message }, { status: error.status, headers: { ...PRIVATE_HEADERS, ...headers } });
    }
    return NextResponse.json({ error: "Decision turn failed." }, { status: 500, headers: PRIVATE_HEADERS });
  } finally { release?.(); }
}

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
