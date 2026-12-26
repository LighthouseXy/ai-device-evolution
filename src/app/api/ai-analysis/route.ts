import { runAdvisorDecision } from "@/lib/decision-agent";
import { AgentStop } from "@/lib/decision-agent-model";
// POST /api/ai-analysis
// Compatibility endpoint: resolve catalog IDs, return agent analysis and the shared decision bundle.

import { NextResponse } from "next/server";
import { resolveAnalysisInput } from "@/lib/ai-analysis-server";
import { decisionToAnalysisOutput } from "@/lib/decision-core";
import { buildDecisionComparison, formatDecisionComparisonFacts } from "@/lib/decision-comparison";
import { acquireDecisionQuota, DecisionRequestError, readDecisionJson } from "@/lib/decision-governance";

export async function POST(request: Request) {
  let releaseQuota: (() => void) | undefined;
  try {
    releaseQuota = acquireDecisionQuota(request);
    const body = await readDecisionJson(request);
    const input = resolveAnalysisInput(body);
    if (!input) return NextResponse.json({ error: "设备 ID 无效，或所选设备不属于同一对比组。" }, { status: 400 });

    const decision = await runAdvisorDecision({ category: input.category, maxResults: 3 }, {
      deviceIds: input.devices.map(device => device.id), signal: request.signal,
    });
    const comparison = buildDecisionComparison(decision, input.devices.map(device => device.id));
    const output = decisionToAnalysisOutput(decision);
    const comparisonFacts = formatDecisionComparisonFacts(comparison);
    if (comparisonFacts.length) {
      output.facts = comparisonFacts;
      output.upgradeHighlights = comparisonFacts;
    }
    return NextResponse.json({ ...output, decision, comparison }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof AgentStop) return NextResponse.json({ error: "Decision cancelled." }, { status: 408 });
    if (error instanceof DecisionRequestError) {
      return NextResponse.json({ error: error.message }, {
        status: error.status,
        ...(error.retryAfterSeconds ? { headers: { "Retry-After": String(error.retryAfterSeconds) } } : {}),
      });
    }
    console.error("AI analysis request failed:", error);
    return NextResponse.json({ error: "无法完成设备分析。" }, { status: 500 });
  } finally {
    releaseQuota?.();
  }
}
