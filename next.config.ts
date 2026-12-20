import type { NextConfig } from "next";
import modelIdentity from "./src/data/device-model-groups.json";

const nextConfig: NextConfig = {
  // Redirect before page streaming so browsers retain legacy #color fragments.
  async redirects() {
    return modelIdentity.groups.flatMap(group => Object.keys(group.editions)
      .filter(id => id !== group.id)
      .flatMap(id => [
        { source: `/devices/${id}`, destination: `/devices/${group.id}`, permanent: false,
          has: [{ type: "query" as const, key: "configuration" }] },
        { source: `/devices/${id}`, destination: `/devices/${group.id}?configuration=${id}`, permanent: false,
          missing: [{ type: "query" as const, key: "configuration" }] },
      ]));
  },
};

export default nextConfig;
