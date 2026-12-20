import { Suspense } from "react";
import DeviceAdvisorPanel from "@/components/DeviceAdvisorPanel";
import { categoryNames } from "@/lib/devices-db";

export const metadata = { title: "AI 顾问｜数码观察站" };

export default function AdvisorPage() {
  return <main className="site-main studio inside advisor-view">
    <div className="bound">
      <div className="inside-title"><h1>AI 顾问</h1></div>
      <Suspense fallback={<p className="advisor-loading" role="status">正在读取顾问需求…</p>}>
        <DeviceAdvisorPanel initialCategory="phone" categories={categoryNames}/>
      </Suspense>
    </div>
  </main>;
}
