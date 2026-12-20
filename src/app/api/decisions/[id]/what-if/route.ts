import { decisionForResponse } from "@/lib/decision-view";
import { NextResponse } from "next/server";
import { DecisionAdvancedInputError, runDecisionWhatIf } from "@/lib/decision-advanced";
import { acquireDecisionQuota, DecisionRequestError, readDecisionJson } from "@/lib/decision-governance";
import { bearerFromRequest, DecisionSessionError, getOwnedDecisionSession } from "@/lib/decision-session";

export const runtime = "nodejs";
const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };
type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext) {
  let release: (() => void) | undefined;
  try {
    release = acquireDecisionQuota(request);
    const { id } = await context.params;
    const body: unknown = await readDecisionJson(request);
    if (!isRecord(body) || !Number.isInteger(body.expectedRevision) || !isRecord(body.patch)) throw new DecisionSessionError("expectedRevision and patch are required.", 400);
    const session = await getOwnedDecisionSession(id, bearerFromRequest(request));
    if (!session) throw new DecisionSessionError("Decision session not found.", 404);
    if (session.revision !== body.expectedRevision) throw new DecisionSessionError("Decision session revision conflict.", 409);
    const result = await runDecisionWhatIf(session.bundle, body.patch, { now: session.bundle.evaluatedAt, advisorView: request.headers.get("X-Decision-View") === "advisor" });
    return NextResponse.json({ decisionId: session.bundle.decisionId, revision: session.revision, whatIf: { ...result, decision: decisionForResponse(request, result.decision) } }, { headers: PRIVATE_HEADERS });
  } catch (error) {
    if (error instanceof DecisionSessionError || error instanceof DecisionRequestError) {
      const headers = error instanceof DecisionRequestError && error.retryAfterSeconds ? { "Retry-After": String(error.retryAfterSeconds) } : undefined;
      return NextResponse.json({ error: error.message }, { status: error.status, headers: { ...PRIVATE_HEADERS, ...headers } });
    }
    const status = error instanceof DecisionAdvancedInputError ? error.status : 400;
    return NextResponse.json({ error: error instanceof Error ? error.message : "What-if analysis failed." }, { status, headers: PRIVATE_HEADERS });
  } finally { release?.(); }
}

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
