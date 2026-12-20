"use client";

import { useEffect, useRef, useState } from "react";
import type { SourceSnapshot } from "@/lib/decision-domain";
import type { ResearchSummary, SourceObservation } from "@/lib/decision-research";

type ResearchReceipt = { summary: ResearchSummary; observations: SourceObservation[]; submitted: number };

/** Research material remains separate from the source-backed recommendation facts. */
export default function DecisionResearchPanel({ session, sources }: {
  session: { id: string; token: string; revision: number };
  sources: SourceSnapshot[];
}) {
  const controller = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<ResearchReceipt | null>(null);
  const [error, setError] = useState("");
  useEffect(() => () => { controller.current?.abort(); }, []);

  const investigate = async () => {
    if (controller.current) return;
    const request = new AbortController();
    controller.current = request;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/decisions/${encodeURIComponent(session.id)}/research`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` },
        body: JSON.stringify({ expectedRevision: session.revision }), signal: request.signal,
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(response.status === 429 ? "请求或调查额度已到上限，请稍后再试。"
        : response.status === 409 ? "需求版本已变化，请按最新结果重新核查。" : "本次资料核查未完成，请稍后重试。");
      if (!payload?.summary || typeof payload.summary.reason !== "string" || !Array.isArray(payload.observations)) throw new Error("资料核查响应格式无效。");
      if (!request.signal.aborted) setReceipt({ summary: payload.summary, observations: payload.observations.slice(0, 4), submitted: payload.researchUsage?.researchSourcesSubmitted ?? 0 });
    } catch (cause) {
      if (!request.signal.aborted) setError(cause instanceof Error ? cause.message : "资料核查暂不可用。");
    } finally {
      if (controller.current === request) { controller.current = null; setBusy(false); }
    }
  };
  const stop = () => { controller.current?.abort(); setError("已停止本次核查；取得资料不代表证据已经核验。"); };

  return <div className="border-t border-[var(--border-strong)] bg-[var(--surface-strong)] p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <p className="text-sm font-semibold text-[var(--text-strong)]">核查关键资料</p>
        <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">按当前证据缺口，只读访问已登记来源。新资料经核验前不会改写推荐事实。</p>
      </div>
      <button type="button" onClick={() => { if (busy) stop(); else void investigate(); }}
        className="inline-flex min-h-9 shrink-0 items-center rounded-lg border border-[var(--border-strong)] px-3 text-sm text-[var(--text)]">
        {busy ? "停止本次核查" : "核查资料"}
      </button>
    </div>
    <div aria-live="polite" className="mt-2 text-sm leading-6 text-[var(--text)]">
      {busy ? <p>正在核查资料，可以随时停止…</p> : error ? <p role="status">{error}</p> : receipt ? <>
        <p>{receipt.summary.reason}</p>
        <p className="mt-1 text-xs text-[var(--text-muted)]">本会话已提交 {receipt.submitted} / 8 个来源调查。以下是最近一批资料。</p>
        {receipt.observations.map(item => {
          const source = sources.find(row => row.id === item.sourceId && /^https:\/\//i.test(row.sourceUrl));
          return <details key={item.id} className="mt-2 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-strong)] p-3">
            <summary className="cursor-pointer text-xs font-medium">{item.status === "observed" ? "已取得资料，待核验" : "未取得可用资料"} · {item.predicate}</summary>
            {item.observedAt && <p className="mt-2 text-xs text-[var(--text-muted)]">观测时间：{item.observedAt}</p>}
            {source && <a className="text-xs text-[var(--primary)] underline" href={source.sourceUrl} target="_blank" rel="noreferrer">打开登记来源</a>}
            {item.status === "observed" && <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-5">{item.text.slice(0, 500)}</p>}
          </details>;
        })}
      </> : null}
    </div>
  </div>;
}
