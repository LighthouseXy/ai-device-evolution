import { NextResponse } from "next/server";
import { acquireDecisionQuota, DecisionRequestError } from "@/lib/decision-governance";
import { bearerFromRequest, bundleEvidence, getOwnedDecisionSessionByDecisionId } from "@/lib/decision-session";

export const runtime = "nodejs";
const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  let release: (() => void) | undefined;
  try {
    release = acquireDecisionQuota(request);
    const { id } = await context.params;
    const decisionId = new URL(request.url).searchParams.get("decisionId");
    if (!decisionId) return NextResponse.json({ error: "decisionId is required." }, { status: 400, headers: PRIVATE_HEADERS });
    const session = await getOwnedDecisionSessionByDecisionId(decisionId, bearerFromRequest(request));
    if (!session) return NextResponse.json({ error: "Decision session not found." }, { status: 404, headers: PRIVATE_HEADERS });
    const evidence = bundleEvidence(session.bundle, id);
    if (!evidence) return NextResponse.json({ error: "Evidence not found in this decision." }, { status: 404, headers: PRIVATE_HEADERS });
    return NextResponse.json({ decisionId, evidence }, { headers: PRIVATE_HEADERS });
  } catch (error) {
    if (error instanceof DecisionRequestError) {
      const headers = error.retryAfterSeconds ? { "Retry-After": String(error.retryAfterSeconds) } : undefined;
      return NextResponse.json({ error: error.message }, { status: error.status, headers: { ...PRIVATE_HEADERS, ...headers } });
    }
    return NextResponse.json({ error: "Evidence request failed." }, { status: 500, headers: PRIVATE_HEADERS });
  } finally { release?.(); }
}
