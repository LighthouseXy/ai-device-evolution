import Link from "next/link";
import HomeExplorer from "@/components/studio/HomeExplorer";
import { catalogDevicesFlat } from "@/lib/devices-db";
import { deviceCategories } from "@/lib/device-categories";
import "@/components/studio/home.css";

export const metadata = { title: "合成设备演示" };

export default function DemoHome() {
  const gallery = deviceCategories.flatMap(category => catalogDevicesFlat
    .filter(device => device.category === category)
    .sort((a, b) => b.releaseYear - a.releaseYear).slice(0, 4)
    .map(device => ({
      category, id: device.id, name: device.model, style: "whole",
      size: device.screenSize, weight: device.weight, year: device.releaseYear,
    })));
  return <main className="site-main studio studio-home">
    <div className="bound">
      <h1>合成设备演示</h1>
      <HomeExplorer gallery={gallery} features={[]}/>
      <section className="trends">
        <Link className="all" href="/compare?mode=same&series=example.phone.standard">对比 Example Phone 三代机型</Link>
        <Link className="all" href="/trends?series=example.phone.standard">查看首发价趋势</Link>
      </section>
    </div>
  </main>;
}
