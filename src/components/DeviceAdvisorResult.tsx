import { keyFacts, shoppingSummary, upgradeSummary } from "@/lib/advisor-highlights";
import Link from "next/link";
import { memo } from "react";
import type { DeviceAdvisorOutput } from "@/lib/device-advisor";
import type { DecisionBundle } from "@/lib/decision-types";
import { CandidateEvidence, DecisionGaps, References } from "@/components/DecisionEvidence";
import type { DeviceCategory } from "@/lib/device-categories";
import { compareHref } from "@/lib/studio-compare";
import DecisionComparisonSummary from "@/components/DecisionComparisonSummary";

type DeviceIndex = ReadonlyMap<string, { label: string; category: DeviceCategory }>;
type DeviceAdvisorResultProps = {
  devices: DeviceIndex;
  loading: boolean;
  error: string;
  result: DeviceAdvisorOutput | null;
};

function LoadingState() {
  return (
    <div className="rounded-2xl border border-[rgba(45,90,61,0.16)] bg-[var(--primary-soft)] p-4" role="status">
      <div className="flex items-center gap-2">
        <p className="text-sm font-semibold text-[var(--primary-strong)]">正在生成推荐</p>
      </div>
      <p className="mt-2 text-sm leading-6 text-[var(--text-strong)]">正在整理预算、设备类型和使用场景，请稍等。</p>
      <div className="mt-4 space-y-2 animate-pulse">
        <div className="h-4 w-2/3 rounded bg-[rgba(45,90,61,0.16)]" />
        <div className="h-4 w-full rounded bg-[rgba(45,90,61,0.16)]" />
        <div className="h-4 w-5/6 rounded bg-[rgba(232,168,56,0.18)]" />
      </div>
    </div>
  );
}

function ErrorState({ error }: { error: string }) {
  return (
    <div className="rounded-2xl border border-[#FECACA] bg-[#FFF7ED] p-4" role="alert">
      <p className="text-sm font-semibold text-[#9A3412]">请求失败</p>
      <p className="mt-2 text-sm leading-6 text-[#C2410C]">{error}</p>
    </div>
  );
}

function DecisionContext({ decision }: { decision: DecisionBundle }) {
  const questions = decision.questions;
  const assumptions = decision.assumptions.filter(item => !(item.includes("地区尚待确认") && questions.some(text => text.includes("中国大陆"))));
  if (!questions.length && !assumptions.length) return null;
  return <div className="advisor-questions text-sm leading-6">
    {questions.map(text => <p key={text}>{text}</p>)}
    {assumptions.map(text => <p key={text}>{text}</p>)}
  </div>;
}

const upgradeFields: Record<string, string> = {
  weight: "重量", telephoto: "长焦", mainCamera: "主摄", batteryLife: "续航", refreshRate: "刷新率", chip: "芯片",
};

function UpgradeFacts({ decision, target, devices }: { decision: DecisionBundle; target: string; devices: DeviceIndex }) {
  const assessment = decision.assessment;
  if (!assessment) return null;
  const facts = assessment.upgrade.comparableFacts.filter(row => row.candidateDeviceId === target);
  const old = decision.input.currentDeviceIds?.[0] ?? facts[0]?.currentDeviceId;
  if (!old || target === old) return null;
  const current = devices.get(old);
  const canCompare = current && current.category === devices.get(target)?.category;
  const rows = Object.keys(upgradeFields).flatMap(field => facts.filter(row => row.currentDeviceId === old && row.predicate === field)
    .filter(row => ["string", "number"].includes(typeof row.currentValue) && ["string", "number"].includes(typeof row.candidateValue))
    .slice(0, 1)).slice(0, 4);
  if (!rows.length && !canCompare) return null;
  return <div className="upgrade-facts">
    <p>与 {current?.label ?? "现有设备"} 相比</p>
    {rows.filter(row => row.predicate === "weight").map(row => <p key={row.predicate}>重量 · {String(row.currentValue)}{row.unit} → {String(row.candidateValue)}{row.unit}</p>)}
    {rows.length > 0 && <details>
      <summary>查看换机差异与来源</summary>
      {rows.map(row => <p key={row.predicate}>{upgradeFields[row.predicate]} · {String(row.currentValue)}{row.unit} → {String(row.candidateValue)}{row.unit}</p>)}
      <References decision={assessment.evidence} claimIds={rows.flatMap(row => row.claimIds)} />
    </details>}
    {canCompare && <Link href={compareHref([{ id:old },{ id:target }], current.category)} prefetch={false}>对比完整规格 →</Link>}
  </div>;
}

function RecommendationResult({ result, devices }: { result: DeviceAdvisorOutput; devices: DeviceIndex }) {
  const decision = result.decision;
  const first = decision?.recommendations[0];
  const current = decision?.input.currentDeviceIds?.[0];
  const assessment = decision && first && current ? upgradeSummary(decision, first, devices.get(current)?.label ?? "现有设备") : null;
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-[rgba(45,90,61,0.18)] bg-[var(--primary-soft)] p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-semibold text-[var(--text-strong)]">顾问建议</p>
          <span className="rounded-full bg-[var(--surface-strong)] px-2 py-0.5 text-[10px] font-medium text-[var(--primary)]">
            {result.source === "ai" ? "模型辅助" : "目录规则"}
          </span>
        </div>
        {first && decision ? <>
          <h2 className="advisor-verdict">{assessment?.headline ?? "优先看 " + first.model}</h2>
          <p className="text-sm leading-6">{assessment?.detail ?? shoppingSummary(decision)}</p>
          {!assessment && decision.input.batteryPriority === "high" && <p className="text-sm leading-6">实际续航还需对照同一使用场景的测试。</p>}
          {decision.input.budget && <p className="mt-2 text-sm leading-6 text-[var(--text-muted)]">{decision.budget.reason}</p>}
        </> : <p className="mt-3 text-sm leading-6">{decision?.explanation ?? result.answer}</p>}
        {decision && <DecisionContext decision={decision} />}
      </div>

      {decision?.recommendations.length ? (
        <div>
          <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {decision.recommendations.map((candidate, index) => <article className="min-w-0 [overflow-wrap:anywhere] rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-strong)] p-4 shadow-sm" key={candidate.variantId}>
              <Link prefetch={false} className="group block focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]" href={`/devices/${candidate.deviceId}`}>
                <span className="rounded-full bg-[var(--primary-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--primary-strong)]">{index === 0 ? "优先核对" : `候选 ${index + 1}`}</span>
                <p className="mt-3 text-sm font-semibold text-[var(--text-strong)]">{candidate.model}</p>
                <p className="advisor-key-facts">{keyFacts(decision, candidate).join(" · ")}</p>
                <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">{candidate.priceText}</p>
              </Link>
              <UpgradeFacts decision={decision} target={candidate.deviceId} devices={devices}/>
              <details className="advisor-checks">
                <summary>查看条件、取舍与来源</summary>
                <CandidateEvidence decision={decision} candidate={candidate} />
              </details>
              <p className="mt-2 text-xs text-[var(--text-muted)]">购买状态：{candidate.purchaseReadiness === "verified_offer" ? "报价信息较完整" : candidate.purchaseReadiness === "needs_refresh" ? "报价需刷新" : candidate.purchaseReadiness === "missing_offer" ? "缺少对应报价" : "库存或费用未知"}</p>
            </article>)}
          </div>
        </div>
      ) : result.devices.length ? (
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">
            推荐中提到的设备
          </p>
          <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {result.devices.map((device, index) => (
              <Link prefetch={false}
                className="group rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-strong)] p-4 shadow-sm transition hover:-translate-y-0.5 hover:border-[rgba(45,90,61,0.28)] hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
                href={`/devices/${device.deviceId}`}
                key={device.deviceId}
              >
                <span className="rounded-full bg-[var(--primary-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--primary-strong)]">
                  {index === 0 ? "首选" : `推荐 ${index + 1}`}
                </span>
                <p className="mt-3 text-sm font-semibold text-[var(--text-strong)]">{device.model}</p>
                <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">
                  {device.series} · {device.releaseYear}
                </p>
                <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">{device.priceText}</p>
                <span className="mt-4 inline-flex text-xs font-semibold text-[var(--primary)]">
                  查看详细参数 <span aria-hidden="true" className="ml-1 transition group-hover:translate-x-0.5">→</span>
                </span>
              </Link>
            ))}
          </div>
        </div>
      ) : <p className="text-sm text-[var(--text-muted)]">可前往<Link prefetch={false} href="/devices" className="underline">设备库</Link>查看完整型号和规格。</p>}

      {decision && decision.recommendations.length > 1 && <details className="advisor-fold">
        <summary>比较候选机型的规格差异</summary>
        <DecisionComparisonSummary compact decision={decision} category={decision.input.category}
        deviceIds={decision.recommendations.flatMap(row => decision.variants.find(variant => variant.id === row.variantId)?.legacyIds.slice(0, 1) ?? [])} /></details>}
      {decision && (first ? <details className="advisor-fold"><summary>查看待核验项和排除原因</summary><DecisionGaps decision={decision} /></details> : <DecisionGaps decision={decision} />)}
      {!decision && <p className="text-xs leading-relaxed text-[var(--text-muted)]">{result.disclaimer}</p>}
    </div>
  );
}

function DeviceAdvisorResult({
  devices,
  loading,
  error,
  result,
}: DeviceAdvisorResultProps) {
  if (!loading && !error && !result) return null;

  return (
    <div className="advisor-output min-w-0 break-words" aria-live="polite" aria-atomic="true">
      {loading ? (
        <LoadingState />
      ) : <div className="space-y-4">
        {error && <ErrorState error={error} />}
        {error && result && <p className="text-sm leading-6 text-[var(--text-muted)]">以下保留上一次已收到的结果；本次请求未取得确认，请核对后重试。</p>}
        {result && <RecommendationResult result={result} devices={devices} />}
      </div>}
    </div>
  );
}

export default memo(DeviceAdvisorResult);
