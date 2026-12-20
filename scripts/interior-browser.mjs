import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.argv[2] || "playwright");
const base = new URL(process.argv[4] || "http://127.0.0.1:3195").origin;
assert.equal(new URL(base).hostname, "127.0.0.1");
const folder = process.argv[5] || ".task-tmp/interior-browser";
await mkdir(folder, { recursive: true });
const browser = await chromium.launch({ executablePath: process.argv[3] || undefined, headless: true });
const faults = [];
const button = (page,name) => page.getByRole("button", { name, exact: true });
const link = (page,name) => page.getByRole("link", { name, exact: true });

async function run(width) {
  const mobile = width <= 640;
  const page = await browser.newPage({ locale: "zh-CN", viewport: { width, height: mobile ? 844 : 900 },
    hasTouch: mobile, isMobile: mobile, reducedMotion: "reduce" });
  page.setDefaultTimeout(16500);
  const requests = [];
  const pics = [];
  page.on("pageerror", error => faults.push(error.message.slice(0, 180)));
  page.on("console", msg => {
    if (/hydration|did not match|cannot be a descendant|encountered two children|invalid html|uncaught/i.test(msg.text())) faults.push(msg.text().slice(0, 140));
  });
  await page.route("**/*", route => {
    const req = route.request();
    if (req.resourceType() === "image") pics.push(req.url());
    if (!req.url().startsWith(base + "/")) return route.abort();
    if (req.method() !== "GET" && req.url().includes("/api/")) {
      requests.push(new URL(req.url()).pathname);
      if (!/^\/api\/decisions/.test(new URL(req.url()).pathname)) return route.abort();
    }
    return route.continue();
  });
  const load = async url => {
    const res = await page.goto(base + url, { waitUntil: "domcontentloaded", timeout: 60000 });
    assert.equal(res.status(),200);
    await page.locator("main h1").first().waitFor({ state:"attached" });
    await page.waitForFunction(() => Array.from(document.querySelectorAll("header button")).some(element =>
      Object.keys(element).some(key => key.startsWith("__reactProps"))));
  };
  const shot = async (key, fullPage = false) => {
    await page.waitForTimeout(110);
    const actual = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(actual <= width + 1, key + " overflow " + actual + " / " + width);
    await page.screenshot({ path:path.join(folder,width + "-" + key + ".jpg"), type:"jpeg", quality:90, fullPage, animations:"disabled" });
  };
  try {
    await load("/devices");
    await page.waitForTimeout(250);
    assert.equal(await page.locator(".lib-device").count(),36);
    const count = pics.length;
    assert.ok(count <= (mobile ? 10 : 16), "首屏请求过多 " + count);
    await page.evaluate(async () => {
      const end = document.documentElement.scrollHeight - innerHeight;
      const start = performance.now();
      for (let t = start; t < start + 200; t = await new Promise(requestAnimationFrame)) {
        window.scrollTo(0, end * (t - start) / 200);
      }
      window.scrollTo(0,end);
    });
    await page.waitForTimeout(420);
    assert.ok(pics.length < 30 && pics.length > count, "跳至末行时只加载末端图片");
    await link(page,"下一页").click();
    await page.waitForURL(/page=2/);
    await page.waitForFunction(() => scrollY < 180);
    await page.locator("main select").first().selectOption("Apple");
    await page.waitForURL(/brand=Apple/);
    assert.ok(!page.url().includes("page="));
    await page.locator("#catalog-search").fill("iphone17");
    await page.locator("#catalog-search").press("Enter");
    await page.waitForURL(/q=iphone17/);
    await page.locator(".lib-total").getByText("4 款").waitFor();
    assert.equal(await page.locator(".lib-device").count(),4);
    await button(page,"加入对比 iPhone 17 Pro").click();
    await page.locator(".pick-tray").waitFor();
    await shot("library-selected");
    await page.locator('a[href="/devices/iphone-17"]').first().click();
    await page.locator(".device-actions").waitFor();
    await button(page,"加入对比").click();
    await link(page,"对比 2 台").click();
    await page.waitForURL(/device2=iphone-17/);
    await page.locator(".modelHero").first().waitFor();
    assert.equal(await page.locator(".modelHero").count(),2);
    const sheetY = () => page.locator(".sheet").evaluate(node => node.getBoundingClientRect().top + scrollY);
    const before = await sheetY();
    await page.evaluate(top => window.scrollTo(0, top + 200),before);
    await page.locator(".rail.is-stuck .miniNames").waitFor();
    assert.ok(Math.abs(await sheetY() - before) < 1, "对比栏吸顶时保持参数位置");
    await page.evaluate(() => window.scrollTo(0,0));
    await page.locator(".rail .miniNames").waitFor({state:"detached"});
    assert.ok(Math.abs(await sheetY() - before) < 1, "收起吸顶栏时保持参数位置");
    await page.goBack(); await page.locator(".device-actions").waitFor();
    await link(page,"设备库").last().click();
    await page.waitForURL(/q=iphone17/);
    assert.equal(await page.locator("#catalog-search").inputValue(),"iphone17");
    await button(page,"清空").click();
    await page.locator(".pick-tray").waitFor({state:"detached"});
    await page.locator("#catalog-search").fill("No Model 93841");
    await page.locator("#catalog-search").press("Enter");
    await page.locator(".lib-empty").waitFor();
    await link(page,"查看全部设备").click();
    await page.waitForURL(base + "/devices");
    console.log(width,"目录、翻页、快速滚动、选择、空状态通过");

    await load("/");
    await button(page,"加入对比 Galaxy S26").click();
    await link(page,"全部设备").click();
    await page.locator(".pick-tray").getByText("Galaxy S26").waitFor();
    await button(page,"清空").click();
    await load("/devices/iphone-14-pro");
    await button(page,"图片说明").click();
    await page.getByText(/国行配色图/).first().waitFor();
    await button(page,"收起图片说明").click();
    const chart = page.locator(".detail-trend");
    const max = chart.locator(".plot-rule").first();
    const last = chart.locator(".plot-point button").last();
    assert.equal(await last.evaluate(b => b.style.top),await max.evaluate(t => t.style.top));
    await button(chart,"重量").click();
    await chart.getByText("206 g",{exact:true}).waitFor();
    await chart.getByRole("button",{name:/2023 年，iPhone 15 Pro/}).click();
    await chart.getByText("187 g",{exact:true}).waitFor();
    await link(chart,"与 iPhone 15 Pro 对比").click();
    await page.waitForURL(/device1=iphone-14-pro&device2=iphone-15-pro/);
    await page.locator(".modelHero").first().waitFor();
    await page.goBack();
    await page.locator(".detail-trend").waitFor();
    await button(page,"我在用这款").click();
    await page.waitForURL(/\/advisor\?intent=upgrade/);
    await page.waitForFunction(() => document.querySelector(".owned-device input")?.value.includes("iPhone 14 Pro"));
    assert.equal(await button(page,"确认评估换机").isEnabled(),true);
    assert.equal(requests.length,0);
    await shot("owned");
    await button(page,"按需求选购").click();
    assert.equal(await page.locator(".owned-device").count(),0);
    await button(page,"评估换机").click();
    await page.getByLabel("当前使用的设备").fill("iphone15pro");
    const match = page.getByRole("option",{name:/iPhone 15 Pro$/});
    if (mobile) await match.tap();
    else await match.click();
    assert.match(await page.getByLabel("当前使用的设备").inputValue(),/iPhone 15 Pro$/);
    await page.getByLabel("当前使用的设备").fill("iPhone 14 Pro");
    await page.getByLabel("当前使用的设备").press("Enter");
    assert.match(await page.getByLabel("当前使用的设备").inputValue(),/iPhone 14 Pro$/);
    await page.getByLabel("文本描述与补充").fill("通勤时间长，希望换一款更轻的手机。");
    await page.getByLabel("预算上限",{exact:true}).fill("8000");
    await button(page,"通勤").click();
    await page.locator(".advisor-options summary").click();
    assert.equal(await page.getByLabel("使用场景",{exact:true}).inputValue(),"通勤");
    await shot("advisor-options");
    await page.locator(".advisor-options summary").click();
    assert.ok(!decodeURIComponent(page.url()).includes("通勤"));
    console.log(width,"详情、同系列切换、旧机转入与确认通过");
    if (process.env.LOCAL_DECISION_TEST === "rules") {
      const response = page.waitForResponse(r => r.url() === base + "/api/decisions" && r.request().method() === "POST", {timeout:60000});
      await button(page,"确认评估换机").click();
      const res = await response;
      assert.equal(res.status(),201);
      const payload = await res.json();
      assert.equal(payload.advisor.source,"rules");
      assert.ok(!payload.session.bundle && payload.advisor.decision.candidates.length <= 3);
      assert.equal(await page.evaluate(token => JSON.stringify(sessionStorage).includes(token) || JSON.stringify(localStorage).includes(token) || location.href.includes(token), payload.token), false);
      assert.deepEqual(payload.advisor.decision.input.currentDeviceIds,["iphone-14-pro"]);
      await page.getByText("顾问建议",{exact:true}).waitFor();
      await page.locator(".advisor-output article").first().waitFor();
      await page.evaluate(() => scrollTo(0,0));
      await shot("result");
      await shot("result-full",true);
      const first = await page.locator(".advisor-output article").first().boundingBox();
      assert.ok(first.y < 820,"候选位于首屏 " + first.y);
      const region = page.waitForResponse(response => response.request().method() === "PATCH");
      await button(page,"确认并更新").click();
      const confirmed = await region;
      assert.equal(confirmed.status(), 200);
      const market = await confirmed.json();
      assert.equal(market.session.revision, 2);
      assert.equal(market.advisor.decision.input.market,"CN");
      await page.locator(".advisor-output article").first().waitFor();
      assert.equal(await button(page,"确认并更新").count(),0);
      await button(page,"补充条件 ↓").click();
      const followUp = page.locator("#advisor-followup");
      assert.ok(await followUp.evaluate(element => element === document.activeElement));
      await followUp.fill("只看苹果品牌，存储至少 256GB。");
      const turn = page.waitForResponse(response => response.request().method() === "PATCH");
      await button(page,"继续调整").click();
      const updated = await turn;
      assert.equal(updated.status(), 200);
      const { session, advisor } = await updated.json();
      assert.equal(session.revision, 3);
      assert.equal(advisor.decision.input.market, "CN");
      assert.deepEqual(advisor.decision.input.requiredBrands, ["Apple"]);
      assert.equal(advisor.decision.input.minStorageGb, 256);
      assert.deepEqual(advisor.decision.input.currentDeviceIds, ["iphone-14-pro"]);
      assert.ok(advisor.decision.recommendations.length > 0);
      for (const row of advisor.decision.recommendations) {
        assert.equal(row.brand, "Apple");
        assert.doesNotMatch(row.priceText, /\b128GB\b/i);
      }
      const comparison = page.locator(".advisor-output article a[href^='/compare?']").first();
      await comparison.click();
      await page.waitForURL(/\/compare\?/);
      await page.goBack({ waitUntil:"commit" });
      await followUp.waitFor();
      assert.equal(await page.locator(".advisor-receipt").getByText("当前会话结果").count(), 1);
      const previous = requests.length;
      await page.reload({ waitUntil:"domcontentloaded" });
      await page.getByText("历史结果 · 只读快照").waitFor();
      assert.equal(requests.length,previous);
      assert.equal(await followUp.count(), 0);
      await shot("history");
      await button(page,"修改需求").click();
      await page.getByRole("button",{name:/移除限定品牌 Apple/}).waitFor();
      assert.equal(await button(page,"通勤").getAttribute("aria-pressed"), "true");
      await page.getByRole("button",{name:/移除最低存储.*256/}).waitFor();
      assert.equal(await page.getByLabel("预算上限",{exact:true}).inputValue(), "8000");
      await shot("edit-restored");
    }
    await load("/trends?series=apple.phone.iphone.pro&metric=weight");
    await button(page,"屏幕").click();
    await page.waitForURL(/metric=screen/);
    await page.reload({waitUntil:"domcontentloaded"});
    await page.locator(".history-summary").waitFor();
    await page.waitForFunction(() => {
      const row = document.querySelector(".history-row button");
      return row && Object.keys(row).some(key => key.startsWith("__reactProps"));
    });
    assert.equal(await button(page,"屏幕").getAttribute("aria-pressed"),"true");
    for (const name of ["iPhone 14 Pro", "iPhone 15 Pro"]) {
      const add = button(page,"选择对比 " + name);
      if (mobile) await add.tap();
      else await add.click();
      await button(page,"取消对比 " + name).waitFor();
    }
    await link(page,"对比这两款").click();
    await page.waitForURL(/device1=iphone-14-pro&device2=iphone-15-pro/);
    await load("/trends?series=samsung.phone.w.standard&metric=weight");
    assert.match(await page.locator(".trend-plot path").getAttribute("d"),/M.*M/);
    await load("/trends?series=xiaomi.laptop.redmi-book-14.standard&metric=weight");
    await page.getByText(/1\/2 款有记录/).waitFor();
    await button(page,"切换明暗主题").click();
    await shot("partial");
    console.log(width,"趋势样本、空缺和两机对比通过");
  } catch (error) {
    console.error(page.url().replace(/handoff=[^&]+/,"handoff=…"), (await page.locator("main").innerText()).slice(0,180));
    await shot("error").catch(() => {});
    throw error;
  } finally { await page.context().close(); }
}

async function mobileCatalogPrefetch() {
  for (const mode of ["normal", "saveData", "slow", "filtered", "fallback"]) {
    const page = await browser.newPage({ viewport:{width:390, height:844}, isMobile:true, hasTouch:true });
    const requests = [];
    try {
      await page.addInitScript(mode => {
        const connection = { effectiveType:mode === "slow" ? "3g" : "4g", saveData:mode === "saveData" };
        Object.defineProperty(navigator, "connection", { value:mode === "fallback" ? undefined : connection });
        if (mode === "fallback") window.requestIdleCallback = undefined;
        if (mode === "filtered") sessionStorage.setItem("navigation:/devices", "/devices?q=iphone17");
      }, mode);
      await page.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin !== base) return route.abort();
        if (url.pathname === "/devices") requests.push(url);
        return route.continue();
      });
      page.on("pageerror", error => faults.push(error.message.slice(0,180)));
      if (mode === "normal" || mode === "fallback") {
        await Promise.all([
          page.waitForResponse(async response => new URL(response.url()).pathname === "/devices"
            && response.ok() && (await response.text()).includes('"listing"')),
          page.goto(base + "/", { waitUntil:"load" }),
        ]);
        assert.ok(requests.every(url => !url.searchParams.has("q")));
      } else {
        await page.goto(base + "/", { waitUntil:"load" });
        await page.waitForFunction(() => Object.keys(document.querySelector(".open-menu")).some(k => k.startsWith("__reactProps")));
        await page.evaluate(() => new Promise(resolve => requestIdleCallback(() => resolve())));
        await page.waitForLoadState("networkidle");
        assert.deepEqual(requests, [], mode);
      }
    } finally { await page.context().close(); }
  }
  console.log("手机首页设备库预取、省流量、慢网、筛选和兼容模式通过");
}

// 先绘制服务端页面，完成点选后再放行脚本，验证首次操作能保留。
async function earlyActions(width) {
  const mobile = width <= 640;
  const cases = [
    mobile ? ["/", [".open-menu"], "dialog[open] .menu-list"]
      : ["/devices/iphone-14-pro", [".nav-search"], "dialog[open] input"],
    ["/", ["[aria-label='切换明暗主题']"], "html[data-theme='dark']"],
    ["/", [".tasks button[value='upgrade']"], ".owned-device input"],
    ["/", ["[aria-label='加入对比 Galaxy S26']"], ".picked"],
    ["/devices/iphone-14-pro", [".device-actions .action-quiet"], ".owned-device input[data-device-id='iphone-14-pro']"],
    ["/devices/samsung-galaxy-watch5-40-2022", ["button[name=color][value=繁樱花园]"], "button[value=繁樱花园][aria-pressed=true]"],
    ["/devices/samsung-galaxy-watch5-40-2022", ["button[value=繁樱花园]", "button[value=幽紫秘境]"], "button[value=幽紫秘境][aria-pressed=true]"],
    ["/devices/iphone-14-pro", [".device-actions .action-primary"], ".device-actions [aria-pressed=true]"],
    ["/devices?q=iphone17", ["[aria-label='加入对比 iPhone 17 Pro']", "[aria-label='加入对比 iPhone 17']"],
      ".pick-tray a[href*='device1=iphone-17-pro&device2=iphone-17']"],
    ["/trends?series=apple.phone.iphone.pro&metric=screen", ["[aria-label='选择对比 iPhone 14 Pro']", "[aria-label='选择对比 iPhone 15 Pro']"],
      ".history-data a[href*='device1=iphone-14-pro&device2=iphone-15-pro']"],
  ];
  for (const [url, selectors, expected] of cases) {
    const page = await browser.newPage({ locale: "zh-CN", viewport:{width,height:mobile ? 844 : 900}, isMobile:mobile, hasTouch:mobile });
    let resume;
    const scripts = new Promise(resolve => { resume = resolve; });
    const writes = [];
    page.on("pageerror", error => faults.push(error.message.slice(0,180)));
    await page.route("**/*",async route => {
      const request = route.request();
      if (request.method() !== "GET") writes.push(request.method());
      if (request.method() !== "GET" || !request.url().startsWith(base + "/")) return route.abort();
      if (request.resourceType() === "script") await scripts;
      return route.continue();
    });
    try {
      await page.goto(base + url, { waitUntil:"commit" });
      for (const selector of selectors) {
        const target = page.locator(selector);
        await target.waitFor();
        assert.equal(await target.evaluate(node => Object.keys(node).some(key => key.startsWith("__reactProps"))),false);
        if (mobile) await target.tap();
        else await target.click();
      }
      resume();
      await page.locator(expected).waitFor({ timeout:15000 });
      assert.deepEqual(writes, []);
    } finally {
      resume();
      await page.context().close();
    }
  }
  console.log(width,"脚本延迟时的首页操作、旧机带入与连续选机通过");
}

try {
  await mobileCatalogPrefetch();
  for (const width of (process.argv[6] || "1440,390").split(",").map(Number)) {
    await run(width);
    await earlyActions(width);
  }
  assert.deepEqual(faults,[]);
} finally { await browser.close(); }
