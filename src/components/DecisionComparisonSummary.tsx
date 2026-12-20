"use client";

import { useEffect, useState } from "react";
import type { DeviceAdvisorInput } from "@/lib/device-advisor-types";
import type { DecisionBundle } from "@/lib/decision-types";
import { buildDecisionComparison } from "@/lib/decision-comparison";
import { CandidateEvidence, DecisionGaps, sourceDate } from "@/components/DecisionEvidence";

type DecisionSummary = {
  explanation: string;
  status: string;
  recommendations: Array<{ deviceId: string; model: string }>;
  questions: string[];
  assumptions: string[];
  differences: Array<{ key: string; label: string; note?: string; values: Array<{ deviceId: string; model: string; value: string | null; unit?: string; status: string; sourceIds: string[] }> }>;
  sources: Array<{ id: string; sourceUrl: string; fetchedAt?: string; verifiedAt?: string }>;
  evidence: DecisionBundle | null;
};

function asDecisionSummary(value: unknown): DecisionSummary | null {
  if (!value || typeof value !== "object") return null;
  const candidate = "decision" in value ? value.decision : value;
  if (!candidate || typeof candidate !== "object") return null;
  const bundle = candidate as Record<string, unknown>;
  if (typeof bundle.explanation !== "string" || !Array.isArray(bundle.recommendations)) return null;
  const response = value as Record<string, unknown>;
  const rawDifferences = Array.isArray(response.comparison) ? response.comparison : [];
  const rawSources = Array.isArray(bundle.sources) ? bundle.sources : [];
  return {
    evidence: bundle.schemaVersion === "2" && Array.isArray(bundle.candidates) && Array.isArray(bundle.claims) && Array.isArray(bundle.excluded) ? candidate as DecisionBundle : null,
    explanation: bundle.explanation,
    status: typeof bundle.status === "string" ? bundle.status : "partial",
    recommendations: bundle.recommendations.flatMap(item => {
      if (!item || typeof item !== "object") return [];
      const row = item as Record<string, unknown>;
      return typeof row.deviceId === "string" && typeof row.model === "string" ? [{ deviceId: row.deviceId, model: row.model }] : [];
    }),
    questions: Array.isArray(bundle.questions) ? bundle.questions.filter((item): item is string => typeof item === "string") : [],
    assumptions: Array.isArray(bundle.assumptions) ? bundle.assumptions.filter((item): item is string => typeof item === "string") : [],
    differences: rawDifferences.flatMap(item => {
      if (!item || typeof item !== "object") return [];
      const row = item as Record<string, unknown>;
      if (typeof row.key !== "string" || typeof row.label !== "string" || !Array.isArray(row.values)) return [];
      const values = row.values.flatMap(raw => {
        if (!raw || typeof raw !== "object") return [];
        const value = raw as Record<string, unknown>;
        return typeof value.deviceId === "string" && typeof value.model === "string"
          && (value.value === null || typeof value.value === "string") && typeof value.status === "string"
          ? [{ deviceId: value.deviceId, model: value.model, value: value.value as string | null, ...(typeof value.unit === "string" ? { unit: value.unit } : {}), status: value.status, sourceIds: Array.isArray(value.sourceIds) ? value.sourceIds.filter((id): id is string => typeof id === "string") : [] }]
          : [];
      });
      return [{ key: row.key, label: row.label, ...(typeof row.note === "string" ? { note: row.note } : {}), values }];
    }),
    sources: rawSources.flatMap(raw => {
      if (!raw || typeof raw !== "object") return [];
      const source = raw as Record<string, unknown>;
      return typeof source.id === "string" && typeof source.sourceUrl === "string" && /^https?:\/\//i.test(source.sourceUrl)
        ? [{ id: source.id, sourceUrl: source.sourceUrl, ...(typeof source.fetchedAt === "string" ? { fetchedAt: source.fetchedAt } : {}), ...(typeof source.verifiedAt === "string" ? { verifiedAt: source.verifiedAt } : {}) }] : [];
    }),
  };
}

export function comparisonRequestKey(deviceIds: string[], category: DeviceAdvisorInput["category"]) { return JSON.stringify([category ?? "all", [...new Set(deviceIds)].filter(Boolean)]); }

export default function DecisionComparisonSummary({ deviceIds, category, decision, compact = false }: { compact?: boolean; deviceIds: string[]; category?: DeviceAdvisorInput["category"]; decision?: DecisionBundle }) {
  const [result, setResult] = useState<{ key: string; summary: DecisionSummary } | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const idsKey = [...new Set(deviceIds)].filter(Boolean).join("\u0000");
  const requestKey = comparisonRequestKey(deviceIds, category);

  useEffect(() => {
    if (decision || !idsKey || idsKey.split("\u0000").length < 2) return;
    const controller = new AbortController();
    fetch("/api/comparisons", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceIds: idsKey.split("\u0000"), input: { category, maxResults: 3 } }),
      signal: controller.signal,
    }).then(async response => {
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(response.status === 429 ? "请求较多，请稍后重试。" :
        response.status === 400 && payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string" && /[一-龥]/.test(payload.error) ? payload.error : "暂时无法生成摘要，可继续查看参数表。");
      const normalized = asDecisionSummary(payload);
      if (!normalized) throw new Error("对比摘要数据格式无效。");
      if (!controller.signal.aborted) { setFailure(null); setResult({ key: requestKey, summary: normalized }); }
    }).catch(reason => {
      if (!controller.signal.aborted) setFailure({ key: requestKey, message: reason instanceof Error ? reason.message : "暂时无法生成对比摘要。" });
    });
    return () => controller.abort();
  }, [idsKey, category, requestKey, decision]);

  if (!idsKey || idsKey.split("\u0000").length < 2) return null;
  const summary = decision ? asDecisionSummary({ decision, comparison: buildDecisionComparison(decision, deviceIds) }) : result?.key === requestKey ? result.summary : null;
  const error = !decision && failure?.key === requestKey ? failure.message : "";
  return <div className="compare-v2-insight" aria-live="polite">
    <div className="compare-v2-insight-badge">基于目录证据的对比摘要</div>
    {error ? <p>{error}</p> : summary ? <>
      {!compact && <p>{summary.explanation}</p>}
      {summary.differences.length > 0 && <div className="mt-3 space-y-2">
        <p><strong>目录事实差异</strong></p>
        {summary.differences.map(difference => {
          const values = difference.values.map(item => (
            <div key={item.deviceId} className="min-w-0 border-t border-black/5 py-2 text-sm [overflow-wrap:anywhere]">
              <p className="font-semibold">{item.model}</p>
              <p>{item.value === null ? "待核验" : item.value + (item.unit ?? "")}</p>
              {item.sourceIds.map(sourceId => {
                const source = summary.sources.find(row => row.id === sourceId);
                if (!source) return null;
                const date = source.fetchedAt ?? source.verifiedAt;
                return <a key={sourceId} className="mr-2 inline-block text-xs text-[var(--primary)] underline underline-offset-2"
                  href={source.sourceUrl} target="_blank" rel="noreferrer" title={sourceDate(source)}>
                  {item.status === "verified" ? "核验来源" : "目录来源"}{date && " · " + (source.fetchedAt ? "采集 " : "核验 ") + date.slice(0, 10)}
                </a>;
              })}
            </div>
          ));
          return <div key={difference.key} className="rounded-lg bg-[var(--surface-strong)] p-3">
            <p className="font-semibold">{difference.label}</p>
            <div className="mt-1 grid gap-x-4 sm:grid-cols-2">{values.slice(0, 4)}</div>
            {values.length > 4 && <details>
              <summary className="cursor-pointer text-sm text-[var(--primary)]">其余 {values.length - 4} 款机型</summary>
              <div className="grid gap-x-4 sm:grid-cols-2">{values.slice(4)}</div>
            </details>}
            {difference.note && <p className="mt-1 text-xs text-[var(--text-muted)]">{difference.note}</p>}
          </div>;
        })}
      </div>}
      {!compact && summary.recommendations.length > 0 && <p><strong>可优先核对：</strong>{summary.recommendations.map(item => item.model).join("、")}</p>}
      {!compact && summary.questions.length > 0 && <p><strong>仍需确认：</strong>{summary.questions.join("；")}</p>}
      {!compact && summary.assumptions.length > 0 && <p><strong>当前假设：</strong>{summary.assumptions.join("；")}</p>}
      {!compact && summary.evidence && <div className="mt-3 space-y-3">
        <DecisionGaps decision={summary.evidence} />
        {summary.evidence.recommendations.map(candidate => <details key={candidate.variantId}>
          <summary className="cursor-pointer font-semibold">{candidate.model} · 条件与取舍</summary>
          <CandidateEvidence decision={summary.evidence!} candidate={candidate} />
        </details>)}
      </div>}
    </> : <p>正在根据所选设备整理证据与差异…</p>}
  </div>;
}
