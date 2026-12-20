import Link from "next/link";
import { getCatalogDevice, type DeviceCategory } from "@/lib/devices-db";
import { getDeviceImage, getDeviceRenderableImage } from "@/lib/device-images";
import primaryImages from "@/data/device-images.json";
import { getDeviceDisplayGallery } from "@/lib/device-display-images";
import { cachedDeviceImageUrl } from "@/lib/device-image-byte-cache";
import { deviceCategories } from "@/lib/device-categories";
import HomeExplorer, { type GalleryItem } from "@/components/studio/HomeExplorer";
import Icon from "@/components/studio/Icon";
import "@/components/studio/home.css";

export const metadata = {
  description: "搜索中国大陆和国际市场的手机、平板、笔记本、手表与手环，比较规格、版本、价格和历代变化。",
};

const selections: Record<DeviceCategory, string[]> = {
  phone: ["samsung-galaxy-s26-2026", "honor-magic8-pro-2025", "google-pixel-10-pro-2025", "sony-xperia-1-vii-2025"],
  tablet: ["ipad-air-m4-2025", "xiaomi-pad-8-2025", "huawei-matepad-pro-12-2026", "vivo-pad6-pro-2026"],
  laptop: ["macbook-air-13-m5-2026", "xiaomi-book-pro-14-2026", "huawei-matebook-14-harmonyos-2026", "macbook-neo-13-2026"],
  watch: ["apple-watch-series-12-2026", "xiaomi-watch-s5-2026", "samsung-galaxy-watch9-40-2026", "huawei-watch-fit-5-2026"],
  band: ["xiaomi-band-11-2026", "honor-band-11-2026", "huawei-band-11-2026", "xiaomi-band-10-pro-2026"],
};
const featuredColors: Record<string, string> = { "google-pixel-10-pro-2025": "薄雾绿", "sony-xperia-1-vii-2025": "Moss Green" };
const gallery: GalleryItem[] = deviceCategories.flatMap(category => selections[category].flatMap(id => {
  const device = getCatalogDevice(id);
  if (!device) return [];
  const color = featuredColors[id];
  const back = id === "honor-magic8-pro-2025" ? getDeviceRenderableImage(id, primaryImages[id]) : undefined;
  const photo = back || (color && getDeviceDisplayGallery(device.id)?.colors.find(option => option.name === color)?.image) || getDeviceImage(device.id);
  return [{
    category, id: device.id, name: device.model.replace(/^(Google|Sony|Samsung) /, ""),
    style: category === "phone" ? id.split("-")[0] : "whole",
    size: device.screenSize, weight: device.weight, year: device.releaseYear,
    url: photo && cachedDeviceImageUrl(photo), original: photo?.originalUrl ?? photo?.url,
  }];
}));

const features = ["iphone-air", "iphone-17-pro", "iphone-17", "iphone-16-pro", "iphone-15-pro"].map(id => {
  const device = getCatalogDevice(id)!;
  return { id, model: device.model, weight: device.weight!, size: device.screenSize!,
    thickness: parseFloat(String(device.specs?.dimensions).split(" x ")[2]) };
});

const timeline = ["xiaomi-12-2021","xiaomi-13-2022","xiaomi-14-2023","xiaomi-15-2024","xiaomi-17-2025"].map(id => {
  const device = getCatalogDevice(id)!;
  return { id, label: device.model.replace(/^小米\s*/, "小米 "), year: device.releaseYear,
    capacity: Number(device.specs?.batteryCapacity), series: device.comparisonGroupId };
});
const trendHref = "/trends?" + new URLSearchParams({ brand: "Xiaomi", category: "phone", series: timeline[0].series, metric: "battery" });

function BatteryChart({ compact = false }: { compact?: boolean }) {
  const width = compact ? 322 : 672, height = compact ? 173 : 190, inset = compact ? 27 : 42;
  const baseline = compact ? 103 : 122, top = compact ? 30 : 31;
  const min = Math.min(...timeline.map(item => item.capacity)), max = Math.max(...timeline.map(item => item.capacity));
  const points = timeline.map((item, index) => ({ ...item,
    x: inset + index * (width - 2 * inset) / (timeline.length - 1),
    y: Math.round(baseline - (item.capacity - min) / Math.max(max - min, 1) * (baseline - top)),
  }));
  const line = points.map(({ x, y }, index) => (index ? "L" : "M") + x + " " + y).join(" ");
  const color = "battery-fill-" + (compact ? "small" : "large");
  return <svg className={"graphic " + (compact ? "compact" : "wide")} viewBox={`0 0 ${width} ${height}`} aria-label="电池容量变化，点击机型查看详情">
    <defs><linearGradient id={color} x1="0" x2="0" y1="0" y2="1">
      <stop offset="0" stopColor="#689582" stopOpacity=".22"/><stop offset="1" stopColor="#689582" stopOpacity=".01"/>
    </linearGradient></defs>
    {points.map(({ x }) => <path key={x} d={`M${x} 31 V${baseline + 14}`} stroke="#cbd5cf" strokeDasharray="2 4" strokeWidth=".8"/>)}
    <path d={line + ` L${width - inset} ${baseline + 14}H${inset} Z`} fill={`url(#${color})`}/>
    <path d={line} fill="none" stroke="var(--green)" strokeLinejoin="round" strokeWidth={compact ? 2.2 : 2.8}/>
    {points.map(({ id, x, y, label, capacity, year }, index) => {
      const last = index === points.length - 1;
      return <a href={"/devices/" + id} key={id} aria-label={label + "，" + capacity + " mAh"}>
        <g transform={`translate(${x},0)`} textAnchor="middle">
          <rect x={-inset} y={0} width={2*inset} height={height} fill="transparent"/>
          {last && <circle cy={y} r={9} fill="#1c7669" opacity=".13"/>}
          <circle cy={y} r={last ? 4.8 : 3.8} fill={last ? "var(--green)" : "var(--paper)"} stroke="var(--green)" strokeWidth={2}/>
          <text y={y - (compact ? 14 : 15)} fontWeight={last ? 700 : 550} fontSize={compact ? 12 : 15} fill={last ? "var(--green)" : "currentColor"}>{capacity.toLocaleString("en-US")}</text>
          <text y={baseline + 36} fontSize={compact ? 11.5 : 14} fontWeight={500} fill="currentColor">{label}</text>
          <text y={baseline + 56} fontSize={compact ? 10 : 12} fill="var(--sub)">{year}</text>
        </g>
      </a>;
    })}
  </svg>;
}

export default function Home() {
  const first = timeline[0], last = timeline[timeline.length - 1];
  const delta = last.capacity - first.capacity;
  return <main className="site-main studio studio-home">
    <div className="bound">
      <h1 className="sr">数码观察站</h1>
      <HomeExplorer gallery={gallery} features={features}/>
      <section className="trends">
        <div className="sectionline">
          <h2>趋势观察</h2>
          <Link prefetch={false} className="all" href="/trends">全部趋势<Icon name="cUp" size={16}/></Link>
        </div>
        <div className="trendbox">
          <Link prefetch={false} className="trendcopy" href={trendHref}>
            <span className="trendseries">小米数字系列</span><h3>电池容量</h3>
            <div className="delta">{delta > 0 && "+"}{delta.toLocaleString("en-US")} <span>mAh</span></div>
            <span className="range">{first.label} 至{last.label}</span>
          </Link>
          <div className="graph"><BatteryChart/><BatteryChart compact/></div>
        </div>
      </section>
    </div>
  </main>;
}
