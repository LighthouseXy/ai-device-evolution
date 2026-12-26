import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { execFileSync } from "node:child_process";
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

export default function config(phase: string): NextConfig {
  if (phase !== PHASE_PRODUCTION_BUILD) return nextConfig;
  // 同一次构建的编译进程共用一次生成结果。
  const digest = process.env.INTERNAL_DECISION_BUILD_DIGEST ??= execFileSync(
    process.execPath, ["scripts/build-decision-snapshot.mjs"], { encoding: "utf8" },
  );
  return {
    ...nextConfig,
    env: { DECISION_CATALOG_SHA256: digest },
  };
}
