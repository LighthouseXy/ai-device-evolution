import fs from "node:fs";
import { parseArgs } from "node:util";
import { planRefresh, refreshPages, validateHistory, validateObservation } from "./lib/store-price-plan.mjs";
import { readVivoSelection, observation } from "./lib/store-price-sources.mjs";

const { values: options } = parseArgs({ options: {
  status: { type: "boolean" }, refresh: { type: "boolean" }, limit: { type: "string", default: "4" },
  device: { type: "string" }, json: { type: "boolean" }, "vivo-capture": { type: "string" },
} });
if (options.status && options.refresh) throw new Error("查看状态和更新报价需分别执行");
if (options["vivo-capture"] && !options.refresh) throw new Error("使用 prices:refresh 导入动态页");
const dir = ".task-tmp/store-prices";
const lock = dir + "/refresh.lock";
const ledger = "src/data/store-price-history.json";
const cooldown = dir + "/cooldown.json";
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
function write(file, data) {
  const tmp = file + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { flag: "wx" });
  fs.renameSync(tmp, file);
}

async function run() {
  const history = read(ledger);
  const targets = read("scripts/fixtures/store-price-targets.json");
  validateHistory(targets, history, Date.now());
  const failures = fs.existsSync(cooldown) ? read(cooldown) : {};
  const plan = () => planRefresh(targets, history, Date.now(), { failures, limit: Number(options.limit), deviceId: options.device });
  let result = { requests: 0, added: [], errors: [] };
  const before = plan();
  if (options["vivo-capture"]) {
    // 动态页由维护者提供真实渲染快照，时间取自采集文件，不能用导入时间代替。
    const capture = read(options["vivo-capture"]);
    const item = before.pending.find(row => row.provider === "vivo" && row.target.sourceUrl === capture.url);
    if (!item || typeof capture.body !== "string") throw new Error("该动态页不在本次待核验队列");
    if (Date.now() - Date.parse(capture.time) > 24 * 3600_000) throw new Error("请使用最近 24 小时内的公开商品页快照");
    const value = readVivoSelection(capture.body, item.target);
    const row = observation(item.target, value, capture.time, capture.body);
    validateObservation(row, item.target, Date.now(), item.previous);
    result.added.push(row);
  } else if (options.refresh) {
    result = await refreshPages(before, failures);
    if (result.requests) write(cooldown, failures);
  }
  if (result.added.length) {
    history.push(...result.added);
    write(ledger, history);
  }
  const { rows, pending, pages, nextCheckAt } = plan();
  const current = rows.filter(row => ["fresh","due"].includes(row.state));
  const queue = pending.map(({ target, provider, previous, state, retryAfter, page }) => ({
    model: target.model, configuration: [target.color, target.ram, target.storage].filter(Boolean).join(" "),
    state, lastSeen: previous?.observedAt ?? null, action: provider === "vivo" ? "manual" :
      retryAfter > Date.now() ? "cooldown" : pages.has(page) ? "next" : "queued",
    retryAt: retryAfter > Date.now() ? new Date(retryAfter).toISOString() : null,
    source: target.sourceUrl,
  }));
  const summary = { models: new Set(rows.map(row => row.target.deviceId)).size, targets: rows.length,
    recent: current.length, requests: result.requests, added: result.added.length,
    nextRequests: pages.size, nextCheckAt, pending: queue.length, errors: result.errors };
  if (options.json) console.log(JSON.stringify({ ...summary, queue }, null, 2));
  else {
    console.log(`在维护的 ${summary.models} 款手机中，${current.length}/${rows.length} 个配置有近期标价。本轮访问 ${result.requests} 页，新增 ${result.added.length} 条，下一轮计划访问 ${pages.size} 页。`);
    if (!queue.length && nextCheckAt) console.log("下次核价窗口 " + new Date(nextCheckAt).toLocaleString("zh-CN", {
      timeZone: "Asia/Shanghai", hour12: false,
    }) + "（北京时间）起。");
    if (queue.length) console.table(queue);
    if (result.errors.length) console.table(result.errors);
  }
  if (result.errors.length) process.exitCode = 1;
}

if (options.refresh) {
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(lock);
  try { await run(); } finally { fs.rmdirSync(lock); }
} else await run();
