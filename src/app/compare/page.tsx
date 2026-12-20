import ComparisonStudio from "@/components/studio/ComparisonStudio";
import { comparisonView } from "@/lib/studio-comparison-data";

export const metadata = { title: "产品对比｜数码观察站" };

export default async function ComparePage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const view = comparisonView(await searchParams);
  const key = JSON.stringify([view.series?.key,view.range,view.category,view.right,view.diff,view.secondOnly,
    view.devices.map(item => [item.id,item.storage,item.color])]);
  return <ComparisonStudio key={key} view={view}/>;
}
