import type { DecisionBundle, DecisionCandidate } from "@/lib/decision-types";
import type { CurrentDeviceUpgradeResult } from "@/lib/decision-advanced";
import { constraintLabel, requirementText, evidenceStatusLabel } from "@/lib/decision-explanations";

const labels: Record<string, string> = { storage: "存储", memory: "内存", configuration: "配置", price: "报价", weight: "重量", chip: "芯片", operatingSystem: "系统", batteryLife: "续航", telephoto: "长焦", port: "接口" };
const status = { pass: "有来源支持", fail: "不满足", unknown: "待核验" };
export function sourceDate(source: { fetchedAt?: string; verifiedAt?: string }) {
  return source.fetchedAt ? `采集：${source.fetchedAt}` : source.verifiedAt ? `登记核验：${source.verifiedAt}；未登记采集时间` : "未登记采集时间";
}
function sourceUrl(value: string) {
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password ? url.href : null; } catch { return null; }
}
export function References({ decision, claimIds }: { decision: Pick<DecisionBundle, "claims" | "sources">; claimIds: string[] }) {
  const claims = decision.claims.filter(claim => claimIds.includes(claim.id));
  const ids = new Set(claims.flatMap(claim => claim.evidenceIds));
  const sources = decision.sources.filter(source => ids.has(source.id) && sourceUrl(source.sourceUrl));
  if (!sources.length) return <p>{[...new Set(claims.map(claim => evidenceStatusLabel[claim.status]))].join("、")} · 缺少可追溯来源，不能据此确认满足。</p>;
  return <details className="mt-1">
    <summary className="cursor-pointer text-[var(--primary)]">查看来源与时间（{sources.length}）</summary>
    <ul className="mt-1 space-y-1">
      {[...new Set(claims.map(claim => `${labels[claim.predicate] ?? claim.predicate}：${evidenceStatusLabel[claim.status]}`))].map(text => <li key={text}>{text}</li>)}
      {sources.slice(0, 6).map((source, i) => <li className="break-words" key={source.id}>
        <a href={sourceUrl(source.sourceUrl)!} target="_blank" rel="noreferrer" className="underline">来源 {i + 1}</a> · {sourceDate(source)}
        {source.evidenceKind !== "excerpt" && " · 摘要或未登记原文"}
      </li>)}
      {claims.filter(claim => claim.provenance).slice(0, 3).map(claim => <li key={claim.id}>
        {labels[claim.predicate] ?? "字段"}原文：{claim.provenance!.span.text}（配置摘录校验；目录记载）
      </li>)}
    </ul>
  </details>;
}

export function CandidateEvidence({ decision, candidate }: { decision: DecisionBundle; candidate: DecisionCandidate }) {
  const offer = decision.offers.find(offer => offer.id === candidate.offerId);
  const limitations = [...new Set(decision.claims.filter(claim => candidate.claimIds.includes(claim.id) && ["conflicting", "stale", "failed", "estimated"].includes(claim.status)).map(claim => `${constraintLabel(claim.predicate)}：${evidenceStatusLabel[claim.status]}`))];
  const constraints = [...candidate.constraintResults].sort((a, b) => Number(a.status === "pass") - Number(b.status === "pass"));
  return <div className="mt-3 space-y-2 text-xs leading-5 text-[var(--text-muted)]">
    {limitations.length > 0 && <p>证据限制：{limitations.join("；")}</p>}
    {decision.evidenceReviews?.filter(review => review.variantId === candidate.variantId && review.status !== "promoted").map(review => <p key={review.variantId}>配置摘录的存储字段核查：{evidenceStatusLabel[review.status as Exclude<typeof review.status, "promoted">]}；未生成新的字段证据，既有目录记载仍需结合其来源判断。</p>)}
    <ul className="space-y-2">{constraints.map(item => <li key={item.key}>
      <strong>{requirementText(decision.input, item.key)}</strong>：<span className={item.status === "fail" ? "text-[var(--notice-text)]" : ""}>{item.status === "pass" && !item.claimIds.length ? "目录条件一致" : status[item.status]}</span> · {item.reason}
      {item.claimIds.length || item.status === "unknown" ? <References decision={decision} claimIds={item.claimIds} /> : null}
    </li>)}</ul>
    {candidate.retrieval.reasons.some(reason => /:(有资料|待核验)$/.test(reason)) && <details><summary className="cursor-pointer font-semibold">需求场景与证据对应</summary><p>用于查找相关资料；参数存在不等于实测表现更好。</p><ul>{candidate.retrieval.reasons.filter(reason => /:(有资料|待核验)$/.test(reason)).map(reason => {
      const predicate = reason.split(":")[0];
      const claims = decision.claims.filter(claim => candidate.claimIds.includes(claim.id) && claim.predicate === predicate);
      return <li key={predicate}>{constraintLabel(predicate)}：{claims.length ? [...new Set(claims.map(claim => evidenceStatusLabel[claim.status]))].join("、") : "信息缺失"}<References decision={decision} claimIds={claims.map(claim => claim.id)} /></li>;
    })}</ul></details>}
    {offer ? <p>报价采集：{offer.observedAt ?? "未登记"} · {offer.stale ? "历史或已过期，需刷新" : "未超当前时效窗口，仍需核对库存和费用"}。{offer.completeness === "incomplete" ? "到手费用未齐。" : ""}</p> : <p>对应成色报价缺失，无法判断当前购买成本。</p>}
    {candidate.tradeoffs.length > 0 && <details><summary className="cursor-pointer font-semibold">取舍与限制</summary>
      <ul className="mt-1 list-disc pl-4">{[...new Set(candidate.tradeoffs)].slice(0, 6).map((text, i) => <li key={i}>{text}</li>)}</ul>
    </details>}
    <References decision={decision} claimIds={candidate.claimIds} />
  </div>;
}

export function DecisionGaps({ decision }: { decision: DecisionBundle }) {
  const excludedCount = decision.exclusionSummary?.count ?? decision.excluded.length;
  const blockers = decision.exclusionSummary?.keys ?? [...new Set(decision.excluded.flatMap(row => row.constraints.map(item => item.key)))];
  return <div className="space-y-2 text-xs leading-5 text-[var(--text-muted)]">
    <p>需求版本 {decision.intentRevision} · 结果整理时间：{decision.evaluatedAt}。此时间不是来源刷新时间。</p>
    {decision.status === "insufficient_evidence" && <p role="status">
      {blockers.length ? "已收录配置未能同时满足" + blockers.map(key => requirementText(decision.input, key)).join("、") + "。" : "当前范围缺少可评估的配置证据。"}
      系统不会自动放宽要求。可以调整一个条件后重新试算。
    </p>}
    {decision.unresolved.length > 0 && <details><summary className="cursor-pointer font-semibold">仍待补齐的证据（{decision.unresolved.length}）</summary>
      <ul className="mt-1 list-disc pl-4">{decision.unresolved.slice(0, 8).map(gap => <li key={gap.id}>{gap.reason}</li>)}</ul>
    </details>}
    {decision.excluded.length > 0 && <details><summary className="cursor-pointer font-semibold">未满足条件的配置（{excludedCount}）</summary>
      <ul className="mt-1 space-y-2">{decision.excluded.slice(0, 6).map(row => <li key={row.variantId}>
        <strong>{row.model ?? "未入选配置"}</strong>：{row.constraints.map(item => item.reason).join("；")}
        <References decision={decision} claimIds={row.constraints.flatMap(item => item.claimIds)} />
      </li>)}</ul>
      {excludedCount > 6 && <p>显示前 6 项，共 {excludedCount} 项。</p>}
    </details>}
  </div>;
}

export function UpgradeExplanation({ result, label }: { result: CurrentDeviceUpgradeResult; label: (id: string) => string }) {
  const { upgrade, evidence } = result;
  return <div className="space-y-2 text-xs leading-5 text-[var(--text-muted)]">
    <p>{upgrade.reason}</p>
    {upgrade.currentAssessments.map(row => <div key={row.deviceId}><p>{label(row.deviceId)}：{row.status === "meets" ? "已有证据支持当前明确条件" : row.status === "fails" ? "有明确未满足项" : "证据或当前配置不足"} · {row.reason}</p><References decision={evidence} claimIds={row.claimIds} /></div>)}
    <p className="font-semibold">升级能解决什么</p>
    {upgrade.resolvedRequirements.slice(0, 3).map((row, i) => <div key={i}><p>{label(row.currentDeviceId)} → {label(row.candidateDeviceId)}：{constraintLabel(row.key)}从不满足变为有证据支持，限候选所选配置；其他未知条件仍待核验。</p><References decision={evidence} claimIds={row.claimIds} /></div>)}
    {upgrade.groundedBenefits.slice(0, 3).map((row, i) => <div key={i}><p>{label(row.currentDeviceId)} → {label(row.candidateDeviceId)}：{constraintLabel(row.predicate)} {row.currentValue}{row.unit} → {row.candidateValue}{row.unit}。这是已登记规格差异，不是实测体验提升。</p><References decision={evidence} claimIds={row.claimIds} /></div>)}
    {!upgrade.resolvedRequirements.length && !upgrade.groundedBenefits.length && <p>尚无足够可比证据确认升级收益；不能从发布时间、芯片名或候选排名推导提升比例。</p>}
    <p className="font-semibold">不升级选项</p>
    <p>{upgrade.action === "keep" ? "继续使用现有设备：已核验的明确条件仍可满足；这不覆盖未知的性能、续航、成色或故障。" : upgrade.action === "consider_upgrade" ? "可以继续使用并接受上述已知限制，或延后购买；先确认瓶颈是否影响实际使用，再核验候选配置和到手价。" : "可暂缓购买，先确认正在使用的配置和实际瓶颈；证据不足不等于必须换机，也不等于已确认够用。"}维修收益和费用需另有设备级证据。</p>
  </div>;
}
