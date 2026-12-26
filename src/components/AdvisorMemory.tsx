"use client";

import { useState, useSyncExternalStore } from "react";
import { advisorPreference, preferenceKey, readPreference, type AdvisorPreference } from "@/lib/advisor-memory";
import type { DeviceAdvisorInput } from "@/lib/device-advisor-types";
import { categoryLabels } from "@/lib/device-categories";
import { brandLabels } from "@/lib/catalog-order";
import { preferenceLabels } from "@/lib/decision-preferences";
import Icon from "./studio/Icon";

const changed = "advisor-preference-change";
function subscribe(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener(changed, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(changed, listener);
  };
}

function describe(p: AdvisorPreference, label: (id: string) => string) {
  const f = p.filters;
  return [
    p.currentId && label(p.currentId),
    p.budgetMin ? `¥${p.budgetMin}–${p.budgetMax}` : `¥${p.budgetMax} 以内`,
    { new_only: "全新", used_ok: "接受二手", refurbished_ok: "接受翻新" }[p.conditionPreference],
    p.batteryPriority === "high" && "优先续航", ...p.scenarios,
    f.minStorageGb && `${f.minStorageGb}GB 存储起`, f.minMemoryGb && `${f.minMemoryGb}GB 内存起`,
    f.maxWeightGrams && `${f.maxWeightGrams}g 以内`,
    f.performancePreference && f.performancePreference !== "balanced" && preferenceLabels[f.performancePreference] + "优先",
    f.interfaceNeed && f.interfaceNeed !== "any" && f.interfaceNeed,
    f.requiredBrands?.map(item => brandLabels[item]).join("、"),
    f.excludedBrands && "排除" + f.excludedBrands.map(item => brandLabels[item]).join("、"),
  ].filter(Boolean).join(" · ");
}

type Props = {
  input: DeviceAdvisorInput;
  label: (id: string) => string;
  onApply?: (preference: AdvisorPreference) => void;
};

export default function AdvisorMemory({ input, ...props }: Props) {
  const preference = advisorPreference(input);
  if (!preference) return null;
  const storageKey = preferenceKey(preference.category, preference.upgrade);
  return <MemoryRow key={storageKey} storageKey={storageKey} current={preference} {...props} />;
}

function MemoryRow({ storageKey, current, label, onApply }: Omit<Props, "input"> & {
  storageKey: string; current: AdvisorPreference;
}) {
  const raw = useSyncExternalStore(subscribe, () => {
    try { return localStorage.getItem(storageKey) ?? ""; } catch { return ""; }
  }, () => "");
  const saved = readPreference(raw, storageKey);
  const next = JSON.stringify(current);
  const [notice, setNotice] = useState("");
  const title = (current.category === "all" ? "全品类" : categoryLabels[current.category]) + (current.upgrade ? "换机" : "选购");
  function store(clear: boolean) {
    try {
      if (clear) localStorage.removeItem(storageKey);
      else {
        if (!readPreference(next, storageKey)) throw Error();
        localStorage.setItem(storageKey, next);
      }
      window.dispatchEvent(new Event(changed));
      setNotice(clear ? "已清除本机偏好，保留本次填写。" : "已保存到此浏览器。");
    } catch { setNotice("无法更改本机偏好，请检查浏览器存储权限。"); }
  }
  return <div className="advisor-memory">
    <details>
      <summary>{saved ? `已记住${title} · ¥${saved.budgetMax} 上限` : "本机偏好"}<Icon name="down" size={14}/></summary>
      {saved && <p>{describe(saved, label)}</p>}
      {next !== raw && <p>本次{title} · {describe(current, label)}</p>}
      <p>只在此浏览器保存以上偏好。描述和追问留在本次任务中。</p>
      {saved && <button type="button" className="reset" onClick={() => store(true)}>清除记忆</button>}
    </details>
    <div>
      {saved && onApply && next !== raw && <button className="reset" type="button" onClick={() => {
        onApply(saved); setNotice("已套用，请核对本次条件。");
      }}>套用偏好</button>}
      {next !== raw && <button className="reset" type="button" onClick={() => store(false)}>{saved ? "更新偏好" : "记住偏好"}</button>}
    </div>
    <span role="status">{notice}</span>
  </div>;
}
