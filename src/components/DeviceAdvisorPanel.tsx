"use client";

import { References, UpgradeExplanation } from "@/components/DecisionEvidence";
import { useSearchParams } from "next/navigation";
import { advisorStateKey, handoffKey, type AdvisorHandoff } from "@/lib/advisor-handoff";
import { type FormEvent, type ReactNode, useState, useRef } from "react";
import {
  categoryLabels,
  type DeviceCategory,
} from "@/lib/device-categories";
import { ADVISOR_RESULT_CACHE_KEY } from "@/lib/recommendation-eligibility";
import DeviceAdvisorResult from "@/components/DeviceAdvisorResult";
import DecisionAdvancedPanel, { type DeviceChoice } from "@/components/DecisionAdvancedPanel";
import type { DeviceAdvisorInput } from "@/lib/device-advisor-types";
import DecisionResearchPanel from "@/components/DecisionResearchPanel";
import { useSessionState } from "@/lib/use-session-state";
import type {
  DeviceAdvisorCategory,
  DeviceAdvisorOutput,
} from "@/lib/device-advisor";

type DeviceAdvisorPanelProps = {
  initialCategory: DeviceCategory;
  categories: DeviceCategory[];
  devices?: (DeviceChoice & { category: DeviceCategory })[];
};

const conditionPreferenceOptions = [
  { value: "new_only", label: "只看全新" },
  { value: "used_ok", label: "接受二手" },
  { value: "refurbished_ok", label: "接受翻新" },
] as const;

const batteryPriorityOptions = [
  { value: "balanced", label: "均衡" },
  { value: "high", label: "优先续航" },
] as const;

const useCaseSuggestionOptions = [
  "学习",
  "办公",
  "剪辑",
  "游戏",
  "拍照",
  "通勤",
  "追剧",
] as const;

const formControlClassName =
  "mt-1 h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-strong)] px-3 text-sm text-[var(--text-strong)] outline-none transition focus:border-[var(--primary)]";
const textAreaClassName =
  "mt-1 min-h-16 w-full resize-y rounded-lg border border-[var(--border-strong)] bg-[var(--surface-strong)] px-3 py-2 text-sm leading-6 text-[var(--text-strong)] outline-none transition focus:border-[var(--primary)]";
const fieldLabelClassName = "text-xs font-semibold tracking-[0.08em] text-[var(--text-muted)]";

function FieldLabel({ children }: { children: ReactNode }) {
  return <span className={fieldLabelClassName}>{children}</span>;
}

function SelectField<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <label className="block">
      <FieldLabel>{label}</FieldLabel>
      <select
        className={formControlClassName}
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
      >
        {options.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function normalizeUseCases(text: string): string[] {
  return text
    .split(/[,\n/|，、]/g)
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 8);
}

function appendUseCaseSuggestion(currentText: string, suggestion: string) {
  const items = normalizeUseCases(currentText);
  if (items.includes(suggestion)) {
    return items.join(" / ");
  }

  return [...items, suggestion].join(" / ");
}

function formatBudgetAmount(value: number) {
  return new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 }).format(value);
}

function getReadableAdvisorError(status: number, payload: { error?: string } | null) {
  const text = payload?.error ?? "";

  if (status === 413) return "请求或结果过大，请缩小品类或精简输入后重试。";
  if (status === 429) return "操作频率较高，请稍后再试。";
  if (status === 410 || status === 404) return "会话已过期，请按当前条件重新开始。";
  if (status === 400) {
    if (/合法 JSON/.test(text)) return "请求内容格式不正确，请检查后重试。";
    if (/缺少必要字段|字段格式不正确/.test(text)) return "输入有误，请检查预算和偏好后重试。";
    return "输入有误，请检查后重试。";
  }

  return "设备顾问请求失败，请稍后重试。";
}

const upgradeFields: Record<string, string> = {
  weight: "重量", telephoto: "长焦", mainCamera: "主摄", batteryLife: "续航", refreshRate: "刷新率", chip: "芯片",
};

const snapshotLabels: Record<string, string> = {
  comparisonItems: "对比候选", onlySelected: "仅限已选设备", budget: "预算", category: "设备类型", market: "地区", requiredBrands: "限定品牌", excludedDeviceIds: "排除设备",
  requiredSoftware: "所需软件", currentDeviceIds: "现有设备", minStorageGb: "最低存储（GB）", minMemoryGb: "最低内存（GB）",
  maxWeightGrams: "重量上限（g）", useCases: "使用场景", intent: "最初描述（以本次结构化条件为准）",
  conditionPreference: "成色偏好", batteryPriority: "续航优先级", performancePreference: "性能偏好",
  interfaceNeed: "接口要求", replacementIntent: "更换目的", maxResults: "结果数量",
};
function snapshotValue(key: string, value: unknown): string {
  if (key === "budget" && typeof value === "object" && value !== null) {
    const budget = value as { min?: number; max?: number; currency?: string };
    return `${budget.min ?? "未设下限"} – ${budget.max ?? "未设上限"} ${budget.currency ?? "CNY"}`;
  }
  if (Array.isArray(value)) return value.join("、");
  const labels: Record<string, string> = { ...categoryLabels, all: "全品类", new_only: "只看全新", used_ok: "接受二手", refurbished_ok: "接受翻新", balanced: "均衡", high: "优先续航", any: "不限", upgrade: "升级", replace: "替换", first_device: "首次购买" };
  return labels[String(value)] ?? String(value);
}

export default function DeviceAdvisorPanel(props: DeviceAdvisorPanelProps) {
  const params = useSearchParams();
  const token = params?.get("handoff") ?? "";
  const mode = params?.get("intent");
  const scope = /^[a-f0-9]{32}$/.test(token) ? handoffKey(token) : mode === "upgrade" || mode === "buy" ? handoffKey(mode) : "";
  const [task, setTask] = useSessionState<AdvisorHandoff | null>(scope || "advisor:default", null);
  return <AdvisorForm key={scope} {...props} scope={scope} task={task} setTask={setTask}
    upgrade={(task?.intent ?? mode) === "upgrade"} missing={Boolean(token && !task)} />;
}

function AdvisorForm({ initialCategory, categories, devices = [], scope, task, setTask, upgrade, missing }: DeviceAdvisorPanelProps & {
  scope: string; task: AdvisorHandoff | null; setTask: (value: AdvisorHandoff | null) => void;
  upgrade: boolean; missing: boolean;
}) {
  const scoped = (key: string) => advisorStateKey(scope, key);
  const preferredCategory = categories.find(value => value === task?.category) ?? initialCategory;
  const [currentId, setCurrentId] = useSessionState(scoped("current"), task?.currentId ?? "");
  const [onlySelected, setOnlySelected] = useSessionState(scoped("selected"), task?.onlySelected ?? false);
  const items = (task?.items ?? []).filter(item => item.id !== currentId);
  const deviceLabel = (id: string) => devices.find(device => device.id === id)?.label ?? id;
  const itemLabel = (item: AdvisorHandoff["items"][number]) => [deviceLabel(item.id), item.storage, item.color].filter(Boolean).join(" · ");
  const [budgetMin, setBudgetMin] = useSessionState(scoped("advisor:v1:budgetMin"), 3000);
  const [budgetMax, setBudgetMax] = useSessionState(scoped("advisor:v1:budgetMax"), 10000);
  const [category, setCategory] = useSessionState<DeviceAdvisorCategory>(scoped("advisor:v1:category"), preferredCategory);
  const [conditionPreference, setConditionPreference] = useSessionState<(typeof conditionPreferenceOptions)[number]["value"]>(scoped("advisor:v1:condition"), "new_only");
  const [batteryPriority, setBatteryPriority] = useSessionState<(typeof batteryPriorityOptions)[number]["value"]>(scoped("advisor:v1:battery"), "balanced");
  const [useCasesText, setUseCasesText] = useSessionState(scoped("advisor:v1:useCases"), scope ? "" : "办公 / 追剧");
  const [intent, setIntent] = useSessionState(scoped("advisor:v1:intent"), task?.query ?? "");
  // 导航切换保留进行中的请求状态，但刷新后不能恢复一个已失效的请求。
  const [loading, setLoading] = useState(false);
  const [error, setError] = useSessionState(scoped("advisor:v1:error"), "");
  const [result, setResult] = useSessionState<DeviceAdvisorOutput | null>(scoped(ADVISOR_RESULT_CACHE_KEY), null);
  const [activeSession, setActiveSession] = useState<{ id: string; token: string; revision: number } | null>(null);
  const [followUp, setFollowUp] = useState("");
  const [needsClarification, setNeedsClarification] = useState("");

  const requestController = useRef<AbortController | null>(null);

  const historical = Boolean(result && !activeSession);
  const confirmedInput = result?.decision?.input;

  const budgetPreview = `¥${formatBudgetAmount(budgetMin)} - ¥${formatBudgetAmount(budgetMax)}`;
  const clearError = () => {
    if (error) {
      setError("");
    }
  };
  const statusText = loading
    ? "设备顾问正在整理目录证据"
    : error
      ? `设备顾问请求失败：${error}`
      : result
        ? `设备顾问已生成推荐${result.devices[0] ? `，首选为 ${result.devices[0].model}` : ""}`
        : "设备顾问尚未生成推荐";
  const handleUseCaseSuggestion = (suggestion: string) => {
    clearError();
    setUseCasesText((current) => appendUseCaseSuggestion(current, suggestion));
  };
  const closeSession = async (session: { id: string; token: string } | null = activeSession) => {
    if (session) {
      await fetch(`/api/decisions/${encodeURIComponent(session.id)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${session.token}` },
      }).catch(() => undefined);
    }
    if (activeSession?.id === session?.id) setActiveSession(null);
    setFollowUp("");
    setNeedsClarification("");
  };
  const startSession = async (input: DeviceAdvisorInput) => {
    if (loading) return;
    const previousResult = result;
    const controller = new AbortController(); requestController.current = controller;
    setLoading(true);
    setError("");
    const previousSession = activeSession;
    setActiveSession(null);
    setNeedsClarification("");
    setResult(null);

    try {
      await closeSession(previousSession);
      const response = await fetch("/api/decisions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json", "X-Decision-View": "advisor",
        },
        body: JSON.stringify({ input }), signal: controller.signal,
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(getReadableAdvisorError(response.status, payload));
      }

      const payload = await response.json() as { session?: { id?: string; revision?: number }; token?: string; advisor?: DeviceAdvisorOutput };
      const session = payload.session;
      if (!session?.id || !Number.isInteger(session.revision) || !payload.advisor || typeof payload.token !== "string") {
        throw new Error("决策会话响应格式无效。");
      }
      setActiveSession({ id: session.id, revision: session.revision as number, token: payload.token });
      setResult(payload.advisor);
    } catch (cause) {
      setResult(previousResult);
      setError(controller.signal.aborted ? "已停止本次决策，保留上次收到的结果。" : cause instanceof Error ? cause.message : "设备顾问请求失败");
    } finally {
      if (requestController.current === controller) requestController.current = null;
      setLoading(false);
    }
  };
  const clearTask = () => {
    setTask(null);
    setBudgetMin(3000);
    setBudgetMax(10000);
    setCategory(initialCategory);
    setConditionPreference("new_only");
    setBatteryPriority("balanced");
    setCurrentId("");
    setOnlySelected(false);
    setIntent("");
    setUseCasesText("");
    setError("");
    setResult(null);
    void closeSession();
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (upgrade && !currentId || onlySelected && !items.length) return;
    await startSession({
      ...(items.length ? { comparisonItems: items, onlySelected } : {}),
      ...(upgrade ? { replacementIntent: "upgrade", currentDeviceIds: [currentId] } : {}),
      budget: { min: budgetMin, max: budgetMax, currency: "CNY" }, category,
      useCases: normalizeUseCases(useCasesText), intent: intent.trim() || undefined, conditionPreference, batteryPriority });
  };
  const restartSnapshot = () => {
    // Re-submit only the confirmed requirements. No stored credential is restored.
    if (confirmedInput) void startSession(confirmedInput);
  };

  const continueSession = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeSession || !followUp.trim()) return;
    const controller = new AbortController(); requestController.current = controller;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/decisions/${encodeURIComponent(activeSession.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "X-Decision-View": "advisor", Authorization: `Bearer ${activeSession.token}` },
        body: JSON.stringify({ expectedRevision: activeSession.revision, text: followUp.trim() }), signal: controller.signal,
      });
      const payload = await response.json().catch(() => null) as {
        error?: string;
        needsClarification?: string;
        session?: { id?: string; revision?: number };
        advisor?: DeviceAdvisorOutput;
      } | null;
      if (!response.ok || !payload?.session?.id || !Number.isInteger(payload.session.revision) || !payload.advisor) {
        if (response.status === 404 || response.status === 410) setActiveSession(null);
        throw new Error(getReadableAdvisorError(response.status, payload));
      }
      setActiveSession({ ...activeSession, revision: payload.session.revision as number });
      setResult(payload.advisor);
      setFollowUp("");
      setNeedsClarification(payload.needsClarification ?? "");
    } catch (cause) {
      setError(controller.signal.aborted ? "已停止本次决策，保留上次收到的结果。" : cause instanceof Error ? cause.message : "设备顾问请求失败");
    } finally {
      if (requestController.current === controller) requestController.current = null;
      setLoading(false);
    }
  };

  const applyAdvanced = async (patch: Partial<DeviceAdvisorInput>) => {
    if (!activeSession || loading) return;
    const controller = new AbortController(); requestController.current = controller;
    setLoading(true); setError("");
    try {
      const response = await fetch(`/api/decisions/${encodeURIComponent(activeSession.id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json", "X-Decision-View": "advisor", Authorization: `Bearer ${activeSession.token}` },
        body: JSON.stringify({ expectedRevision: activeSession.revision, patch }), signal: controller.signal,
      });
      const payload = await response.json();
      if (!response.ok || payload.session?.id !== activeSession.id || !Number.isInteger(payload.session?.revision) || !payload.advisor) throw new Error(getReadableAdvisorError(response.status, payload));
      setActiveSession({ ...activeSession, revision: payload.session.revision }); setResult(payload.advisor); setNeedsClarification("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "需求更新失败"); }
    finally { if (requestController.current === controller) requestController.current = null; setLoading(false); }
  };

  return (
    <section className="card min-w-0 max-w-full overflow-hidden">
      <div className="border-b border-[var(--border-strong)] p-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <p className="text-base font-semibold text-[var(--text-strong)]">{upgrade ? "评估换机" : scope ? "按需求选购" : "设备顾问"}</p>
            <p className="mt-1 text-[13px] text-[var(--text-muted)]">预算、设备类型与使用场景</p>
          </div>
        </div>
      </div>

      <form hidden={Boolean(result)} className="min-w-0 space-y-4 p-4 sm:p-5" onSubmit={submit}>
        <p className="sr-only" aria-live="polite" aria-atomic="true">
          {statusText}
        </p>

        <fieldset className="min-w-0 space-y-4" disabled={loading} aria-busy={loading}>
          {missing && <p role="status" className="text-sm">转入的资料已清除或不可用，请重新填写需求。</p>}
          {upgrade && <label className="block">
            <FieldLabel>当前使用的设备</FieldLabel>
            <select required className={formControlClassName} value={currentId} onChange={event => setCurrentId(event.target.value)}>
              <option value="">请选择现有设备</option>
              {devices.filter(device => category === "all" || device.category === category).map(device =>
                <option key={device.id} value={device.id}>{device.label}</option>)}
            </select>
          </label>}
          {Boolean(task?.items.length) && <div className="space-y-2 text-sm">
            <FieldLabel>对比候选</FieldLabel>
            <ul>{items.map((item, index) => <li key={index}>{itemLabel(item)}</li>)}</ul>
            <label className="flex items-center gap-2"><input type="checkbox" checked={onlySelected}
              onChange={event => setOnlySelected(event.target.checked)} />只在已选设备中比较</label>
          </div>}
          {onlySelected && !items.length && <p role="alert">请清除转入资料或返回对比页添加候选。</p>}
          {task && <button type="button" className="text-sm text-[var(--primary-strong)]" onClick={clearTask}>清除转入资料</button>}
          <div className="min-w-0 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-strong)] p-3 sm:p-4">
            <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <FieldLabel>预算区间</FieldLabel>
              <output className="min-w-0 max-w-full break-words text-right text-sm font-semibold text-[var(--primary-strong)]" aria-live="polite">
                {budgetPreview}
              </output>
            </div>
            <div className="mt-3">
              <div className="relative h-8" role="group" aria-label="预算上下限">
                <div
                  className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 rounded-full"
                  style={{
                    background: `linear-gradient(to right, var(--border-strong) 0%, var(--border-strong) ${(budgetMin / 30000) * 100}%, var(--primary) ${(budgetMin / 30000) * 100}%, var(--accent) ${(budgetMax / 30000) * 100}%, var(--border-strong) ${(budgetMax / 30000) * 100}%, var(--border-strong) 100%)`,
                  }}
                  aria-hidden="true"
                />
                <input
                  className={`advisor-budget-range ${budgetMin > 28500 ? "z-30" : "z-20"}`}
                  type="range"
                  min="0"
                  max="30000"
                  step="500"
                  value={budgetMin}
                  onChange={(event) => {
                    clearError();
                    setBudgetMin(Math.min(Number(event.target.value), budgetMax));
                  }}
                  aria-label="预算下限"
                  aria-valuetext={`${budgetMin} 元`}
                />
                <input
                  className="advisor-budget-range z-20"
                  type="range"
                  min="0"
                  max="30000"
                  step="500"
                  value={budgetMax}
                  onChange={(event) => {
                    clearError();
                    setBudgetMax(Math.max(Number(event.target.value), budgetMin));
                  }}
                  aria-label="预算上限"
                  aria-valuetext={`${budgetMax} 元`}
                />
              </div>
              <div className="mt-1 flex items-center justify-between gap-3 text-sm text-[var(--text-muted)]">
                <span>下限 ¥{formatBudgetAmount(budgetMin)}</span>
                <span className="text-right">上限 ¥{formatBudgetAmount(budgetMax)}</span>
              </div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block sm:col-span-1">
              <FieldLabel>设备类型</FieldLabel>
              <select
                className={formControlClassName}
                value={category}
                disabled={Boolean(task?.items.length)}
                onChange={(event) => {
                  clearError();
                  setCategory(event.target.value as DeviceAdvisorCategory);
                  setCurrentId("");
                }}
              >
                <option value="all">全品类</option>
                {categories.map((item) => (
                  <option key={item} value={item}>
                    {categoryLabels[item]}
                  </option>
                ))}
              </select>
            </label>

            <SelectField
              label="成色偏好"
              value={conditionPreference}
              options={conditionPreferenceOptions}
              onChange={(value) => {
                clearError();
                setConditionPreference(value);
              }}
            />

            <SelectField
              label="续航优先级"
              value={batteryPriority}
              options={batteryPriorityOptions}
              onChange={(value) => {
                clearError();
                setBatteryPriority(value);
              }}
            />
          </div>

          <label className="block">
            <FieldLabel>使用场景</FieldLabel>
            <textarea
              className={textAreaClassName}
              placeholder="例如：学习 / 办公 / 剪辑 / 游戏 / 拍照"
              value={useCasesText}
              onChange={(event) => {
                clearError();
                setUseCasesText(event.target.value);
              }}
            />
            <div className="mt-2 flex flex-wrap gap-2">
              {useCaseSuggestionOptions.map((item) => (
                <button
                  key={item}
                  className="inline-flex h-8 items-center rounded-full border border-[var(--border-strong)] bg-[var(--surface-strong)] px-3 text-xs text-[var(--text)] transition hover:border-[rgba(45,90,61,0.24)] hover:bg-[var(--primary-soft)] hover:text-[var(--primary-strong)]"
                  type="button"
                  onClick={() => handleUseCaseSuggestion(item)}
                >
                  + {item}
                </button>
              ))}
            </div>
          </label>

          <label className="block">
            <FieldLabel>文本描述与补充</FieldLabel>
            <textarea
              className={textAreaClassName}
              placeholder="例如：开发编程，至少24GB内存，至少1TB存储；经常出差，希望轻便"
              value={intent}
              maxLength={500}
              onChange={(event) => {
                clearError();
                setIntent(event.target.value);
              }}
            />
          </label>

          <div className="flex justify-end">
            <button
              className="inline-flex h-10 items-center justify-center rounded-lg bg-[var(--primary)] px-4 text-sm font-medium text-[var(--on-primary)] transition hover:bg-[var(--primary-strong)] disabled:cursor-not-allowed disabled:opacity-60"
              type="submit"
              disabled={loading || (upgrade && !currentId) || (onlySelected && !items.length)}
              aria-busy={loading}
            >
              {loading ? "生成中..." : upgrade ? "确认评估换机" : "生成推荐"}
            </button>
          </div>
        </fieldset>
      </form>

      {result && <section className="border-t border-[var(--border-strong)] p-4 text-sm leading-6 sm:p-5" aria-label="结果对应需求">
        {result.decision?.assessment && <div className="mb-4 space-y-2 rounded-xl bg-[var(--surface-strong)] p-4">
          <h2 className="font-semibold">换机评估</h2>
          {result.decision.recommendations.map(candidate => {
            const assessment = result.decision?.assessment;
            if (!assessment) return null;
            const facts = assessment.upgrade.comparableFacts.filter(row => row.candidateDeviceId === candidate.deviceId);
            const rows = Object.keys(upgradeFields).flatMap(field => facts.filter(row => row.predicate === field)
              .filter(row => ["string", "number"].includes(typeof row.currentValue) && ["string", "number"].includes(typeof row.candidateValue))
              .slice(0, 1)).slice(0, 4);
            return rows.length > 0 && <div key={candidate.variantId} className="space-y-1 break-words border-t border-[var(--border-strong)] py-2 text-xs">
              <p className="font-semibold">{deviceLabel(rows[0].currentDeviceId)} → {candidate.model}</p>
              {rows.map(row => <p key={row.predicate}>{upgradeFields[row.predicate]} · {String(row.currentValue)}{row.unit} → {String(row.candidateValue)}{row.unit}</p>)}
              <References decision={assessment.evidence} claimIds={rows.flatMap(row => row.claimIds)} />
            </div>;
          })}
          <UpgradeExplanation result={{ ...result.decision.assessment, decision: result.decision }} label={deviceLabel} />
        </div>}
        <p className="font-semibold">{historical ? "历史结果 · 只读快照" : "当前会话结果"}</p>
        <p>{historical ? "此结果从浏览记录恢复或已结束会话；未恢复会话凭据，不能直接继续调整。" : "继续调整与比较均基于下方已确认条件。"}
          {result.decision && ` 结果需求版本 ${result.decision.intentRevision}。`}</p>
        {confirmedInput ? <dl className="mt-2 space-y-1">{Object.entries(confirmedInput).filter(([, value]) => value !== undefined && value !== "" && (!Array.isArray(value) || value.length > 0)).map(([key, value]) =>
          <div key={key} className="break-words"><dt className="inline font-semibold">{snapshotLabels[key] ?? key}：</dt><dd className="inline">{key === "comparisonItems" ? confirmedInput.comparisonItems?.map(itemLabel).join("、") :
              key === "currentDeviceIds" ? confirmedInput.currentDeviceIds?.map(deviceLabel).join("、") :
              key === "onlySelected" ? value ? "是" : "否" : snapshotValue(key, value)}</dd></div>)}</dl>
          : <p>此旧结果未保存完整已确认条件，请重新填写需求。</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          {task && <button type="button" disabled={loading} className="rounded-lg border px-3 py-2" onClick={clearTask}>清除转入资料</button>}
          {historical && confirmedInput && <button type="button" disabled={loading} className="rounded-lg border px-3 py-2 disabled:opacity-60" onClick={restartSnapshot}>按这些条件重新开始</button>}
          <button type="button" disabled={loading} className="rounded-lg border px-3 py-2 disabled:opacity-60" onClick={() => { void closeSession(); setResult(null); setError(""); setIntent(""); }}>重新填写需求</button>
        </div>
      </section>}

      {activeSession && <form className="border-t border-[var(--border-strong)] bg-[var(--surface-strong)] p-4 sm:p-5" onSubmit={continueSession}>
        {needsClarification && <p className="mb-3 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-3 text-sm leading-6 text-[#92400E]" role="status">{needsClarification}</p>}
        <label className="block">
          <FieldLabel>继续调整</FieldLabel>
          <textarea className={textAreaClassName} value={followUp} onChange={event => { setFollowUp(event.target.value); setNeedsClarification(""); }}
            placeholder="例如：只看 Google 品牌，或预算上限增加 1000 元" maxLength={500} disabled={loading} />
        </label>
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <button type="button" className="inline-flex h-9 items-center rounded-lg border border-[var(--border-strong)] px-3 text-sm text-[var(--text)] disabled:opacity-60"
            disabled={loading} onClick={() => { void closeSession(); }}>结束会话</button>
          <button type="submit" className="inline-flex h-9 items-center rounded-lg bg-[var(--primary)] px-3 text-sm font-medium text-[var(--on-primary)] disabled:opacity-60"
            disabled={loading || !followUp.trim()}>{loading ? "更新中..." : "继续调整"}</button>
        </div>
      </form>}

      {loading && <div className="px-4 pb-3"><button type="button" className="rounded-lg border px-3 py-2 text-sm" onClick={() => requestController.current?.abort()}>停止本次决策</button></div>}
      <DeviceAdvisorResult loading={loading} error={error} result={result} />
      {activeSession && !loading && result?.decision && devices.length > 0 && <DecisionAdvancedPanel key={`advanced:${activeSession.id}:${activeSession.revision}`}
        session={activeSession} decision={result.decision} devices={devices} onApply={applyAdvanced} />}
      {activeSession && !loading && result?.decision && <DecisionResearchPanel key={`${activeSession.id}:${activeSession.revision}`}
        session={activeSession} sources={result.decision.sources} />}
    </section>
  );
}
