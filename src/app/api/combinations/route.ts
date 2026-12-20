import { NextResponse } from "next/server";
import { DecisionAdvancedInputError, runDeviceCombination, type CombinationReference } from "@/lib/decision-advanced";
import { acquireDecisionQuota, DecisionRequestError, readDecisionJson } from "@/lib/decision-governance";
import { resolveDecisionDevice } from "@/lib/decision-domain";

export const runtime = "nodejs";
const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  let release: (() => void) | undefined;
  try {
    release = acquireDecisionQuota(request);
    const body: unknown = await readDecisionJson(request);
    if (!isRecord(body) || Object.keys(body).some(key => !["references", "budgetCents"].includes(key)) || !Array.isArray(body.references)
      || body.references.length < 2 || body.references.length > 6
      || (body.budgetCents !== undefined && (!Number.isSafeInteger(body.budgetCents) || Number(body.budgetCents) < 0))) {
      throw new RouteInputError("references (2–6 devices) and optional integer budgetCents are required.");
    }
    const references: CombinationReference[] = body.references.map(value => {
      if (!isRecord(value) || Object.keys(value).some(key => !["deviceId", "variantId", "condition"].includes(key))) throw new RouteInputError("Each reference may contain only deviceId, variantId, and condition.");
      if (typeof value.deviceId !== "string" || !resolveDecisionDevice(value.deviceId)) throw new RouteInputError("Every deviceId must identify a registered catalog device.");
      if (value.variantId !== undefined && (typeof value.variantId !== "string" || value.variantId.length > 200)) throw new RouteInputError("variantId must be a catalog variant ID.");
      if (value.condition !== undefined && !["new", "used", "refurbished"].includes(String(value.condition))) throw new RouteInputError("Unsupported condition.");
      return { deviceId: value.deviceId, ...(typeof value.variantId === "string" ? { variantId: value.variantId } : {}), ...(typeof value.condition === "string" ? { condition: value.condition as CombinationReference["condition"] } : {}) };
    });
    const result = runDeviceCombination(references, { now: new Date().toISOString(), ...(body.budgetCents !== undefined ? { budgetCents: Number(body.budgetCents) } : {}) });
    if (result.status === "invalid") throw new RouteInputError("The device or configuration references do not form a valid combination.");
    return NextResponse.json({ combination: result }, { headers: PRIVATE_HEADERS });
  } catch (error) {
    if (error instanceof RouteInputError || error instanceof DecisionRequestError || error instanceof DecisionAdvancedInputError) {
      const headers = new Headers(PRIVATE_HEADERS);
      if (error instanceof DecisionRequestError && error.retryAfterSeconds) headers.set("Retry-After", String(error.retryAfterSeconds));
      return NextResponse.json({ error: error.message }, { status: error.status, headers });
    }
    return NextResponse.json({ error: "Combination analysis failed." }, { status: 500, headers: PRIVATE_HEADERS });
  } finally { release?.(); }
}

class RouteInputError extends Error { readonly status = 400; }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
