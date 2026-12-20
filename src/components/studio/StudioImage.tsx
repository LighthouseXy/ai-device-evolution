"use client";

import { useState } from "react";
import Image from "next/image";

// 原图加载前按品类保留图像区域，失败时只显示轮廓。
export function CatalogPhoto({ url, alt, original, className = "", category = "phone" }: {
  url?: string; alt: string; original?: string; className?: string; category?: string;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const [loaded, setLoaded] = useState("");
  const src = [url, original].find(value => value && !failed.includes(value));
  return <>
    {(!src || loaded !== src) && <span className={"photo-outline outline-" + category}
      role={src ? undefined : "img"} aria-hidden={src ? true : undefined} aria-label={src ? undefined : alt + " 暂无图片"}/>}
    {src && <Image className={className} src={src} width={440} height={440} alt={alt} unoptimized
      style={{ opacity: loaded === src ? 1 : 0 }} referrerPolicy="no-referrer"
      onLoad={() => setLoaded(src)} onError={() => setFailed(previous => [...previous, src])}/>}
  </>;
}

export function DuoPhoto({ eager = false }: { eager?: boolean }) {
  return <>
    <Image className="day-pair" src="/studio/duo.webp" width={1536} height={1024}
      alt="天蓝色 iPhone Air 与星宇橙色 iPhone 17 Pro 示意图" unoptimized loading={eager ? "eager" : "lazy"} fetchPriority={eager ? "high" : "auto"}/>
    <span className="night-pair" role="img" aria-label="天蓝色 iPhone Air 与星宇橙色 iPhone 17 Pro 示意图"/>
  </>;
}

const renders: Record<string, [string, number, number, number, number, string]> = {
  "iphone-air": ["models", 113, 33, 480, 829, "天蓝色"],
  "iphone-17-pro": ["models", 646, 65, 480, 798, "星宇橙色"],
  "iphone-17": ["models", 1180, 65, 480, 798, "鼠尾草绿色"],
  "iphone-14-pro": ["pro", 113, 33, 480, 829, "暗紫色"],
  "iphone-15-pro": ["pro", 646, 33, 480, 829, "原色钛金属"],
  "iphone-16-pro": ["pro", 1180, 33, 480, 829, "沙漠色钛金属"],
};

export function ModelPhoto({ device, color, className = "deviceTiny" }: {
  device: { id: string; model: string; image?: string; original?: string; category?: string }; color?: string; className?: string;
}) {
  const art = renders[device.id];
  if (art && (!color || color === art[5])) {
    const [file,x,y,w,h] = art;
    return <svg className={className} viewBox={[x,y,w,h].join(" ")} role="img" aria-label={device.model + " 示意图"}>
      <image href={"/studio/" + file + ".webp"} width={1774} height={887}/>
    </svg>;
  }
  return <CatalogPhoto url={device.image} original={device.original} category={device.category} alt={device.model} className={className + " external"}/>;
}
