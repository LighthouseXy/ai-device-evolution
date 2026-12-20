import { redirect } from "next/navigation";
import { MAX_COMPARISON_DEVICES } from "@/lib/comparison-selection";

export default async function LegacyCustomComparePage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const params = new URLSearchParams({ mode: "cross" });
  const slots = Array.from({ length: MAX_COMPARISON_DEVICES }, (_, i) => i + 1)
    .flatMap(n => ["device" + n, "color" + n, "storage" + n]);
  for (const key of ["category", "count", "diff", "right", "start", ...slots]) {
    const value = query[key];
    if (typeof value === "string") params.set(key, value);
  }
  redirect(`/compare?${params.toString()}`);
}
