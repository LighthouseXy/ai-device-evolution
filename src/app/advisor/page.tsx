import { Suspense } from "react";
import DeviceAdvisorPanel from "@/components/DeviceAdvisorPanel";
import { categoryNames, catalogDevicesFlat } from "@/lib/devices-db";
import { brandLabels } from "@/lib/catalog-order";

export const metadata = { title: "AI 顾问｜数码观察站" };

// 用一份紧凑索引传递机型，换机和读取结果时再展开。
const deviceIndex = JSON.stringify(catalogDevicesFlat.map(({ id, category, brand, model }) => {
  const name = brandLabels[brand] ?? brand;
  const label = model.toLowerCase().startsWith(brand.toLowerCase()) || model.startsWith(name) ? model : name + " " + model;
  return [id, category, label];
}));

export default function AdvisorPage() {
  return <main className="site-main studio inside advisor-view">
    <div className="bound">
      <div className="inside-title"><h1>AI 顾问</h1></div>
      <Suspense fallback={<p className="advisor-loading" role="status">正在读取顾问需求…</p>}>
        <DeviceAdvisorPanel initialCategory="phone" categories={categoryNames} deviceIndex={deviceIndex}/>
      </Suspense>
    </div>
  </main>;
}
