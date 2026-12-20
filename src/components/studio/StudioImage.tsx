"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";

// 首批图片直接加载。快速滑过时取消还没发出的请求，停留的卡片再取原图。
let observer: IntersectionObserver | undefined;
const onVisibility = new WeakMap<Element, (visible: boolean) => void>();
function observePhoto(element: Element, show: () => void) {
  if (!("IntersectionObserver" in window)) { show(); return; }
  observer ??= new IntersectionObserver(entries => {
    for (const entry of entries) {
      onVisibility.get(entry.target)?.(entry.isIntersecting && entry.intersectionRatio >= .2);
    }
  }, { threshold: .2 });
  let timer: number | undefined;
  function schedule() {
    const start = window.scrollY;
    timer = window.setTimeout(() => {
      // 连续甩动时只检查仍在视口内的卡片，不订阅每次滚动事件。
      if (Math.abs(window.scrollY - start) > 150) schedule();
      else show();
    }, 120);
  }
  onVisibility.set(element, visible => {
    window.clearTimeout(timer);
    if (visible) schedule();
  });
  observer.observe(element);
  return () => {
    window.clearTimeout(timer);
    observer?.unobserve(element);
    onVisibility.delete(element);
  };
}

export function LibraryPhoto({ image, category, alt, priority }: {
  image?: { url: string; previewFocus?: "top" }; category: string; alt: string; priority: boolean;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (priority || near || !box.current) return;
    return observePhoto(box.current, () => setNear(true));
  }, [priority, near]);
  return <span ref={box} className="lib-photo">
    {priority || near ? <CatalogPhoto url={image?.url} category={category} alt={alt}
      className={image?.previewFocus === "top" ? "crop" : ""} eager={priority}/>
    : <span className={"photo-outline outline-" + category} aria-hidden="true"/>}
  </span>;
}

// 原图加载前按品类保留图像区域，失败时只显示轮廓。
export function CatalogPhoto({ url, alt, original, className = "", category = "phone", eager = false }: {
  url?: string; alt: string; original?: string; className?: string; category?: string; eager?: boolean;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const [loaded, setLoaded] = useState("");
  const src = [url, original].find(value => value && !failed.includes(value));
  return <>
    {(!src || loaded !== src) && <span className={"photo-outline outline-" + category}
      role={src ? undefined : "img"} aria-hidden={src ? true : undefined} aria-label={src ? undefined : alt + " 暂无图片"}/>}
    {src && <Image className={className} src={src} width={440} height={440} alt={alt} unoptimized loading={eager ? "eager" : "lazy"} decoding="async"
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
