import { decisionForResponse } from "@/lib/decision-view";
import { NextResponse } from "next/server";
import { buildDecisionCatalog, resolveDecisionDevice } from "@/lib/decision-domain";
import { runCurrentDeviceUpgrade, runDeviceCombination, DecisionAdvancedInputError } from "@/lib/decision-advanced";
import { acquireDecisionQuota, readDecisionJson, DecisionRequestError } from "@/lib/decision-governance";
import { getOwnedDecisionSession, bearerFromRequest, DecisionSessionError } from "@/lib/decision-session";
export const runtime = "nodejs";
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  let release: (() => void) | undefined;
  try {
    release = acquireDecisionQuota(request);
    const body = await readDecisionJson(request) as Record<string, unknown>;
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(key => !["kind", "expectedRevision", "deviceIds"].includes(key))
      || (body.kind !== "upgrade" && body.kind !== "combination") || !Number.isInteger(body.expectedRevision)
      || !Array.isArray(body.deviceIds) || body.deviceIds.length < (body.kind === "combination" ? 2 : 1) || body.deviceIds.length > 6
      || new Set(body.deviceIds).size !== body.deviceIds.length || body.deviceIds.some(id => typeof id !== "string" || !resolveDecisionDevice(id))) throw new DecisionSessionError("请选择有效目录设备和需求版本。", 400);
    const { id } = await context.params;
    const session = await getOwnedDecisionSession(id, bearerFromRequest(request));
    if (!session) throw new DecisionSessionError("会话不存在。", 404);
    if (session.status !== "active") throw new DecisionSessionError("会话已结束。", 410);
    if (session.revision !== body.expectedRevision) throw new DecisionSessionError("需求版本已变化。", 409);
    const base = session.bundle, deviceIds = body.deviceIds as string[];
    const stamp = { decisionId: base.decisionId, revision: session.revision, snapshotId: base.snapshotId, evaluatedAt: base.evaluatedAt };
    if (body.kind === "upgrade") {
      const upgrade = await runCurrentDeviceUpgrade({ ...base.input, currentDeviceIds: deviceIds, replacementIntent: "upgrade" }, { now: base.evaluatedAt, revision: session.revision, ...(base.trace.catalogDeviceIds ? { deviceIds: base.trace.catalogDeviceIds } : {}) });
      if (upgrade.decision.snapshotId !== base.snapshotId) throw new DecisionSessionError("目录快照已变化，请重新生成需求。", 409);
      return NextResponse.json({ ...stamp, upgrade: { ...upgrade, decision: decisionForResponse(request, upgrade.decision) } }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const combination = runDeviceCombination(deviceIds.map(deviceId => ({ deviceId })), { now: base.evaluatedAt });
    if (combination.status === "invalid") throw new DecisionSessionError("当前组合不在已支持的目录范围内。", 400);
    const catalog = buildDecisionCatalog(deviceIds, base.evaluatedAt);
    const ids = new Set([...combination.relationships.flatMap(row => row.claimIds), ...combination.references.flatMap(row => row.claimIds)]);
    const claims = catalog.claims.filter(claim => ids.has(claim.id)), sources = new Set(claims.flatMap(claim => claim.evidenceIds));
    return NextResponse.json({ ...stamp, combination, evidence: { claims, sources: catalog.sources.filter(source => sources.has(source.id)) } }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const known = error instanceof DecisionSessionError || error instanceof DecisionAdvancedInputError || error instanceof DecisionRequestError;
    return NextResponse.json({ error: known ? error.message : "分析未完成，请稍后重试。" }, { status: known ? error.status : 500, headers: { "Cache-Control": "private, no-store" } });
  } finally { release?.(); }
}
