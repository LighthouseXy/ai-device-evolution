"use client";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { prepareAdvisorHandoff } from "@/lib/advisor-handoff";
import type { DeviceCategory } from "@/lib/device-categories";
import { buildSearch, type SearchAction, type SearchResult } from "@/lib/search-actions";
import { useSessionState } from "@/lib/use-session-state";
import Icon from "./Icon";

type Search = ReturnType<typeof buildSearch>;
let cached: Search | undefined;
let loading: Promise<Search> | undefined;
let retryAt = 0;
const offline = buildSearch({ items: [], groups: [] });

function loadIndex() {
  if (Date.now() < retryAt) return Promise.resolve(offline);
  loading ??= fetch("/api/search-index", { signal: AbortSignal.timeout(6000) })
    .then(async response => {
      if (!response.ok) throw new Error("搜索索引暂时不可用");
      cached = buildSearch(await response.json());
      return cached;
    }).catch(() => {
      loading = undefined;
      retryAt = Date.now() + 30_000;
      return offline;
    });
  return loading;
}

const symbols = { device: "box", compare: "change", advisor: "spark", catalog: "find", trend: "chart" } as const;

type Props = {
  placement: "home" | "library" | "dialog";
  category?: DeviceCategory;
  initial?: string;
  onCatalog?: (query: string) => void;
  onClose?: () => void;
  focus?: boolean;
};

export default function SmartSearch({ placement, category, initial = "", onCatalog, onClose, focus }: Props) {
  const router = useRouter();
  const home = placement === "home";
  const library = placement === "library";
  const listId = useId();
  const [saved, save] = useSessionState("search:home", "", { persist: false });
  const [draft, setDraft] = useState<string>();
  const value = draft ?? (home ? saved : initial);
  const input = useRef<HTMLInputElement>(null);
  const revision = useRef(0);
  const composing = useRef(false);
  const [options, setOptions] = useState<SearchResult>();
  const [active, setActive] = useState(-1);
  const [pending, setPending] = useState(false);
  const open = Boolean(options?.actions.length);
  const id = home ? "home-search" : library ? "catalog-search" : "nav-search";

  function dismiss() {
    revision.current++;
    setOptions(undefined);
    setActive(-1);
    setPending(false);
  }

  function navigate(action: SearchAction | undefined, query: string) {
    dismiss();
    if (home) save(query);
    input.current?.blur();
    onClose?.();
    if (action && "task" in action) router.push(prepareAdvisorHandoff(action.task));
    else if (action && "href" in action) {
      const target = new URL(action.href, window.location.href);
      if (target.hash && target.pathname === location.pathname && target.search === location.search) {
        if (target.hash === location.hash) document.getElementById(target.hash.slice(1))?.scrollIntoView();
        else window.location.hash = target.hash;
      } else router.push(action.href);
    }
    else if (onCatalog) onCatalog(query);
    else router.push(query ? "/devices?" + new URLSearchParams({ q: query }) : "/devices");
  }

  async function update(raw: string, submit = false) {
    const query = raw.trim();
    const token = ++revision.current;
    setActive(-1);
    if (!query) {
      setOptions(undefined);
      setPending(false);
      if (submit) navigate(undefined, "");
      return;
    }
    if (!cached) {
      setOptions(undefined);
      setPending(submit);
    }
    const search = cached ?? await loadIndex();
    if (token !== revision.current || !input.current) return;
    setPending(false);
    const result = search(query, category);
    const catalog = result.actions.find(action => "catalog" in action);
    if (submit && !result.choose) {
      navigate(catalog ?? result.actions[0], query);
      return;
    }
    if (submit && result.choose) input.current.focus();
    setOptions(result);
  }

  return <div className={"smart-search search-" + placement} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) dismiss();
  }}>
    <form className={home ? "searchbox" : library ? "lib-search" : undefined} action="/devices" role="search"
      onSubmit={event => {
        event.preventDefault();
        if (composing.current) return;
        const picked = options?.actions[active];
        const raw = input.current?.value ?? value;
        if (picked) navigate(picked, raw.trim());
        else void update(raw, true);
      }}>
      {(home || library) && <Icon name="find" size={home ? 25 : 19} stroke={home ? 1.85 : 1.8}/>}
      <input id={id} type="search" name="q" role="combobox" aria-expanded={open}
        aria-controls={open ? listId : undefined} aria-autocomplete="list" autoComplete="off"
        aria-activedescendant={open && active >= 0 ? listId + "-" + active : undefined}
        data-focus={focus ? "" : undefined} value={value} maxLength={240}
        className={home ? "hint" : undefined} enterKeyHint="search"
        placeholder={home ? "搜索型号、对比或选购需求" : "搜索型号或需求"}
        aria-label={placement === "dialog" ? "搜索设备" : "搜索型号、品牌或系列"}
        ref={input}
        onFocus={event => {
          void loadIndex();
          if (event.currentTarget.value) void update(event.currentTarget.value);
        }}
        onCompositionStart={() => { composing.current = true; dismiss(); }}
        onCompositionEnd={event => { composing.current = false; void update(event.currentTarget.value); }}
        onChange={event => {
          const raw = event.target.value;
          setDraft(raw);
          if (composing.current) return;
          if (!raw && home) save("");
          if (!raw && initial && library) onCatalog?.("");
          void update(raw);
        }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || composing.current || !open || !options) return;
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            dismiss();
          } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            const count = options.actions.length;
            const next = event.key === "ArrowDown" ? (active + 1) % count : (active < 1 ? count : active) - 1;
            setActive(next);
            document.getElementById(listId + "-" + next)?.scrollIntoView({ block: "nearest" });
          }
        }}/>
      {home && <kbd className="shortcut">⌘ K</kbd>}
      <button type="submit" aria-label={placement === "dialog" ? "提交搜索" : "搜索设备"}
        className={home ? "enter" : undefined} aria-busy={pending}>
        <Icon name="go" size={home ? 23 : 19} stroke={1.9}/>
      </button>
    </form>
    {pending && <div className="smart-panel smart-wait" role="status">正在查找…</div>}
    {open && options && <div className="smart-panel">
      {options.hint && <p role="status">{options.hint}</p>}
      <div id={listId} role="listbox" aria-label="搜索建议">
        {options.actions.map((action, index) =>
          <div key={index} id={listId + "-" + index} role="option" aria-selected={index === active}
            onMouseDown={event => event.preventDefault()} onClick={() => navigate(action, value.trim())}>
            <Icon name={symbols[action.type]} size={17}/>
            <span>{action.label}</span><small>{action.detail}</small>
          </div>)}
      </div>
    </div>}
  </div>;
}
