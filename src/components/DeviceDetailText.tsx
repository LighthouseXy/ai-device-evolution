"use client";
import { useId, useState } from "react";
import { detailTextItems } from "@/lib/device-detail-text";

export default function DeviceDetailText({ value, fieldKey, preserveLines = false }: { value: string; fieldKey?: string; preserveLines?: boolean }) {
  const [expanded, setExpanded] = useState(false), id = useId();
  const items = preserveLines ? value.split("\n").filter(Boolean) : detailTextItems(value, fieldKey);
  const visible = expanded ? items : items.slice(0, 6);
  const introduction = items.length > 1 && /[:：]$/.test(items[0]);
  return <div className="device-spec-description">
    <div id={id}>{!preserveLines && introduction && <p>{items[0]}</p>}{preserveLines ? visible.map((item, index) => <p key={index}>{item}</p>) : items.length > 1 ? <ul>{(introduction ? visible.slice(1) : visible).map((item, index) => <li key={index}>{item}</li>)}</ul> : visible.map((item, index) => <p key={index}>{item}</p>)}</div>
    {items.length > 6 && <button type="button" aria-expanded={expanded} aria-controls={id} style={{ minHeight: 44 }} onClick={() => setExpanded(!expanded)}>{expanded ? "收起" : `展开全部${items.length}项`}</button>}
  </div>;
}
