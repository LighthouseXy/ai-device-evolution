"use client";

import Link from "next/link";
import { useState } from "react";
import Icon, { Brand } from "@/components/studio/Icon";
import Dialog from "@/components/studio/Dialog";

export default function SiteFooter() {
  const [open, setOpen] = useState(false);
  return <div className="studio chrome"><footer><div className="bound">
    <Link href="/" prefetch={false} aria-label="返回首页"><Brand/></Link>
    <div className="footnav">
      <button type="button" onClick={() => setOpen(true)}>资料来源</button>
      <a href="https://github.com/LighthouseXy/ai-device-evolution/issues/new" target="_blank" rel="noreferrer">意见反馈</a>
      <a href="#page-top" className="toTop">返回顶部 <Icon name="up" size={16}/></a>
    </div>
  </div></footer>
  {open && <Dialog title="资料来源" onClose={() => setOpen(false)}>
    <div className="source-note">
      <p>设备规格优先采用厂商公布的技术资料。中国大陆和国际市场的版本可能有差异，各机型的资料和图片来源可在详情页查看。</p>
      <p>首发价按发售地区与配置列示。历史报价附有采集日期，购买前请向商家核对价格与库存。</p>
      <p>精选对比使用 AI 绘制的机型示意图，配色与细节以官方产品图为准。</p>
      <Link onClick={() => setOpen(false)} href="/devices">查看设备库 <Icon name="go" size={17}/></Link>
    </div>
  </Dialog>}</div>;
}
