import { createdDecisionResponse, decisionRegion } from "@/lib/decision-response";
import type { CatalogTiming } from "@/lib/decision-domain";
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

// 标记本模块首次处理请求。平台调度与实例启动发生在进入处理函数之前。
let firstRequest = true;
export async function POST(request: Request) {
  const started = performance.now();
  const first = firstRequest;
  firstRequest = false;
  let release: (() => void) | undefined;
  try {
    release = acquireDecisionQuota(request);
    const body: unknown = await readDecisionJson(request);
    if (!isRecord(body) || !isRecord(body.input)) throw new DecisionSessionError("input must be a decision requirements object.", 400);
    const input = normalizeDecisionInput(body.input);
    if (!input) throw new DecisionSessionError("Decision requirements are invalid or empty.", 400);
    const timings: { catalog: CatalogTiming; saveMs?: number } = { catalog: {} };
    const created = await createDecisionSession(input, advisorRunnerFor(request), { signal: request.signal, timings });
    const response = createdDecisionResponse(request, {
      session: sessionForResponse(request, created.session), token: created.token,
      advisor: decisionToAdvisorOutput(decisionForResponse(request, created.session.bundle)),
      persistence: sessionPersistenceInfo(),
    });
    response.headers.set("Server-Timing", [
      `region;desc="${decisionRegion()}"`, `module;desc="${first ? "first" : "reused"}"`,
      `catalog;dur=${timings.catalog.ms?.toFixed(1) ?? 0};desc="${timings.catalog.source ?? "unknown"}"`,
      `engine;dur=${created.session.bundle.trace.agent?.elapsedMs ?? 0}`,
      `save;dur=${timings.saveMs?.toFixed(1) ?? 0}`,
      `handler;dur=${(performance.now() - started).toFixed(1)}`,
    ].join(", "));
    return response;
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
