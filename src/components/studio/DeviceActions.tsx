"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { prepareAdvisorHandoff } from "@/lib/advisor-handoff";
import type { DeviceCategory } from "@/lib/device-categories";
import { getRememberedPage } from "@/lib/page-navigation";
import { useComparisonList } from "@/lib/use-comparison-list";
import Icon from "./Icon";

export function CatalogBack() {
  const router = useRouter();
  return <Link className="backlink" href="/devices" prefetch={false} onNavigate={event => {
    event.preventDefault();
    router.push(getRememberedPage("/devices"));
  }}><Icon name="back" size={17}/>设备库</Link>;
}

export function DeviceActions({ id, model, category }: { id: string; model: string; category: DeviceCategory }) {
  const list = useComparisonList(category);
  const added = list.contains(category, id);
  const router = useRouter();
  const full = !added && list.full(category);
  // 表单操作会保留脚本加载期间的首次点击，旧机信息仍只在本标签页传递。
  function apply(data: FormData) {
    if (data.get("choice") === "upgrade") {
      router.push(prepareAdvisorHandoff({
        intent: "upgrade", category, currentId: id, items: [], onlySelected: false, query: "",
      }));
    } else if (data.get("choice") === "compare") list.toggle(category, { id, model });
  }
  return <form className="device-actions" action={apply}>
    <button className={added ? "action-quiet" : "action-primary"} type="submit" name="choice" value="compare"
      disabled={full} aria-pressed={added}>
      <Icon name={added ? "check" : "plus"} size={18}/>{added ? "移出对比" : full ? "清单已满" : "加入对比"}
    </button>
    <button className="action-quiet" type="submit" name="choice" value="upgrade">
      <Icon name="swap" size={17}/>我在用这款</button>
    {list.devices.length > 0 && <Link href={list.href} className="backlink" prefetch={false}>
      {list.devices.length === 1 ? "再选一台" : "对比 " + list.devices.length + " 台"}<Icon name="go" size={17}/>
    </Link>}
  </form>;
}
