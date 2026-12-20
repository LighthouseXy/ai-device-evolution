import { Suspense } from "react";
import DeviceAdvisorPanel from "@/components/DeviceAdvisorPanel";
import PageHeader from "@/components/layout/PageHeader";
import TickDivider from "@/components/layout/TickDivider";
import { categoryNames, catalogDevicesFlat } from "@/lib/devices-db";

export default function AdvisorPage() {
  return (
    <main className="site-main">
      <PageHeader
        eyebrow="智能推荐"
        title="AI 顾问"
      />

      <section className="section pt-0">
        <div className="section-inner mx-auto min-w-0 max-w-5xl">
          <Suspense fallback={<p>正在读取顾问需求…</p>}>
            <DeviceAdvisorPanel initialCategory="phone" categories={categoryNames} devices={catalogDevicesFlat.map(device => ({ id: device.id, category: device.category, label: `${device.brand} ${device.model}` }))} />
          </Suspense>
        </div>
      </section>

      <TickDivider className="site-container" />
    </main>
  );
}
