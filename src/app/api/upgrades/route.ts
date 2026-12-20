import { NextResponse } from "next/server";
import { DecisionAdvancedInputError, runCurrentDeviceUpgrade } from "@/lib/decision-advanced";
import { acquireDecisionQuota, DecisionRequestError, readDecisionJson } from "@/lib/decision-governance";
import { resolveDecisionDevice } from "@/lib/decision-domain";
import { normalizeDecisionInput } from "@/lib/decision-session";

export const runtime = "nodejs";
const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };
const INPUT_KEYS = new Set([
  "market", "requiredBrands", "excludedDeviceIds", "requiredSoftware", "currentDeviceIds", "maxWeightGrams",
  "budget", "category", "performancePreference", "useCases", "intent", "conditionPreference", "batteryPriority",
  "interfaceNeed", "replacementIntent", "maxResults", "minMemoryGb", "minStorageGb",
]);

export async function POST(request: Request) {
  let release: (() => void) | undefined;
  try {
    release = acquireDecisionQuota(request);
    const body: unknown = await readDecisionJson(request);
    if (!isRecord(body) || Object.keys(body).some(key => key !== "input") || !isRecord(body.input)
      || Object.keys(body.input).some(key => !INPUT_KEYS.has(key))) throw new RouteInputError("input must contain supported decision requirements only.");
    const rawIds = body.input.currentDeviceIds;
    if (!Array.isArray(rawIds) || rawIds.length === 0 || rawIds.some(id => typeof id !== "string" || !resolveDecisionDevice(id))) {
      throw new RouteInputError("currentDeviceIds must contain registered server catalog IDs.");
    }
    const input = normalizeDecisionInput(body.input);
    if (!input || !input.currentDeviceIds?.length) throw new RouteInputError("Decision requirements are invalid or empty.");
    const result = await runCurrentDeviceUpgrade(input, { now: new Date().toISOString() });
    return NextResponse.json({ upgrade: result }, { headers: PRIVATE_HEADERS });
  } catch (error) {
    if (error instanceof RouteInputError || error instanceof DecisionRequestError || error instanceof DecisionAdvancedInputError) {
      const headers = new Headers(PRIVATE_HEADERS);
      if (error instanceof DecisionRequestError && error.retryAfterSeconds) headers.set("Retry-After", String(error.retryAfterSeconds));
      return NextResponse.json({ error: error.message }, { status: error.status, headers });
    }
    return NextResponse.json({ error: "Upgrade analysis failed." }, { status: 500, headers: PRIVATE_HEADERS });
  } finally { release?.(); }
}

class RouteInputError extends Error { readonly status = 400; }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
