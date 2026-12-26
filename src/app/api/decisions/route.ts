import { decisionForResponse } from "@/lib/decision-view";
import { advisorRunnerFor } from "@/lib/decision-agent";
import { AgentStop } from "@/lib/decision-agent-model";
import { NextResponse } from "next/server";
import { sessionForResponse } from "@/lib/decision-session";
import { DecisionInputError, decisionToAdvisorOutput } from "@/lib/decision-core";
import { acquireDecisionQuota, DecisionRequestError, readDecisionJson } from "@/lib/decision-governance";
import { createDecisionSession, DecisionSessionError, normalizeDecisionInput, sessionPersistenceInfo } from "@/lib/decision-session";

export const runtime = "nodejs";
const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  let release: (() => void) | undefined;
  try {
    release = acquireDecisionQuota(request);
    const body: unknown = await readDecisionJson(request);
    if (!isRecord(body) || !isRecord(body.input)) throw new DecisionSessionError("input must be a decision requirements object.", 400);
    const input = normalizeDecisionInput(body.input);
    if (!input) throw new DecisionSessionError("Decision requirements are invalid or empty.", 400);
    const created = await createDecisionSession(input, advisorRunnerFor(request), { signal: request.signal });
    return NextResponse.json({ session: sessionForResponse(request, created.session), token: created.token, advisor: decisionToAdvisorOutput(decisionForResponse(request, created.session.bundle)), persistence: sessionPersistenceInfo() }, { status: 201, headers: PRIVATE_HEADERS });
  } catch (error) {
    return errorResponse(error);
  } finally { release?.(); }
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
