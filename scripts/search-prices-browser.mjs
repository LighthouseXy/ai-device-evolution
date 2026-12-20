import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { loadTsModule as load } from "./lib/load-ts-module.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const { chromium } = createRequire(import.meta.url)(process.argv[2] || "playwright");
const base = new URL(process.argv[4] || "http://127.0.0.1:3221").origin;
assert.ok(["127.0.0.1", "ai-device-evolution.vercel.app"].includes(new URL(base).hostname));
const folder = process.argv[5] || ".task-tmp/price-search-browser";
await mkdir(folder, { recursive: true });
const browser = await chromium.launch({ executablePath: process.argv[3] || undefined, headless: true });
const { getCatalogDevice } = load("@/lib/devices-db");
const { priceOverview } = load("@/lib/price-overview");
const apple = priceOverview(getCatalogDevice("iphone-17")).listings;
const iphone = apple.find(row => row.configuration.storage === "512GB");
const oppo = priceOverview(getCatalogDevice("oppo-find-x9-2025")).listings;
const find = oppo.find(row => row.configuration.storage === "256GB" && row.configuration.memory === "12GB");
const amount = row => "¥" + row.value.toLocaleString("zh-CN");
const results = [];
const errors = [];
const button = (root,name) => root.getByRole("button",{ name, exact:true });

async function scenario(width) {
  const mobile = width < 700;
  const context = await browser.newContext({ viewport: { width, height: mobile ? 844 : 900 },
    hasTouch: mobile, isMobile: mobile, locale:"zh-CN", reducedMotion:"reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(18000);
  page.setDefaultNavigationTimeout(60000);
  let first = 0;
  const stats = { width, index:0, prices:0, submissions:0, samples:[] };
  results.push(stats);
  page.on("pageerror", err => errors.push(err.message.slice(0,140)));
  page.on("console", msg => {
    if (/hydration|cannot be a descendant|invalid html|uncaught/i.test(msg.text())) errors.push(msg.text().slice(0,160));
  });
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/api/search-index") {
      stats.index++;
      assert.equal(url.search, "");
    }
    if (url.origin !== base && ["fetch","xhr","document"].includes(request.resourceType())) {
      stats.prices++;
      return route.abort();
    }
    if (request.method() !== "GET" && request.method() !== "HEAD" && url.pathname.startsWith("/api/")) {
      stats.submissions++;
      return route.abort();
    }
    return route.continue();
  });
  const shot = async name => {
    await page.waitForTimeout(170);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 1, name + " overflow " + overflow);
    await page.screenshot({ path:path.join(folder, width + "-" + name + ".png") });
    stats.samples.push(name);
  };
  const search = async (selector, query, expected) => {
    const field = page.locator(selector);
    await field.fill(query);
    const option = page.locator(".smart-panel [role=option]").first();
    await option.waitFor();
    await page.waitForFunction(phrase => document.querySelector(".smart-panel [role=option]")?.textContent.includes(phrase), expected);
    return field;
  };
  const go = async field => {
    if (mobile) await page.locator(".smart-panel [role=option]").first().tap();
    else await field.press("Enter");
  };
  const nav = async (query, expected) => {
    if (mobile) await button(page,"打开菜单").click();
    else await page.keyboard.press("Control+k");
    return search("#nav-search",query,expected);
  };
  const landed = async id => {
    await page.locator("#"+id).waitFor();
    await page.waitForFunction(name => {
      const box = document.getElementById(name)?.getBoundingClientRect();
      return box && location.hash === "#" + name && box.top >= -1 && box.top < innerHeight - 20;
    }, id);
    await page.waitForTimeout(420);
    const box = await page.locator("#"+id).boundingBox();
    const height = page.viewportSize().height;
    assert.ok(box.y >= 0 && box.y < height / 2 && (box.height > height - 140 || box.y + box.height < height),
      id + " out of view " + JSON.stringify(box));
  };
  const trial = async root => {
    await button(root, "用到手价试算").click();
    const price = root.getByLabel("我的到手价"), budget = root.getByLabel("预算上限");
    await price.fill("￥５，０９９.９０");
    await budget.fill("5500");
    const output = root.locator("output");
    assert.match(await output.innerText(), /还剩 400.1 元/);
    await budget.fill("4999.99");
    assert.match(await output.innerText(), /超出预算 99.91 元/);
    await price.fill("-1");
    assert.equal(await price.getAttribute("aria-invalid"), "true");
    await price.fill("4999.99");
    assert.match(await output.innerText(), /刚好符合预算/);
    await button(root,"清除").click();
    assert.equal(await price.inputValue(), "");
    assert.equal(await budget.inputValue(), "");
    await price.fill("4989");
    await budget.fill("5500");
    assert.match(await output.innerText(), /还剩 511 元/);
  };

  try {
    await page.goto(base, { waitUntil:"load" });
    const home = page.locator("#home-search");
    await home.waitFor();
    await page.waitForTimeout(550);
    assert.equal(stats.index,0);
    const start = Date.now();
    await search("#home-search","iPhone SE 多重","第 3 代");
    first = Date.now() - start;
    await home.press("Enter");
    assert.equal(await page.locator(".smart-panel [role=option]").count(),3);
    await home.press("ArrowDown");
    assert.ok(await home.getAttribute("aria-activedescendant"));
    await home.press("Escape");
    assert.equal(await home.getAttribute("aria-expanded"),"false");
    await search("#home-search","iPhone 14 Pro 多重","206 g");
    await shot("参数搜索");
    await go(home);
    await landed("spec-weight");
    const source = page.locator("#spec-weight a");
    assert.ok(await source.isVisible());
    assert.ok((await source.getAttribute("href")).includes("support.apple.com"));
    await shot("参数来源");
    await go(await nav("iPhone 14 Pro 芯片","芯片"));
    await landed("spec-chip");
    assert.ok(await page.locator("#spec-chip a").isVisible());
    await go(await nav("iPhone 14 Pro 和 17 Pro","对比差异"));
    await page.locator(".diff-count").waitFor();
    assert.ok(page.url().includes("device1=iphone-14-pro&device2=iphone-17-pro&diff=1"));
    await shot("两机差异");
    await go(await nav("iPhone Pro 历代重量趋势","重量趋势"));
    await page.locator(".trend-plot").first().waitFor();
    assert.equal(new URL(page.url()).searchParams.get("metric"),"weight");
    await shot("历代趋势");
    const query = "5500 元以内，256GB 拍照手机";
    const buyField = await nav(query, "按需求选购");
    await shot("选购搜索");
    await go(buyField);
    const intent = page.locator("#advisor-intent");
    await page.waitForFunction(text => document.querySelector("#advisor-intent")?.value === text, query);
    assert.deepEqual([...new URL(page.url()).searchParams.keys()].sort(), ["handoff","intent"]);
    assert.equal(await page.getByLabel("预算下限").inputValue(),"0");
    const max = page.getByLabel("预算上限");
    assert.equal(await max.inputValue(),"5500");
    assert.equal(await button(page, "拍照").getAttribute("aria-pressed"),"true");
    await shot("顾问预填");
    await page.locator('button[aria-label^="移除最低存储"]').click();
    assert.equal(await intent.inputValue(), "5500 元以内，拍照手机");
    await max.press("ArrowRight");
    assert.equal(await max.inputValue(),"6000");
    assert.equal(await intent.inputValue(),"拍照手机");
    await go(await nav("我用 iPhone 14 Pro 想换轻一点的手机","评估换机"));
    await page.locator('input[data-device-id="iphone-14-pro"]').waitFor();
    assert.equal(await button(page,"确认评估换机").isEnabled(),true);
    await shot("换机预填");
    await page.goBack();
    await page.waitForFunction(() => document.querySelector("#advisor-intent")?.value === "拍照手机");
    assert.equal(await max.inputValue(),"6000");
    assert.equal(await page.locator('button[aria-label^="移除最低存储"]').count(),0);
    await go(await nav("iPhone 17 512GB 价格","512GB"));
    await landed(iphone ? "price-512gb" : "prices");
    if (iphone) {
      const entry = await page.locator("#price-512gb").innerText();
      assert.ok(entry.includes("512GB") && entry.includes(amount(iphone)));
    } else assert.equal(await page.locator("#price-512gb").count(), 0);
    await shot("容量查价");
    await go(await nav("OPPO Find X9 12+256 多少钱",find ? "12GB+256GB" : "待核实"));
    await landed(find ? "price-256gb" : "prices");
    assert.equal(stats.index,1);
    stats.continuousIndex = stats.index;
    const prices = page.locator("#prices");
    assert.match(await prices.innerText(), /历史快照/);
    if (find) {
      assert.ok((await prices.innerText()).includes(amount(find)));
      assert.equal(await page.locator("#price-256gb a").getAttribute("href"), find.sourceUrl);
    }
    await trial(prices.locator(".price-check"));
    await prices.evaluate(el => el.scrollIntoView());
    await shot("价格试算");
    await button(page,"切换明暗主题").click();
    await prices.evaluate(el => el.scrollIntoView());
    await shot("深色报价");
    await button(page,"切换明暗主题").click();
    console.log(width, "站内连续搜索、修改、返回、试算通过，索引请求", stats.index);

    await page.goto(base + "/devices?q=iphone+17");
    await page.locator(".lib-grid").waitFor();
    assert.equal(await page.locator('a[href="/devices/iphone-17"] .lib-price.listed').count(), apple.length ? 1 : 0);
    const library = await search("#catalog-search", "iPhone SE 多重", "第 3 代");
    await shot("设备库搜索");
    await library.press("Escape");
    await library.fill("苹果14Pro");
    await library.press("Enter");
    await page.waitForURL(url => url.searchParams.get("q") === "苹果14Pro");
    assert.match(await page.locator(".lib-grid a").first().innerText(), /iPhone 14 Pro/);
    await page.goto(base + "/compare?mode=cross&category=phone&device1=oppo-find-x9-2025&device2=iphone-17");
    const quotes = page.locator('[title="查看报价记录"]').first();
    await quotes.waitFor();
    if (apple.length) assert.match(await quotes.innerText(), /其他配置有报价/);
    if (find) assert.ok((await quotes.innerText()).includes(amount(find)));
    await quotes.click();
    const dialog = page.locator("dialog[open]");
    if (oppo.length || apple.length) {
      const history = dialog.locator(".past-prices").first();
      assert.equal(await history.getAttribute("open"), null);
      await history.locator("summary").click();
      assert.match(await history.innerText(), /历史价/);
      await history.locator("summary").click();
    } else assert.match(await dialog.innerText(), /历史价/);
    const inputs = dialog.locator(".price-check");
    assert.equal(await inputs.count(),2);
    await trial(inputs.first());
    assert.ok((await inputs.last().locator("input").first().inputValue()) === "");
    await shot("对比报价");
    await button(dialog,"二手").click();
    assert.equal(await inputs.first().locator("input").first().inputValue(),"");
    await button(dialog,"关闭").click();
    assert.equal(stats.prices,0);
    assert.equal(stats.submissions,0);
    stats.firstResultMs = first;
    console.log(width, "目录、对比报价及分机型试算通过");
  } catch (error) {
    await page.screenshot({ path:path.join(folder, width + "-failure.png") }).catch(() => {});
    console.log(width, "failed at", new URL(page.url()).pathname, stats.samples.at(-1), (await page.locator("body").innerText()).slice(0,230));
    throw error;
  } finally { await context.close(); }
}

async function fallback() {
  const page = await browser.newPage({ viewport:{ width:320, height:740 }, hasTouch:true, isMobile:true });
  let retries = 0;
  await page.route("**/api/search-index", route => { retries++; return route.fulfill({status:503,body:"Unavailable"}); });
  await page.goto(base);
  await page.waitForTimeout(500);
  const input = page.locator("#home-search");
  await input.pressSequentially("iphone 14 pro",{delay:45});
  await page.locator(".smart-panel [role=option]").first().waitFor();
  assert.equal(retries,1);
  await input.press("Enter");
  await page.locator(".lib-grid").waitFor();
  assert.match(await page.locator(".lib-grid a").first().innerText(),/iPhone 14 Pro/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  console.log("320 弱网回退和失败冷却通过");
  await page.close();
}
try {
  for (const width of [1440,390]) await scenario(width);
  await fallback();
  assert.deepEqual(errors,[]);
  console.log("浏览器验收通过", JSON.stringify(results));
} finally {
  await writeFile(path.join(folder,"checks.json"), JSON.stringify({ base, results, errors },null,2) + "\n");
  await browser.close();
}
