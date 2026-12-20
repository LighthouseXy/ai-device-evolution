"use client";

import { useId, useMemo, useState } from "react";
import type { DeviceCategory } from "@/lib/device-categories";
import type { DeviceChoice } from "../DecisionAdvancedPanel";
import Icon from "./Icon";

const normalize = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[\s-]+/g, "");

export default function CurrentDevice({ devices, category, current, onChange }: {
  devices: (DeviceChoice & { category: DeviceCategory })[]; category: DeviceCategory | "all";
  current: string; onChange: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const id = useId();
  const options = useMemo(() => devices.filter(device => category === "all" || device.category === category)
    .map(device => ({ ...device, name: normalize(device.label), alias: normalize(device.id) })), [devices, category]);
  const selected = options.find(device => device.id === current);
  const term = normalize(query).replace(/^apple(?=i|mac|$)/, "苹果");
  const matches = open ? options.filter(device => device.name.includes(term) || device.alias.includes(term))
    .sort((a,b) => term ? a.name.length - b.name.length : 0).slice(0, 8) : [];
  function choose(device: DeviceChoice) {
    onChange(device.id);
    setQuery("");
    setIndex(0);
    setOpen(false);
  }
  return <div className="owned-device">
    <label htmlFor={id}>当前使用的设备</label>
    <div>
      <Icon name={selected ? "check" : "find"} size={17}/>
      <input type="search" id={id} role="combobox" data-device-id={selected?.id} aria-expanded={open} aria-controls={id + "-list"}
        aria-autocomplete="list" aria-activedescendant={matches[index] ? id + "-" + index : undefined}
        autoComplete="off" placeholder="搜索当前型号" value={selected?.label ?? query}
        onFocus={event => { event.target.select(); if (!selected) setOpen(true); }}
        onBlur={() => setOpen(false)} onClick={() => { if (!selected) setOpen(true); }}
        onChange={event => {
          if (current) onChange("");
          setQuery(event.target.value);
          setOpen(true);
          setIndex(0);
        }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") { event.preventDefault(); setOpen(false); }
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
            if (matches.length) {
              const next = (index + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
              setIndex(next);
              document.getElementById(id + "-" + next)?.scrollIntoView({ block: "nearest" });
            }
          }
          if (event.key === "Enter" && open) {
            event.preventDefault();
            if (matches[index]) choose(matches[index]);
          }
        }}/>
    </div>
    <ul className="device-matches" id={id + "-list"} role="listbox" aria-label="可选设备" hidden={!open}>
      {matches.map((device,i) => <li key={device.id} role="option" id={id + "-" + i} aria-selected={index === i}
        onMouseDown={event => event.preventDefault()} onClick={() => choose(device)}>{device.label}</li>)}
      {!matches.length && <li role="option" aria-selected={false} aria-disabled>没有匹配的机型</li>}
    </ul>
  </div>;
}
