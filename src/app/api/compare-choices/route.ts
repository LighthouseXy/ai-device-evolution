import { findChoices } from "@/lib/compare-choices";
import { deviceCategories } from "@/lib/device-categories";

export function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const category = deviceCategories.find(value => params.get("category") === value);
  const q = params.get("q") ?? "", brand = params.get("brand") ?? "";
  const start = Number(params.get("offset") ?? "0");
  if (!category || q.length > 100 || brand.length > 60 || !Number.isSafeInteger(start) || start < 0) {
    return Response.json({ error: "请选择设备类别并检查搜索条件。" }, { status: 400 });
  }
  return Response.json(findChoices(category, q, brand, start), { headers: { "Cache-Control": "private, max-age=120" } });
}
