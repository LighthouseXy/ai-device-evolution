import type { Metadata } from "next";
import "./globals.css";
import "@/components/studio/base.css";
import "@/components/studio/interior.css";
import "@/components/studio/smart-search.css";
import "@/components/studio/price-check.css";
import SiteFooter from "@/components/layout/SiteFooter";
import SiteNav from "@/components/layout/SiteNav";

export const metadata: Metadata = {
  title: "数码观察站｜电子设备代际演进分析平台",
  description: "聚焦多品牌电子设备代际演进、规格对比与 AI 辅助分析。",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: 'try{if(localStorage.getItem("observation-theme")==="dark")document.documentElement.dataset.theme="dark"}catch{}' }}/>
      </head>
      <body className="min-h-full">
        <div className="site-shell">
          <SiteNav />
          {children}
          <SiteFooter />
        </div>
      </body>
    </html>
  );
}
