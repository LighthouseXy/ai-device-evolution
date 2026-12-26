import { preferenceLabels } from "@/lib/decision-preferences";
import type { DeviceAdvisorInput } from "@/lib/device-advisor-types";
import { choiceLabel, keyFacts, shoppingSummary, upgradeSummary } from "@/lib/advisor-highlights";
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
  onConfirmMarket?: () => void;
  onAdjust?: (patch: Partial<DeviceAdvisorInput>) => void;
  error: string;
  result: DeviceAdvisorOutput | null;
};

function ErrorState({ error }: { error: string }) {
  return (
    <div className="rounded-2xl border border-[#FECACA] bg-[#FFF7ED] p-4" role="alert">
      <p className="text-sm font-semibold text-[#9A3412]">请求失败</p>
      <p className="mt-2 text-sm leading-6 text-[#C2410C]">{error}</p>
    </div>
  );
}

function DecisionContext({ decision, onConfirmMarket }: { decision: DecisionBundle; onConfirmMarket?: () => void }) {
  const questions = decision.questions;
  const assumptions = decision.assumptions.filter(item => !(item.includes("地区尚待确认") && questions.some(text => text.includes("中国大陆"))));
  if (!questions.length && !assumptions.length) return null;
  return <div className="advisor-questions text-sm leading-6">
    {questions.map(text => <p key={text}>{text}
      {onConfirmMarket && !decision.input.market && text === "购买地区是中国大陆吗？" &&
        <button type="button" className="reset" onClick={onConfirmMarket}>确认并更新</button>}
    </p>)}
    {assumptions.map(text => <p key={text}>{text}</p>)}
  </div>;
}

function FocusControls({ decision, onAdjust }: { decision: DecisionBundle; onAdjust: NonNullable<DeviceAdvisorResultProps["onAdjust"]> }) {
  const focus = decision.preference;
  if (!focus || !decision.recommendations.length) return null;
  const cases = decision.input.useCases;
  const other = (Array.isArray(cases) ? cases : cases ? [cases] : []).filter(item => !["单手握持", "减轻重量"].includes(item));
  if (decision.input.replacementIntent === "upgrade" && focus.topics.includes("portable") && other.length < 8 && !decision.input.maxWeightGrams) {
    return <div className="advisor-priorities" role="group" aria-label="握持偏好">
      {["减轻重量", "单手握持"].map(choice => <button type="button" key={choice}
        aria-pressed={choice === "单手握持" ? focus.grip : !focus.grip && decision.input.performancePreference === "portable"}
        onClick={() => onAdjust({ performancePreference:"portable", useCases:[...other, choice] })}>{choice}</button>)}
    </div>;
  }
  if (focus.topics.length < 2) return null;
  return <div className="advisor-priorities" role="group" aria-label="调整推荐优先级">
    {focus.topics.map(topic => <button type="button" key={topic} aria-pressed={focus.primary === topic}
      onClick={() => { if (focus.primary !== topic) onAdjust({ performancePreference:topic }); }}>
      {topic === "performance" && focus.gaming ? "游戏" : preferenceLabels[topic]}优先
    </button>)}
  </div>;
}

const upgradeFields: Record<string, string> = {
  weight: "重量", dimensions: "机身尺寸", telephoto: "长焦", mainCamera: "主摄", batteryLife: "续航", refreshRate: "刷新率", chip: "芯片",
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

function RecommendationResult({ result, devices, onConfirmMarket, onAdjust }: Omit<DeviceAdvisorResultProps, "error" | "result"> & { result: DeviceAdvisorOutput }) {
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
          <h2 className="advisor-verdict">{assessment?.headline ?? (decision.input.budget && ["missing_offer","needs_refresh"].includes(first.purchaseReadiness) ? "先对比 " : "优先看 ") + first.model}</h2>
          <p className="text-sm leading-6">{assessment?.detail ?? shoppingSummary(decision)}</p>
          {!assessment && decision.preference?.primary !== "battery" && decision.input.batteryPriority === "high" && <p className="text-sm leading-6">实际续航还需对照同一使用场景的测试。</p>}
          {decision.input.budget && <p className="mt-2 text-sm leading-6 text-[var(--text-muted)]">{decision.budget.reason}</p>}
        </> : <p className="mt-3 text-sm leading-6">{decision?.explanation ?? result.answer}</p>}
        {decision && <DecisionContext decision={decision} onConfirmMarket={onConfirmMarket} />}
        {decision && onAdjust && <FocusControls decision={decision} onAdjust={onAdjust} />}
      </div>

      {decision?.recommendations.length ? (
        <div>
          <div className={"mt-2 grid gap-3 " + (decision.recommendations.length >= 3 ? "sm:grid-cols-2 lg:grid-cols-3"
            : decision.recommendations.length === 2 ? "sm:grid-cols-2" : "")}>
            {decision.recommendations.map((candidate, index) => <article className="min-w-0 [overflow-wrap:anywhere] rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-strong)] p-4 shadow-sm" key={candidate.variantId}>
              <Link prefetch={false} className="group block focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]" href={`/devices/${candidate.deviceId}`}>
                <span className="rounded-full bg-[var(--primary-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--primary-strong)]">{choiceLabel(decision, candidate, index)}</span>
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

      {decision?.priceLeads?.length ? <div className="advisor-price-leads">
        <span>其他品牌待核价</span>
        {decision.priceLeads.map(row => <Link key={row.deviceId} prefetch={false} href={`/devices/${row.deviceId}#prices`}>{row.model} ↗</Link>)}
      </div> : null}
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
  onConfirmMarket,
  onAdjust,
  error,
  result,
}: DeviceAdvisorResultProps) {
  if (!error && !result) return null;

  return (
    <div className="advisor-output min-w-0 break-words" aria-live="polite" aria-atomic="true">
      <div className="space-y-4">
        {error && <ErrorState error={error} />}
        {error && result && <p className="text-sm leading-6 text-[var(--text-muted)]">以下保留上一次已收到的结果；本次请求未取得确认，请核对后重试。</p>}
        {result && <RecommendationResult result={result} devices={devices} onConfirmMarket={onConfirmMarket} onAdjust={onAdjust} />}
      </div>
    </div>
  );
}

export default memo(DeviceAdvisorResult);
