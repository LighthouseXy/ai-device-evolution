"use client";

import { useId, useRef, useState } from "react";
import Icon from "./Icon";

const yuan = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });

function parseCents(raw: string) {
  const value = raw.trim().normalize("NFKC");
  if (!value) return null;
  const match = value.match(/^¥?\s*(\d{1,9}|\d{1,3}(?:,\d{3}){1,2})(?:\.(\d{1,2}))?\s*元?$/);
  if (!match) return undefined;
  return Number(match[1].replaceAll(",", "")) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

type Props = { model: string; heading?: string };

function PriceInputs({ model, heading }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [price, setPrice] = useState("");
  const [budget, setBudget] = useState("");
  const first = useRef<HTMLInputElement>(null);
  const feedback = useId();
  const cost = parseCents(price);
  const limit = parseCents(budget);
  const invalid = cost === undefined || limit === undefined;
  const diff = cost != null && limit != null ? limit - cost : null;
  const message = invalid ? "请输入 0 至 999,999,999.99 元，最多两位小数"
    : diff === null ? "" : diff === 0 ? "刚好符合预算"
    : (diff > 0 ? "预算还剩 " : "超出预算 ") + yuan.format(Math.abs(diff) / 100) + " 元";

  return <div className="price-check">
    <div className="price-check-title">
      {heading && <h3>{heading}</h3>}
      <button type="button" className="price-check-toggle" aria-expanded={expanded} aria-controls={feedback + "-fields"}
        onClick={() => setExpanded(current => !current)}>用到手价试算<Icon name="down" size={14}/></button>
    </div>
    <div id={feedback + "-fields"} hidden={!expanded}>
    <div role="group" aria-label={model + " 到手价试算"} className="price-check-fields">
      <label>我的到手价
        <input ref={first} type="text" inputMode="decimal" autoComplete="off" placeholder="元"
          aria-invalid={cost === undefined} aria-describedby={feedback}
          value={price} onChange={event => setPrice(event.target.value)}/>
      </label>
      <label>预算上限
        <input type="text" inputMode="decimal" autoComplete="off" placeholder="元"
          aria-invalid={limit === undefined} aria-describedby={feedback}
          value={budget} onChange={event => setBudget(event.target.value)}/>
      </label>
    </div>
    <div className="price-check-result">
      <output id={feedback} aria-live="polite" aria-atomic="true" data-warning={invalid || (diff !== null && diff < 0)}>{message}</output>
      <button type="button" disabled={!price && !budget} onClick={() => {
        setPrice("");
        setBudget("");
        first.current?.focus();
      }}>清除</button>
    </div>
    </div>
  </div>;
}

export default function PriceCheck(props: Props) {
  return <PriceInputs key={props.model} {...props}/>;
}
