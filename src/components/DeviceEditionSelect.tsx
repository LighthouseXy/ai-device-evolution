"use client";
import { useRouter } from "next/navigation";
export default function DeviceEditionSelect({ value, options }: { value: string; options: Array<{ id: string; label: string }> }) {
  const router = useRouter();
  return <label id="configurations" className="mb-3 inline-flex max-w-full flex-wrap items-center gap-2 text-sm">功能配置
    <select aria-label="功能配置" className="compare-select-control" style={{ width: "auto", maxWidth: "100%", minHeight: 44 }} value={value} onChange={event => {
      const url = new URL(window.location.href); url.searchParams.set("configuration", event.target.value);
      router.push(`${url.pathname}?${url.searchParams}${url.hash}`, { scroll: false });
    }}>{options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</select>
  </label>;
}
