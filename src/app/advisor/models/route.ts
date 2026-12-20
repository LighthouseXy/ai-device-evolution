import { catalogDevicesFlat } from "@/lib/devices-db";
import { brandLabels } from "@/lib/catalog-order";

export const dynamic = "force-static";

export function GET() {
  return Response.json(catalogDevicesFlat.map(({ id, category, brand, model }) => {
    const name = brandLabels[brand] ?? brand;
    const label = model.toLowerCase().startsWith(brand.toLowerCase()) || model.startsWith(name) ? model : name + " " + model;
    return [id, category, label];
  }));
}
