import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { execFileSync } from "node:child_process";

const directory = await fs.mkdtemp("/tmp/device-image-issues-test-");
try {
  const views = JSON.parse(await fs.readFile("scripts/fixtures/reviewed-separate-views.json", "utf8"))["samsung-galaxy-s23-2023"]["鲜柠绿"];
  await fs.writeFile(`${directory}/availability.json`, JSON.stringify({ results: [
    { url: views.front.url, status: "unverified", httpStatus: 404, checkedAt: new Date().toISOString(), error: "HTTP 404" },
    { url: views.back.url, status: "unverified", httpStatus: 403, checkedAt: new Date().toISOString(), error: "HTTP 403" },
  ] }));
  execFileSync(process.execPath, ["scripts/audit-image-policy.mjs", "--availability", `${directory}/availability.json`,
    "--issues-output", `${directory}/issues.json`, "--output", `${directory}/policy.json`], { stdio: "pipe" });
  const { issues, summary, baseline } = JSON.parse(await fs.readFile(`${directory}/issues.json`, "utf8"));
  assert.equal(new Set(issues.map(row => row.issueId)).size, issues.length);
  assert.equal(summary.byType.missing_color, baseline.missingColorImages);
  const failures = issues.filter(row => row.modelId === "samsung-galaxy-s23-2023" && row.color === "鲜柠绿" && row.issue === "unable_to_load");
  assert.equal(failures.length, 1, "两个视角的加载问题按同一配色去重");
  assert.equal(failures[0].evidence.observations.length, 2);
  assert.equal(failures[0].sku, "SM-S9110LGDCHC");
  for (const row of issues) assert.ok(row.modelId && row.page && row.observedAt && row.status && row.evidence);
  assert.ok(!issues.some(row => row.issue === "region_mismatch" && !row.evidence), "地区未登记不得自动判作地区错误");
  const testGlobal = `import { loadTsModule } from './scripts/lib/load-ts-module.mjs';
    const galleries = loadTsModule('@/data/device-image-galleries.json');
    const color = galleries['samsung-galaxy-s23-2023'].colors.find(color => color.name === '鲜柠绿');
    color.image = { ...color.image, region: 'global' }; color.views = undefined;
    process.argv.push('--issues-output', ${JSON.stringify(`${directory}/global-issues.json`)}, '--output', ${JSON.stringify(`${directory}/global-policy.json`)});
    await import('./scripts/audit-image-policy.mjs');`;
  execFileSync(process.execPath, ["--input-type=module", "-e", testGlobal], { stdio: "pipe" });
  const global = JSON.parse(await fs.readFile(`${directory}/global-issues.json`, "utf8"));
  assert.equal(global.baseline.missingColorImages, baseline.missingColorImages + 1, "全球版专属图不计入国行配色覆盖");
  assert.ok(global.issues.some(row => row.modelId === "samsung-galaxy-s23-2023" && row.color === "鲜柠绿" && row.issue === "missing_color"));
  assert.ok(global.issues.some(row => row.modelId === "samsung-galaxy-s23-2023" && row.color === "鲜柠绿" && row.issue === "region_requires_review"));
  assert.throws(() => execFileSync(process.execPath, ["scripts/audit-image-policy.mjs", "--issues-output", "src/data/should-not-write.json"], { stdio: "pipe" }));
  console.log("image issues passed: stable unique keys, slot-level deduplication, load evidence, view uncertainty and safe report output");
} finally {
  await fs.rm(directory, { recursive: true, force: true });
}
