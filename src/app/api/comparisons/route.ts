import { runAdvisorDecision } from "@/lib/decision-agent";
import { AgentStop } from "@/lib/decision-agent-model";
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { allDevices } from "@/lib/devices-db";
import { DecisionInputError, runDecision } from "@/lib/decision-core";
import { isRecommendationBrandEligible } from "@/lib/recommendation-eligibility";
import { buildDecisionCatalog } from "@/lib/decision-domain";
import { buildDecisionComparison, MAX_COMPARISON_DEVICES } from "@/lib/decision-comparison";
import { acquireDecisionQuota, DecisionRequestError, readDecisionJson } from "@/lib/decision-governance";
import { DecisionSessionError, normalizeDecisionInput } from "@/lib/decision-session";

export const runtime = "nodejs";
const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  let release: (() => void) | undefined;
  try {
    release = acquireDecisionQuota(request);
    const body: unknown = await readDecisionJson(request);
    if (!isRecord(body) || !Array.isArray(body.deviceIds) || body.deviceIds.length < 2 || body.deviceIds.length > MAX_COMPARISON_DEVICES || body.deviceIds.some(id => typeof id !== "string")) {
      throw new DecisionSessionError("请选择 2 至 " + MAX_COMPARISON_DEVICES + " 台设备生成摘要。", 400);
    }
    const deviceIds = [...new Set(body.deviceIds as string[])];
    const registeredIds = new Set(allDevices.map(device => device.id));
    if (deviceIds.length < 2 || deviceIds.some(id => !registeredIds.has(id))) throw new DecisionSessionError("请选择至少两台不同的已收录设备。", 400);
    const input = normalizeDecisionInput(body.input ?? { category: "all" });
    if (!input) throw new DecisionSessionError("请检查对比条件。", 400);
    const now = new Date().toISOString();
    const catalog = buildDecisionCatalog(deviceIds, now);
    const selected = allDevices.filter(device => deviceIds.includes(device.id));
    const factsOnly = selected.some(device => !isRecommendationBrandEligible(device.brand));
    const options = { now, deviceIds, revision: 1, decisionId: randomUUID(), signal: request.signal };
    const decision = factsOnly ? runDecision(input, options) : await runAdvisorDecision(input, options);
    const models = new Map(selected.map(device => [device.id, device.modelName]));
    const comparison = buildDecisionComparison({ ...decision, variants: catalog.variants, sources: catalog.sources, claims: catalog.claims }, deviceIds, models);
    const sourceIds = new Set(comparison.flatMap(field => field.values.flatMap(value => value.sourceIds)));
    const sources = [...decision.sources, ...catalog.sources.filter(source => sourceIds.has(source.id) && !decision.sources.some(row => row.id === source.id))];
    const summary = factsOnly ? {
      ...decision, sources: sources.filter(source => sourceIds.has(source.id)), status: "completed",
      candidates: [], recommendations: [], alternatives: [], questions: [], assumptions: [], unresolved: [],
      claims: [], offers: [], variants: [], excluded: [], evidenceReviews: [], sensitivity: [],
      explanation: "已按所选机型对比目录参数。部分品牌仅提供规格查询和对比。",
    } : { ...decision, sources };
    return NextResponse.json({ decision: summary, comparison }, { headers: PRIVATE_HEADERS });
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
    return NextResponse.json({ error: "Comparison request failed." }, { status: 500, headers: PRIVATE_HEADERS });
}
