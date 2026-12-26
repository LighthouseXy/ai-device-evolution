"use client";

import AdvisorMemory from "./AdvisorMemory";
import { createAdvisorReuse, type LiveSession } from "@/lib/advisor-reuse";
import { applicableFilters, type AdvisorPreference } from "@/lib/advisor-memory";
import dynamic from "next/dynamic";
import Icon from "./studio/Icon";
import CurrentDevice from "./studio/CurrentDevice";
import { advisorScenarios, commonScenarios } from "@/lib/advisor-scenarios";
import { normalizeUseCases } from "@/lib/device-advisor-normalize";
import { useSearchParams } from "next/navigation";
import { advisorTextFilters, advisorSearchDraft, advisorStateKey, handoffKey, removeSearchBudget, removeSearchMemory, removeSearchStorage, type AdvisorHandoff } from "@/lib/advisor-handoff";
import { type FormEvent, type ReactNode, Suspense, useEffect, useMemo, useState, useRef } from "react";
import {
  categoryLabels,
  type DeviceCategory,
} from "@/lib/device-categories";
import { ADVISOR_RESULT_CACHE_KEY } from "@/lib/recommendation-eligibility";
import type { DeviceChoice } from "@/components/DecisionAdvancedPanel";
import type { DeviceAdvisorInput } from "@/lib/device-advisor-types";
import { useSessionState } from "@/lib/use-session-state";
import type {
  DeviceAdvisorCategory,
  DeviceAdvisorOutput,
} from "@/lib/device-advisor";

const reuse = createAdvisorReuse();
function beginRequest() {
  return { startedAt: Date.now(), controller: new AbortController() };
}
const DeviceAdvisorResult = dynamic(() => import("@/components/DeviceAdvisorResult"));
const DecisionAdvancedPanel = dynamic(() => import("@/components/DecisionAdvancedPanel"), { loading: () => null });
const DecisionResearchPanel = dynamic(() => import("@/components/DecisionResearchPanel"), { loading: () => null });
const UpgradeExplanation = dynamic(() => import("@/components/DecisionEvidence").then(module => module.UpgradeExplanation), {
  loading: () => <p role="status">正在读取换机详情…</p>,
});

type DeviceAdvisorPanelProps = {
  initialCategory: DeviceCategory;
  categories: DeviceCategory[];
};

type AdvisorDevice = DeviceChoice & { category: DeviceCategory };
let pendingDevices: Promise<AdvisorDevice[]> | undefined;

function loadDevices() {
  pendingDevices ??= fetch("/advisor/models").then(async response => {
    if (!response.ok) throw new Error("无法读取机型");
    const rows: [string, DeviceCategory, string][] = await response.json();
    return rows.map(([id, category, label]) => ({ id, category, label }));
  }).catch(error => {
    pendingDevices = undefined;
    throw error;
  });
  return pendingDevices;
}

const conditionPreferenceOptions = [
  { value: "new_only", label: "只看全新" },
  { value: "used_ok", label: "接受二手" },
  { value: "refurbished_ok", label: "接受翻新" },
] as const;

const batteryPriorityOptions = [
  { value: "balanced", label: "均衡" },
  { value: "high", label: "优先续航" },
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

function toggleUseCaseSuggestion(currentText: string, suggestion: string) {
  const items = normalizeUseCases(currentText);
  if (items.includes(suggestion)) {
    return items.filter(item => item !== suggestion).join(" / ");
  }

  return [...items, suggestion].join(" / ");
}

function formatBudgetAmount(value: number) {
  return new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 }).format(value);
}

function getReadableAdvisorError(status: number, payload: { error?: string } | null) {
  const text = payload?.error ?? "";

  if (status === 413) return "请求或结果过大，请缩小品类或精简输入后重试。";
  if (status === 409) return "会话版本已变化，请按当前条件重新开始。";
  if (status === 429) return "操作频率较高，请稍后再试。";
  if (status === 410 || status === 404) return "会话已过期，请按当前条件重新开始。";
  if (status === 400) {
    if (/合法 JSON/.test(text)) return "请求内容格式不正确，请检查后重试。";
    if (/缺少必要字段|字段格式不正确/.test(text)) return "输入有误，请检查预算和偏好后重试。";
    return "输入有误，请检查后重试。";
  }

  return "设备顾问请求失败，请稍后重试。";
}

const snapshotLabels: Record<string, string> = {
  comparisonItems: "对比候选", onlySelected: "仅限已选设备", budget: "预算", category: "设备类型", market: "地区", requiredBrands: "限定品牌", excludedBrands: "排除品牌", excludedDeviceIds: "排除设备",
  requiredSoftware: "所需软件", currentDeviceIds: "现有设备", minStorageGb: "最低存储（GB）", minMemoryGb: "最低内存（GB）",
  maxWeightGrams: "重量上限（g）", useCases: "使用场景", intent: "最初描述（以本次结构化条件为准）",
  conditionPreference: "成色偏好", batteryPriority: "续航优先级", performancePreference: "优先考虑",
  interfaceNeed: "接口要求", replacementIntent: "更换目的", maxResults: "结果数量",
};
function snapshotValue(key: string, value: unknown): string {
  if (key === "budget" && typeof value === "object" && value !== null) {
    const budget = value as { min?: number; max?: number; currency?: string };
    return `${budget.min ?? "未设下限"} – ${budget.max ?? "未设上限"} ${budget.currency ?? "CNY"}`;
  }
  if (key === "useCases") return advisorScenarios(value).join("、");
  if (Array.isArray(value)) return value.join("、");
  const labels: Record<string, string> = { ...categoryLabels, CN: "中国大陆", portable: "便携", camera: "拍照", performance: "性能", battery: "续航", screen: "屏幕", storage: "存储", usb_c: "USB-C", all: "全品类", new_only: "只看全新", used_ok: "接受二手", refurbished_ok: "接受翻新", balanced: "均衡", high: "优先续航", any: "不限", upgrade: "升级", replace: "替换", first_device: "首次购买" };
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

function AdvisorForm({ initialCategory, categories, scope, task, setTask, upgrade: initialUpgrade, missing }: DeviceAdvisorPanelProps & {
  scope: string; task: AdvisorHandoff | null; setTask: (value: AdvisorHandoff | null) => void;
  upgrade: boolean; missing: boolean;
}) {
  const scoped = (key: string) => advisorStateKey(scope, key);
  const [mode, setMode] = useSessionState<boolean | null>(scoped("advisor:upgrade"), null);
  const upgrade = mode ?? initialUpgrade;
  const preferredCategory = task?.category === "all" ? "all" : categories.find(value => value === task?.category) ?? initialCategory;
  const [currentId, setCurrentId] = useSessionState(scoped("current"), task?.currentId ?? "");
  const [onlySelected, setOnlySelected] = useSessionState(scoped("selected"), task?.onlySelected ?? false);
  const items = (task?.items ?? []).filter(item => !upgrade || item.id !== currentId);
  const draft = advisorSearchDraft(task?.search);
  const [budgetMin, setBudgetMin] = useSessionState(scoped("advisor:v1:budgetMin"), draft.budgetMin);
  const [budgetMax, setBudgetMax] = useSessionState(scoped("advisor:v1:budgetMax"), draft.budgetMax);
  const [category, setCategory] = useSessionState<DeviceAdvisorCategory>(scoped("advisor:v1:category"), preferredCategory);
  const [conditionPreference, setConditionPreference] = useSessionState<(typeof conditionPreferenceOptions)[number]["value"]>(scoped("advisor:v1:condition"), "new_only");
  const [batteryPriority, setBatteryPriority] = useSessionState<(typeof batteryPriorityOptions)[number]["value"]>(scoped("advisor:v1:battery"), "balanced");
  const casesFromSearch = task?.search && task.query && !/不要|不想|不打|不考虑|不喜欢|不用|不需要|不玩|不拍/.test(task.query)
    ? commonScenarios.filter(item => task.query.includes(item)).join(" / ") : "";
  const [useCasesText, setUseCasesText] = useSessionState(scoped("advisor:v1:useCases"), casesFromSearch);
  const selectedCases = normalizeUseCases(useCasesText);
  const customCases = [...new Set(selectedCases.filter(item => !commonScenarios.includes(item)))];
  const [intent, setIntent] = useSessionState(scoped("advisor:v1:intent"), task?.query ?? "");
  const [filters, setFilters] = useSessionState<Partial<DeviceAdvisorInput>>(scoped("advisor:filters"), draft.filters);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [closing, setClosing] = useState(false);
  const [result, setResult] = useSessionState<DeviceAdvisorOutput | null>(scoped(ADVISOR_RESULT_CACHE_KEY), null);
  // 站内切换保留追问能力，刷新后只恢复不含令牌的结果。
  const [activeSession, setActiveSession] = useSessionState<LiveSession | null>(
    scoped("advisor:live"), null, { persist: false });
  const [reused, setReused] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  const revealResult = () => requestAnimationFrame(() => {
    if (panelRef.current?.isConnected) {
      window.scrollTo({ top: 0, behavior: "instant" });
      panelRef.current.querySelector<HTMLElement>(".advisor-receipt")?.focus({ preventScroll: true });
    }
  });
  useEffect(() => {
    if (!loading) return;
    const frame = requestAnimationFrame(() => panelRef.current?.querySelector(".advisor-progress")
      ?.scrollIntoView({ block: "nearest", behavior: "instant" }));
    return () => cancelAnimationFrame(frame);
  }, [loading]);
  const [followUp, setFollowUp] = useState("");
  const [needsClarification, setNeedsClarification] = useState("");

  const requestController = useRef<AbortController | null>(null);

  // 在确认换机前或选购请求处理中获取结果组件，不提前创建会话。
  const prepareResult = loading || (upgrade && Boolean(currentId));

  const needsDevices = upgrade || loading || Boolean(result || task?.items.length);
  const [devices, setDevices] = useState<AdvisorDevice[]>([]);
  const [listFailed, setListFailed] = useState(false);
  useEffect(() => {
    if (!needsDevices || devices.length || listFailed) return;
    let cancelled = false;
    void loadDevices().then(list => { if (!cancelled) setDevices(list); }, () => { if (!cancelled) setListFailed(true); });
    return () => { cancelled = true; };
  }, [devices.length, needsDevices, listFailed]);
  const deviceNames = useMemo(() => new Map(devices.map(device => [device.id,device])), [devices]);
  const deviceLabel = (id: string) => deviceNames.get(id)?.label ?? id;
  const itemLabel = (item: AdvisorHandoff["items"][number]) => [deviceLabel(item.id), item.storage, item.color].filter(Boolean).join(" · ");
  const historical = Boolean(result && !activeSession);
  const confirmedInput = result?.decision?.input;

  const editRequirements = () => {
    if (confirmedInput) {
      const { budget, category, conditionPreference, batteryPriority, useCases, currentDeviceIds } = confirmedInput;
      if (typeof budget === "object") {
        if (budget.min !== undefined) setBudgetMin(budget.min);
        if (budget.max !== undefined) setBudgetMax(budget.max);
      }
      if (category) setCategory(category);
      if (conditionPreference) setConditionPreference(conditionPreference);
      if (batteryPriority) setBatteryPriority(batteryPriority);
      if (currentDeviceIds?.[0]) setCurrentId(currentDeviceIds[0]);
      if (confirmedInput.replacementIntent === "upgrade") setMode(true);
      setUseCasesText(advisorScenarios(useCases).join(" / "));
      const extras = ["market", "requiredBrands", "excludedBrands", "requiredSoftware", "excludedDeviceIds", "minMemoryGb", "minStorageGb",
        "maxWeightGrams", "interfaceNeed", "performancePreference"];
      setFilters(Object.fromEntries(Object.entries(confirmedInput).filter(([key, value]) =>
        extras.includes(key) && value !== undefined && (!Array.isArray(value) || value.length))));
    }
    setActiveSession(null);
    setReused(false);
    setFollowUp("");
    setNeedsClarification("");
    setResult(null);
    setError("");
  };
  const budgetScale = Math.max(30000, budgetMax);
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
    if (selectedCases.includes(suggestion) && casesFromSearch.includes(suggestion)) {
      setIntent(intent.replace(suggestion, "").trim());
    }
    setUseCasesText((current) => toggleUseCaseSuggestion(current, suggestion));
  };
  function changeIntent(text: string) {
    clearError();
    const before = advisorTextFilters(intent);
    const after = advisorTextFilters(text);
    if (after.budgetMax !== before.budgetMax || after.budgetMin !== before.budgetMin) {
      const draft = advisorSearchDraft(after);
      setBudgetMin(draft.budgetMin);
      setBudgetMax(draft.budgetMax);
    }
    if (after.storageGB !== before.storageGB || after.memoryGB !== before.memoryGB) {
      setFilters(current => {
        const next = { ...current };
        if (after.storageGB) next.minStorageGb = after.storageGB;
        else if (before.storageGB === current.minStorageGb) delete next.minStorageGb;
        if (after.memoryGB) next.minMemoryGb = after.memoryGB;
        else if (before.memoryGB === current.minMemoryGb) delete next.minMemoryGb;
        return next;
      });
    }
    setIntent(text);
  }
  function changeBudget(bound: "min" | "max", value: number) {
    clearError();
    setIntent(removeSearchBudget(intent, advisorTextFilters(intent)));
    if (bound === "min") setBudgetMin(Math.min(value, budgetMax));
    else setBudgetMax(Math.max(value, budgetMin));
  }
  const closeSession = async (session: { id: string; token: string } | null = activeSession, confirm = false) => {
    if (!session) return;
    const discard = () => {
      reuse.forget(session.id);
      setReused(false);
      setActiveSession(previous => previous?.id === session.id ? null : previous);
      setFollowUp("");
      setNeedsClarification("");
    };
    if (confirm) { setClosing(true); setError(""); }
    else discard();
    try {
      const response = await fetch(`/api/decisions/${encodeURIComponent(session.id)}`, {
        method: "DELETE", signal: AbortSignal.timeout(10000),
        headers: { Authorization: `Bearer ${session.token}`, "X-Decision-View": "advisor" },
      });
      if (response.status !== 404 && response.status !== 410) {
        if (!response.ok) throw new Error();
        const { session: ended } = await response.json();
        if (ended?.id !== session.id || ended.status !== "cancelled") throw new Error();
      }
      if (confirm) discard();
    } catch {
      if (confirm) { setError("未能确认会话已结束，请重试。"); revealResult(); }
    } finally {
      if (confirm) setClosing(false);
    }
  };
  const startSession = async (input: DeviceAdvisorInput, refresh = false) => {
    if (loading || closing || requestController.current) return;
    const hit = !refresh && reuse.find(scope, input);
    setReused(Boolean(hit));
    if (hit) {
      setError("");
      setActiveSession(hit.session);
      setResult(hit.result);
      revealResult();
      return;
    }
    const previousResult = result;
    const { startedAt, controller } = beginRequest();
    requestController.current = controller;
    setLoading(true);
    setError("");
    const previousSession = activeSession;
    setActiveSession(null);
    setNeedsClarification("");
    setResult(null);

    try {
      if (previousSession) void closeSession(previousSession);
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

      const payload = await response.json() as { session?: { id?: string; revision?: number; expiresAt: number }; token?: string; advisor?: DeviceAdvisorOutput };
      const session = payload.session;
      if (!session?.id || !Number.isInteger(session.revision) || !payload.advisor || typeof payload.token !== "string") {
        throw new Error("决策会话响应格式无效。");
      }
      const live = { id: session.id, revision: session.revision as number, token: payload.token, expiresAt: session.expiresAt };
      reuse.save(scope, live, payload.advisor, input, startedAt);
      setActiveSession(live);
      setResult(payload.advisor);
    } catch (cause) {
      setResult(previousResult);
      setError(controller.signal.aborted ? "已停止本次决策，可以修改需求后重试。" : cause instanceof Error ? cause.message : "设备顾问请求失败");
    } finally {
      if (requestController.current === controller) requestController.current = null;
      setLoading(false);
      revealResult();
    }
  };
  const clearTask = () => {
    reuse.clear(scope);
    setReused(false);
    setTask(null);
    setFilters({});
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
  const formInput: DeviceAdvisorInput = {
      ...filters,
      ...(items.length ? { comparisonItems: items, onlySelected } : {}),
      ...(upgrade ? { replacementIntent: "upgrade", currentDeviceIds: [currentId] } : {}),
      budget: { min: budgetMin, max: budgetMax, currency: "CNY" }, category,
      useCases: normalizeUseCases(useCasesText), intent: intent.trim() || undefined, conditionPreference, batteryPriority,
  };
  const applyPreference = (preference: AdvisorPreference) => {
    const explicit = advisorTextFilters(intent);
    if (explicit.budgetMin === undefined && explicit.budgetMax === undefined &&
        task?.search?.budgetMin === undefined && task?.search?.budgetMax === undefined) {
      setBudgetMin(preference.budgetMin);
      setBudgetMax(preference.budgetMax);
    }
    setConditionPreference(preference.conditionPreference);
    setBatteryPriority(preference.batteryPriority);
    if (!/不要|不想|不打|不考虑|不喜欢|不用|不需要|不玩|不拍/.test(intent)) {
      setUseCasesText([...new Set([...selectedCases, ...preference.scenarios])].slice(0, 8).join(" / "));
    }
    setFilters({ ...applicableFilters(formInput, preference), ...filters });
    const device = deviceNames.get(preference.currentId);
    if (upgrade && !currentId && device && (category === "all" || device.category === category)) setCurrentId(device.id);
    clearError();
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (upgrade && !currentId || onlySelected && !items.length) return;
    await startSession(formInput);
  };
  const restartSnapshot = () => {
    // 主动重新生成时使用已确认条件，跳过复用。
    if (confirmedInput) void startSession(confirmedInput, true);
  };

  const acceptUpdate = (session: LiveSession, advisor: DeviceAdvisorOutput, startedAt: number, clarification = "") => {
    if (!clarification) reuse.save(scope, session, advisor, undefined, startedAt);
    setActiveSession(session);
    setResult(advisor);
    setNeedsClarification(clarification);
  };

  const continueSession = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeSession || loading || closing || !followUp.trim()) return;
    reuse.forget(activeSession.id);
    setReused(false);
    const { startedAt, controller } = beginRequest();
    requestController.current = controller;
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
        session?: { id?: string; revision?: number; expiresAt: number };
        advisor?: DeviceAdvisorOutput;
      } | null;
      if (!response.ok || payload?.session?.id !== activeSession.id || !Number.isInteger(payload.session.revision) || !payload.advisor) {
        if ([404, 409, 410].includes(response.status)) setActiveSession(null);
        throw new Error(getReadableAdvisorError(response.status, payload));
      }
      acceptUpdate({ ...activeSession, revision: payload.session.revision as number, expiresAt: payload.session.expiresAt },
        payload.advisor, startedAt, payload.needsClarification);
      setFollowUp("");
    } catch (cause) {
      setError(controller.signal.aborted ? "已停止本次决策，保留上次收到的结果。" : cause instanceof Error ? cause.message : "设备顾问请求失败");
    } finally {
      if (requestController.current === controller) requestController.current = null;
      setLoading(false);
      revealResult();
    }
  };

  const applyAdvanced = async (patch: Partial<DeviceAdvisorInput>) => {
    if (!activeSession || loading || closing) return;
    reuse.forget(activeSession.id);
    setReused(false);
    const { startedAt, controller } = beginRequest();
    requestController.current = controller;
    setLoading(true); setError("");
    try {
      const response = await fetch(`/api/decisions/${encodeURIComponent(activeSession.id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json", "X-Decision-View": "advisor", Authorization: `Bearer ${activeSession.token}` },
        body: JSON.stringify({ expectedRevision: activeSession.revision, patch }), signal: controller.signal,
      });
      const payload = await response.json();
      if (!response.ok || payload.session?.id !== activeSession.id || !Number.isInteger(payload.session?.revision) || !payload.advisor) {
        if ([404, 409, 410].includes(response.status)) setActiveSession(null);
        throw new Error(getReadableAdvisorError(response.status, payload));
      }
      acceptUpdate({ ...activeSession, revision: payload.session.revision, expiresAt: payload.session.expiresAt }, payload.advisor, startedAt);
    } catch (cause) {
      setError(controller.signal.aborted ? "已停止本次决策，保留上次收到的结果。" : cause instanceof Error ? cause.message : "需求更新失败");
    }
    finally { if (requestController.current === controller) requestController.current = null; setLoading(false); revealResult(); }
  };

  return (
    <section ref={panelRef} className={"advisor-panel" + (result ? " has-result" : "")}>
      {listFailed && needsDevices && <p role="alert">机型列表加载失败。<button type="button" className="reset" onClick={() => setListFailed(false)}>重新加载</button></p>}
      {!result && <form className="advisor-form" onSubmit={submit}>
        <p className="sr-only" aria-live="polite" aria-atomic="true">{statusText}</p>
        <fieldset disabled={loading} aria-busy={loading}>
          <div className="advisor-modes" role="group" aria-label="顾问任务">
            <button type="button" aria-pressed={!upgrade} onClick={() => { setMode(false); clearError(); }}>按需求选购</button>
            <button type="button" aria-pressed={upgrade} onClick={() => { setMode(true); clearError(); }}>评估换机</button>
          </div>
          {missing && <p role="status" className="text-sm">转入的资料已清除或不可用，请重新填写需求。</p>}
          {Boolean(task?.items.length) && <div className="advisor-items">
            <div><FieldLabel>对比候选</FieldLabel><button type="button" className="reset" onClick={clearTask}>清除转入资料</button></div>
            <ul>{items.map(item => <li key={item.id}>{itemLabel(item)}</li>)}</ul>
            <label><input type="checkbox" checked={onlySelected}
              onChange={event => setOnlySelected(event.target.checked)} /> 只在已选设备中比较</label>
          </div>}
          {onlySelected && !items.length && <p role="alert">请清除转入资料或返回对比页添加候选。</p>}
          <div className={"advisor-equipment" + (upgrade ? " with-current" : "")}>
            {upgrade && !devices.length && !listFailed && <p role="status">正在载入机型…</p>}
            {upgrade && devices.length > 0 && <CurrentDevice key={category} devices={devices} category={category} current={currentId} onChange={id => {
              clearError(); setCurrentId(id);
            }}/>}
            <label>
              <FieldLabel>设备类型</FieldLabel>
              <select className={formControlClassName} value={category}
                disabled={Boolean(task?.items.length)}
                onChange={event => { clearError(); setCategory(event.target.value as DeviceAdvisorCategory); setCurrentId(""); }}>
                <option value="all">全品类</option>
                {categories.map(item => <option key={item} value={item}>{categoryLabels[item]}</option>)}
              </select>
            </label>
          </div>
          <div className="advisor-prompt">
            <label htmlFor="advisor-intent">{upgrade ? "想改善哪些体验？" : "你想怎么用？"}</label>
            <textarea id="advisor-intent" aria-label="文本描述与补充" value={intent} maxLength={500}
              placeholder={upgrade ? "例如，想换一台更轻的手机，同时保留长焦" : "例如，常出差，需要轻便、续航长，偶尔剪视频"}
              onChange={event => changeIntent(event.target.value)}/>
            <div className="advisor-cases" role="group" aria-label="常用场景">
              {commonScenarios.map(item => <button key={item} type="button"
                disabled={selectedCases.length >= 8 && !selectedCases.includes(item)}
                aria-pressed={selectedCases.includes(item)} onClick={() => handleUseCaseSuggestion(item)}>{item}</button>)}
            </div>
          </div>

          {(Object.keys(filters).length > 0 || customCases.length > 0) && <div className="advisor-cases" role="group" aria-label="保留的筛选条件">
            {customCases.map(item => <button key={"scene:" + item} type="button" aria-label={"移除场景 " + item}
              onClick={() => handleUseCaseSuggestion(item)}>{item} ×</button>)}
            {Object.entries(filters).map(([key, value]) => {
              const label = snapshotLabels[key] + " " + snapshotValue(key, value);
              return <button key={key} type="button" aria-label={"移除" + label} onClick={() => {
                if (key === "minStorageGb" && typeof value === "number") {
                  setIntent(removeSearchStorage(intent, value));
                } else if (key === "minMemoryGb" && typeof value === "number") {
                  setIntent(removeSearchMemory(intent, value));
                }
                setFilters(current => Object.fromEntries(Object.entries(current).filter(([name]) => name !== key)));
              }}>{label} ×</button>;
            })}
          </div>}
          <div className="advisor-budget">
            <div><FieldLabel>预算区间</FieldLabel><output aria-live="polite">{budgetPreview}</output></div>
            <div className="relative h-8" role="group" aria-label="预算上下限">
              <div className="budget-track" aria-hidden="true">
                <span style={{ left: 100 * budgetMin / budgetScale + "%", right: 100 - 100 * budgetMax / budgetScale + "%" }}/>
              </div>
              <input className={"advisor-budget-range " + (budgetMin > 28500 ? "z-30" : "z-20")} type="range"
                min="0" max={budgetScale} step={budgetMin % 500 ? 1 : 500} value={budgetMin} aria-label="预算下限" aria-valuetext={budgetMin + " 元"}
                onChange={event => changeBudget("min", Number(event.target.value))}/>
              <input className="advisor-budget-range z-20" type="range" min="0" max={budgetScale} step={budgetMax % 500 ? 1 : 500}
                value={budgetMax} aria-label="预算上限" aria-valuetext={budgetMax + " 元"}
                onChange={event => changeBudget("max", Number(event.target.value))}/>
            </div>
          </div>
          <details className="advisor-options">
            <summary>更多偏好<span>{conditionPreferenceOptions.find(item => item.value === conditionPreference)?.label}
              {batteryPriority === "high" && " · 优先续航"}<Icon name="down" size={16}/></span></summary>
            <div>
              <SelectField label="成色偏好" value={conditionPreference} options={conditionPreferenceOptions}
                onChange={value => { clearError(); setConditionPreference(value); }}/>
              <SelectField label="续航优先级" value={batteryPriority} options={batteryPriorityOptions}
                onChange={value => { clearError(); setBatteryPriority(value); }}/>
              <label><FieldLabel>使用场景</FieldLabel>
                <input type="text" placeholder="用逗号分隔" maxLength={180} value={useCasesText}
                  onChange={event => { clearError(); setUseCasesText(event.target.value); }}/>
              </label>
            </div>
          </details>
          <AdvisorMemory input={formInput} label={deviceLabel} onApply={upgrade && !devices.length ? undefined : applyPreference}/>
          <div className="advisor-submit">
            {!task?.items.length && (task?.query || task?.currentId || task?.search) && <button type="button" className="reset" onClick={clearTask}>清除转入资料</button>}
            <button className="action-primary" type="submit" disabled={loading || (upgrade && (!currentId || !devices.length)) || (onlySelected && !items.length)} aria-busy={loading}>
              <Icon name="spark" size={18}/>{loading ? "生成中…" : upgrade ? "确认评估换机" : "生成推荐"}
            </button>
          </div>
        </fieldset>
      </form>}

      {result && <div className="advisor-receipt" tabIndex={-1}>
        <span>{historical ? "历史结果 · 只读快照" : reused ? "已复用上次推荐" : "当前会话结果"}</span>
        <div className="flex flex-wrap gap-4">
          {reused && <button type="button" className="reset" disabled={loading || closing} onClick={restartSnapshot}>重新生成</button>}
          {activeSession && <button type="button" className="reset" disabled={loading} onClick={() => document.getElementById("advisor-followup")?.focus()}>补充条件 ↓</button>}
          <button type="button" className="reset" disabled={loading || closing} onClick={editRequirements}>修改需求</button>
        </div>
      </div>}
      {loading && <div className="advisor-progress">
        <span role="status">{result ? "正在更新推荐" : upgrade ? "正在对照旧机和候选机型" : "正在核对预算和候选配置"}</span>
        <button type="button" className="reset" onClick={() => requestController.current?.abort()}>停止本次决策</button>
      </div>}
      <Suspense fallback={!loading && (result || error) ? <p role="status" className="advisor-loading">正在读取评估结果…</p> : null}>
        {(prepareResult || error || result) && <DeviceAdvisorResult error={loading ? "" : error} result={loading ? null : result} devices={deviceNames}
          onAdjust={activeSession && !closing ? patch => void applyAdvanced(patch) : undefined}
          onConfirmMarket={activeSession && !closing ? () => void applyAdvanced({ market: "CN" }) : undefined} />}
      </Suspense>
      {result && !loading && <section className="advisor-proof text-sm leading-6" aria-label="结果对应需求">
        {result.decision?.assessment && <details className="advisor-fold">
          <summary>完整换机评估</summary>
          <UpgradeExplanation result={{ ...result.decision.assessment, decision: result.decision }} label={deviceLabel} />
        </details>}
        {confirmedInput && <AdvisorMemory input={confirmedInput} label={deviceLabel}/>}
        <details className="advisor-snapshot"><summary>查看本次需求与条件</summary>
        <p>{historical ? "恢复的结果可按原条件重新开始。" : "继续调整与比较均基于下方已确认条件。"}
          {result.decision && ` 结果需求版本 ${result.decision.intentRevision}。`}</p>
        {confirmedInput ? <dl className="mt-2 space-y-1">{Object.entries(confirmedInput).filter(([, value]) => value !== undefined && value !== "" && (!Array.isArray(value) || value.length > 0)).map(([key, value]) =>
          <div key={key} className="break-words"><dt className="inline font-semibold">{snapshotLabels[key] ?? key}：</dt><dd className="inline">{key === "comparisonItems" ? confirmedInput.comparisonItems?.map(itemLabel).join("、") :
              key === "currentDeviceIds" ? confirmedInput.currentDeviceIds?.map(deviceLabel).join("、") :
              key === "onlySelected" ? value ? "是" : "否" : snapshotValue(key, value)}</dd></div>)}</dl>
          : <p>此旧结果未保存完整已确认条件，请重新填写需求。</p>}
        </details>
        <div className="mt-3 flex flex-wrap gap-2">
          {historical && confirmedInput && <button type="button" disabled={loading} className="rounded-lg border px-3 py-2 disabled:opacity-60" onClick={restartSnapshot}>按这些条件重新开始</button>}
          <button type="button" disabled={loading || closing} className="rounded-lg border px-3 py-2 disabled:opacity-60" onClick={clearTask}>{task?.items.length || task?.currentId || task?.query || task?.search ? "清除转入资料" : "重新填写需求"}</button>
        </div>
      </section>}

      {activeSession && <form className="border-t border-[var(--border-strong)] bg-[var(--surface-strong)] p-4 sm:p-5" onSubmit={continueSession}>
        {needsClarification && <p className="mb-3 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-3 text-sm leading-6 text-[#92400E]" role="status">{needsClarification}</p>}
        <label className="block">
          <FieldLabel>继续调整</FieldLabel>
          <textarea id="advisor-followup" className={textAreaClassName} value={followUp} onChange={event => { setFollowUp(event.target.value); setNeedsClarification(""); }}
            placeholder="例如，只看苹果，存储至少 256GB" maxLength={500} disabled={loading || closing} />
        </label>
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <button type="button" className="inline-flex h-9 items-center rounded-lg border border-[var(--border-strong)] px-3 text-sm text-[var(--text)] disabled:opacity-60"
            disabled={loading || closing} onClick={() => { void closeSession(activeSession, true); }}>{closing ? "结束中…" : "结束会话"}</button>
          <button type="submit" className="inline-flex h-9 items-center rounded-lg bg-[var(--primary)] px-3 text-sm font-medium text-[var(--on-primary)] disabled:opacity-60"
            disabled={loading || closing || !followUp.trim()}>{loading ? "更新中..." : "继续调整"}</button>
        </div>
      </form>}

      {activeSession && !loading && !closing && result?.decision && devices.length > 0 && <DecisionAdvancedPanel key={`advanced:${activeSession.id}:${activeSession.revision}`}
        session={activeSession} decision={result.decision} devices={devices} onApply={applyAdvanced} />}
      {activeSession && !loading && !closing && result?.decision && <DecisionResearchPanel key={`${activeSession.id}:${activeSession.revision}`}
        session={activeSession} sources={result.decision.sources} />}
    </section>
  );
}
