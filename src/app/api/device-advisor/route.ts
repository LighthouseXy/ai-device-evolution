import { runAdvisorDecision } from "@/lib/decision-agent";
import { AgentStop } from "@/lib/decision-agent-model";
import { NextResponse } from "next/server";
import { DecisionInputError, decisionToAdvisorOutput } from "@/lib/decision-core";
import { normalizeDeviceAdvisorInput } from "@/lib/device-advisor-normalize";
import { acquireDecisionQuota, DecisionRequestError, readDecisionJson } from "@/lib/decision-governance";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let release: (() => void) | undefined;
  try {
    release = acquireDecisionQuota(request);
    const input = normalizeDeviceAdvisorInput(await readDecisionJson(request));
    if (!input) return NextResponse.json({ error: "缺少必要字段或字段格式不正确" }, { status: 400 });
    // Model selects and explains through tools; the core remains the fact/constraint authority.
    return NextResponse.json(decisionToAdvisorOutput(await runAdvisorDecision(input, { signal: request.signal })), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof AgentStop) return NextResponse.json({ error: "Decision cancelled." }, { status: 408 });
    if (error instanceof DecisionInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof DecisionRequestError) return NextResponse.json({ error: error.message }, { status: error.status, headers: error.retryAfterSeconds ? { "Retry-After": String(error.retryAfterSeconds) } : undefined });
    return NextResponse.json({ error: "设备决策暂时不可用" }, { status: 500 });
  } finally { release?.(); }
}
