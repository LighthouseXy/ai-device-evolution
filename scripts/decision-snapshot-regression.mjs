import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { serialize } from "node:v8";
import { gzipSync } from "node:zlib";
import { loadTsModule } from "./lib/load-ts-module.mjs";

const { prepareDecisionSnapshot, buildDecisionCatalog } = loadTsModule("@/lib/decision-domain");
const { loadTsModule: reference } = await import("./lib/load-ts-module.mjs?reference");
const baseline = reference("@/lib/decision-domain").buildDecisionCatalog;
const history = loadTsModule("@/data/store-price-history.json");
const observed = Math.max(...history.map(row => Date.parse(row.observedAt)));
const at = ms => new Date(observed + ms).toISOString();
const snapshot = prepareDecisionSnapshot(at(0));
const bytes = gzipSync(serialize(snapshot), { level: 2 });
const root = process.cwd();
mkdirSync(".task-tmp", { recursive:true });
const work = mkdtempSync(join(root, ".task-tmp/snapshot-test-"));
try {
  process.chdir(work);
  mkdirSync("generated");
  const target = "generated/decision-catalog.gz";
  writeFileSync(target, bytes);
  process.env.DECISION_CATALOG_SHA256 = createHash("sha256").update(bytes).digest("hex");
  const timing = {};
  const read = (ms, policy, ids) => buildDecisionCatalog(ids, at(ms), policy, timing);
  const first = read(0);
  assert.equal(timing.source, "snapshot");
  function checkFrozen(value) {
    if (!value || typeof value !== "object") return;
    assert.ok(Object.isFrozen(value));
    for (const child of Object.values(value)) checkFrozen(child);
  }
  checkFrozen(first);
  const expiry = 7 * 86400000;
  for (const offset of [0, expiry, expiry + 1, 0]) {
    assert.deepEqual(read(offset), baseline(undefined, at(offset)));
    assert.equal(timing.source, "memory");
  }
  assert.ok(read(expiry).coverage.freshOfferCount > read(expiry + 1).coverage.freshOfferCount);
  const subset = read(0, undefined, [history.at(-1).deviceId]);
  assert.equal(timing.source, "build");
  assert.equal(subset.coverage.rawDeviceCount, 1);
  const earlier = read(-1);
  assert.equal(timing.source, "build");
  assert.ok(earlier.offers.every(o => !o.observedAt || Date.parse(o.observedAt) < observed));
  writeFileSync(target, "invalid");
  const policy = { currentDays:1, usedDays:1 };
  const fallback = read(0, policy);
  assert.equal(timing.source, "build");
  assert.equal(fallback.snapshotId, baseline(undefined, at(0), policy).snapshotId);
  console.log("生产快照与原始目录一致，报价过期、时间回退、子集隔离、损坏回退通过");
} finally {
  process.chdir(root);
  rmSync(work, { recursive:true, force:true });
}
