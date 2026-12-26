import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, renameSync } from "node:fs";
import { serialize } from "node:v8";
import { gzipSync } from "node:zlib";
import { loadTsModule } from "./lib/load-ts-module.mjs";

const { prepareDecisionSnapshot } = loadTsModule("@/lib/decision-domain");
const snapshot = prepareDecisionSnapshot(new Date().toISOString());
const bytes = gzipSync(serialize(snapshot), { level: 2 });
mkdirSync("generated", { recursive: true });
const target = "generated/decision-catalog.gz";
writeFileSync(target + "." + process.pid, bytes);
renameSync(target + "." + process.pid, target);
process.stdout.write(createHash("sha256").update(bytes).digest("hex"));
