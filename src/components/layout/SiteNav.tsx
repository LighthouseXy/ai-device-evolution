"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { getRememberedPage, rememberCurrentPage } from "@/lib/page-navigation";
import Icon, { Brand } from "@/components/studio/Icon";
import Dialog from "@/components/studio/Dialog";

const links = [
  { href: "/devices", label: "设备库" },
  { href: "/compare", label: "产品对比" },
  { href: "/trends", label: "趋势观察" },
  { href: "/advisor", label: "AI 顾问" },
];

export default function SiteNav() {
  const pathname = usePathname();
  const router = useRouter();
  const [panel, setPanel] = useState<"menu" | "search" | null>(null);
  const close = () => setPanel(null);
  useEffect(() => {
    rememberCurrentPage();
    function shortcut(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== "k" || !(event.ctrlKey || event.metaKey) || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      const search = document.querySelector<HTMLInputElement>("#home-search");
      if (search) { search.focus(); search.select(); }
      else setPanel("search");
    }
    document.addEventListener("keydown", shortcut);
    document.addEventListener("click", rememberCurrentPage, true);
    window.addEventListener("pagehide", rememberCurrentPage);
    return () => {
      document.removeEventListener("keydown", shortcut);
      document.removeEventListener("click", rememberCurrentPage, true);
      window.removeEventListener("pagehide", rememberCurrentPage);
    };
  }, [pathname]);
  const items = links.map(link => {
    const active = pathname === link.href || pathname.startsWith(link.href + "/");
    return <Link key={link.href} href={link.href} className={active ? "current" : ""}
      aria-current={active ? "page" : undefined} onNavigate={event => {
        event.preventDefault();
        close();
        rememberCurrentPage();
        const href = getRememberedPage(link.href);
        if (window.location.pathname + window.location.search !== href) router.push(href);
        else window.scrollTo({ top: 0 });
      }}>{link.label}</Link>;
  });
  return <div className="studio chrome" id="page-top">
    <header><div className="bound">
      <Link href="/" aria-label="返回首页"><Brand /></Link>
      <nav aria-label="主导航">{items}</nav>
      <div className="controls">
        {pathname !== "/" && <button type="button" className="nav-search" aria-label="搜索设备" onClick={() => setPanel("search")}><Icon name="find" size={21}/></button>}
        <button type="button" aria-label="切换明暗主题" onClick={() => {
          const html = document.documentElement;
          html.dataset.theme = html.dataset.theme === "dark" ? "light" : "dark";
          try { localStorage.setItem("observation-theme", html.dataset.theme); } catch { /* 当前页面仍可切换。 */ }
        }}><Icon name="moon" size={21}/><Icon name="day" size={21}/></button>
        <button type="button" className="open-menu" aria-label="打开菜单" onClick={() => setPanel("menu")}><Icon name="menu" size={23} stroke={1.8}/></button>
      </div>
    </div></header>
    {panel && <Dialog title={panel === "menu" ? "数码观察站" : "搜索设备"} onClose={close}>
      <form action="/devices" method="get" role="search" onSubmit={event => {
        event.preventDefault();
        const q = String(new FormData(event.currentTarget).get("q") ?? "").trim();
        const href = "/devices" + (q ? "?" + new URLSearchParams({ q }) : "");
        close();
        if (pathname === "/devices") window.history.pushState(null, "", href);
        else router.push(href);
      }}>
        <input name="q" type="search" placeholder="搜索型号、品牌或系列" aria-label="搜索设备" data-focus={panel === "search" ? "" : undefined} />
        <button type="submit" aria-label="提交搜索"><Icon name="go"/></button>
      </form>
      {panel === "menu" && <div className="menu-list">{items}</div>}
    </Dialog>}
  </div>;
}
