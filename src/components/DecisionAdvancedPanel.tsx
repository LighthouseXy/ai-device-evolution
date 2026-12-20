"use client";
import { useEffect, useRef, useState } from "react";
import type { DecisionBundle } from "@/lib/decision-types";
import type { DeviceAdvisorInput } from "@/lib/device-advisor-types";
import type { CurrentDeviceUpgradeResult, DeviceCombinationResult, WhatIfResult } from "@/lib/decision-advanced";
import type { SourceSnapshot } from "@/lib/decision-domain";
import { singleConditionPatch, advancedReceiptMatches, conditionChangesForDisplay, type AdvancedField } from "@/lib/decision-advanced-ui";
import { CandidateEvidence, DecisionGaps, sourceDate, UpgradeExplanation } from "@/components/DecisionEvidence";
export type DeviceChoice = { id: string; label: string };
type Receipt = { upgrade?: CurrentDeviceUpgradeResult; combination?: DeviceCombinationResult; whatIf?: WhatIfResult; evidence?: { sources: SourceSnapshot[] } };
export default function DecisionAdvancedPanel({ session, decision, devices, onApply }: {
  session: { id: string; token: string; revision: number }; decision: DecisionBundle; devices: DeviceChoice[];
  onApply: (patch: Partial<DeviceAdvisorInput>) => Promise<void>;
}) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>(decision.input.currentDeviceIds ?? []);
  const [field, setField] = useState<AdvancedField>("minStorageGb"), [value, setValue] = useState("");
  const [receipt, setReceipt] = useState<Receipt | null>(null), [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); }, []);
  const reset = () => { active.current?.abort(); active.current = null; setBusy(false); setReceipt(null); setError(""); };
  const conditionLabel: Record<string, string> = { storage: "存储", memory: "内存", weight: "重量", budget: "预算", configuration: "配置" };
  const verdictLabel: Record<string, string> = { pass: "满足", fail: "不满足", unknown: "待核验" };
  const label = (id: string) => devices.find(device => device.id === id)?.label ?? "目录设备";
  const patch = singleConditionPatch(decision.input, field, value);
  const run = async (kind: "upgrade" | "combination" | "what-if") => {
    if (active.current) return;
    const controller = new AbortController(); active.current = controller; setBusy(true); setReceipt(null); setError("");
    try {
      const response = await fetch(`/api/decisions/${encodeURIComponent(session.id)}/${kind === "what-if" ? "what-if" : "advanced"}`, {
        method: "POST", headers: { "Content-Type": "application/json", "X-Decision-View": "advisor", Authorization: `Bearer ${session.token}` }, signal: controller.signal,
        body: JSON.stringify(kind === "what-if" ? { expectedRevision: session.revision, patch } : { expectedRevision: session.revision, kind, deviceIds: selected }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(response.status === 409 ? "需求已变化，请按最新版本重新分析。" : response.status === 429 ? "请求额度已到上限，请稍后重试。" : "分析未完成，请核对设备或条件。需要时重新生成会话。");
      // Counterfactual uses the saved clock; advanced responses additionally bind the snapshot.
      if (result.whatIf ? result.decisionId !== decision.decisionId || result.revision !== decision.intentRevision || result.whatIf.snapshotId !== decision.snapshotId : !advancedReceiptMatches(result, decision)) throw new Error("响应不属于当前需求版本，已忽略。");
      if (!controller.signal.aborted) setReceipt(result);
    } catch (cause) { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "分析未完成。"); }
    finally { if (active.current === controller) { active.current = null; setBusy(false); } }
  };
  const visibleChanges = receipt?.whatIf ? conditionChangesForDisplay(decision, receipt.whatIf, field) : [];
  const changeClaimIds = new Set(visibleChanges.slice(0, 6).flatMap(row => row.claimIds));
  const changeSourceIds = new Set(receipt?.whatIf?.evidence.claims.filter(claim => changeClaimIds.has(claim.id)).flatMap(claim => claim.evidenceIds) ?? []);
  const sources = receipt?.upgrade?.evidence.sources ?? receipt?.whatIf?.evidence.sources.filter(source => changeSourceIds.has(source.id)) ?? receipt?.evidence?.sources ?? [];
  return <section className="border-t border-[var(--border-strong)] p-4 text-sm leading-6 sm:p-5">
    <h3 className="font-semibold">现有设备与条件试算</h3>
    <p className="mt-1 text-xs text-[var(--text-muted)]">需求版本 {decision.intentRevision}。保存现有设备后将评估换机，试算结果可单独应用。</p>
    <label className="mt-3 block">查找已有设备<input aria-label="查找已有设备" className="mt-1 block w-full rounded-lg border p-2" value={query} onChange={e => setQuery(e.target.value)} placeholder="输入品牌或型号" /></label>
    {query.trim() && <ul className="mt-1 max-h-40 overflow-auto">{devices.filter(device => device.label.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 15).map(device => <li key={device.id}><button type="button" disabled={selected.length >= 6 || selected.includes(device.id)} className="p-1 text-[var(--primary)] disabled:opacity-50" onClick={() => { reset(); setSelected([...selected, device.id]); setQuery(""); }}>{device.label} · 添加</button></li>)}</ul>}
    <div className="mt-2 flex flex-wrap gap-2">{selected.map(id => <button type="button" key={id} className="rounded-lg border px-2" onClick={() => { reset(); setSelected(selected.filter(item => item !== id)); }}>{label(id)} ×</button>)}</div>
    <div className="mt-3 flex flex-wrap gap-2">
      <button type="button" disabled={busy || !selected.length} onClick={() => void onApply({ currentDeviceIds: selected, replacementIntent: "upgrade" })} className="rounded-lg border p-2 disabled:opacity-50">保存为现有设备</button>
      <button type="button" disabled={busy || !selected.length} onClick={() => void run("upgrade")} className="rounded-lg border p-2 disabled:opacity-50">评估升级必要性</button>
      <button type="button" disabled={busy || selected.length < 2} onClick={() => void run("combination")} className="rounded-lg border p-2 disabled:opacity-50">核查已有组合</button>
    </div>
    <div className="mt-4 flex flex-wrap items-end gap-2">
      <label>只调整一个条件<select aria-label="试算条件" className="block rounded-lg border p-2" value={field} onChange={e => { reset(); setField(e.target.value as AdvancedField); setValue(""); }}><option value="minStorageGb">最低存储 GB</option><option value="maxWeightGrams">重量上限 g</option><option value="budget">预算上限 元</option></select></label>
      <input aria-label="试算数值" className="w-32 rounded-lg border p-2" inputMode="numeric" value={value} onChange={e => { reset(); setValue(e.target.value); }} placeholder="输入数值" />
      <button type="button" disabled={busy || !patch} onClick={() => void run("what-if")} className="rounded-lg border p-2 disabled:opacity-50">查看条件变化</button>
    </div>
    <div aria-live="polite" className="mt-3">
      {value.trim() && !patch && <p role="alert">请输入有效整数；预算上限不能低于已保存下限，容量和重量需大于零。不会自动交换或放宽条件。</p>}
      {busy && <p>正在按登记证据分析…</p>}{error && <p role="alert">{error}</p>}
      {receipt?.upgrade && <><UpgradeExplanation result={receipt.upgrade} label={label} /><DecisionGaps decision={receipt.upgrade.decision} />{receipt.upgrade.decision.recommendations.filter(row => !receipt.upgrade!.upgrade.currentAssessments.some(current => current.deviceId === row.deviceId)).slice(0, 3).map(row => <details key={row.variantId}><summary>{row.model} · 升级候选的满足项与限制</summary><CandidateEvidence decision={receipt.upgrade!.decision} candidate={row} /></details>)}</>}
      {receipt?.combination && <><p>组合兼容：{receipt.combination.compatibility === "pass" ? "有明确关联声明" : receipt.combination.compatibility === "fail" ? "存在明确不兼容声明" : "缺少两设备间明确兼容证据"}。已有设备不按新增购买支出计价。</p>{receipt.combination.relationships.map((row, i) => <p key={i}>{row.deviceIds.map(label).join(" + ")}：{row.reason}</p>)}<ul className="list-disc pl-5">{receipt.combination.limitations.map((text, i) => <li key={i}>{text}</li>)}</ul></>}
      {receipt?.whatIf && <><p>试算分支，原需求版本 {decision.intentRevision} 未改。{receipt.whatIf.winnerChanged ? "首位候选发生变化。" : "首位候选未变化。"}展示机型的条件状态变化 {visibleChanges.length} 项，全部候选的名次变化 {receipt.whatIf.rankChanges.length} 项。</p>{visibleChanges.slice(0, 6).map((row, i) => <p key={i}>{label(row.deviceId)} · {conditionLabel[row.key] ?? "条件"}：{verdictLabel[row.from ?? ""] ?? "无记录"} → {verdictLabel[row.to ?? ""] ?? "无记录"}</p>)}<DecisionGaps decision={receipt.whatIf.decision} />{receipt.whatIf.decision.recommendations.slice(0, 3).map(row => <details key={row.variantId}><summary>{row.model} · 试算满足项与取舍</summary><CandidateEvidence decision={receipt.whatIf!.decision} candidate={row} /></details>)}<button type="button" disabled={busy || !patch} className="mt-2 rounded-lg border p-2" onClick={() => { if (patch) void onApply(patch); }}>应用此条件到当前需求</button></>}
      {sources.length > 0 && <details className="mt-2"><summary>本次分析的登记来源</summary>{sources.filter(source => /^https:\/\//i.test(source.sourceUrl)).slice(0, 8).map((source, i) => <p key={source.id}><a className="underline" href={source.sourceUrl} target="_blank" rel="noreferrer">来源 {i + 1}</a> · {sourceDate(source)}</p>)}</details>}
    </div>
  </section>;
}
