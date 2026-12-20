import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.argv[2] || "playwright");
const base = new URL(process.argv[4] || "http://127.0.0.1:3186").origin;
const directory = process.argv[5] || ".task-tmp/studio-browser";
await mkdir(directory, { recursive: true });
const browser = await chromium.launch({ executablePath: process.argv[3] || undefined, headless: true });
const faults = [];
const button = (root, name) => root.getByRole("button", { name, exact: true });
const press = async (root, name) => button(root, name).first().click();
const pause = async page => { await page.waitForTimeout(180); };
async function run(width) {
  const mobile = width <= 640;
  const context = await browser.newContext({ locale:"zh-CN", viewport:{ width, height:mobile ? 844 : 900 }, isMobile:mobile, hasTouch:mobile, reducedMotion:"reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(24000);
  page.setDefaultNavigationTimeout(90000);
  const dialog = page.getByRole("dialog");
  const close = () => press(dialog,"关闭");
  const requests = [];
  page.on("pageerror", error => faults.push(error.message.slice(0,350)));
  page.on("console", message => {
    if (/hydration|did not match|cannot be a descendant|encountered two children|invalid html|uncaught/i.test(message.text())) faults.push(message.text().slice(0,250));
  });
  page.on("request", request => {
    if (request.method() !== "GET" && request.url().includes("/api/")) requests.push(new URL(request.url()).pathname);
  });
  await page.route("https://fonts.googleapis.com/**", route => route.abort());
  async function load(url) {
    const res = await page.goto(base+url, { waitUntil:"domcontentloaded" });
    assert.equal(res.status(), 200, url);
    await page.locator("main:not(.page-loading) h1").first().waitFor({state:"attached"});
    await page.waitForFunction(() => Array.from(document.querySelectorAll("main:not(.page-loading) button"))
      .some(el => Object.keys(el).some(k => k.startsWith("__reactProps"))));
  }
  async function capture(label, fullPage = false) {
    await pause(page);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth+1), "页面横向溢出 " + width + " " + label);
    await page.screenshot({ path:path.join(directory, width+"-"+label+".png"), fullPage, animations:"disabled", style:"nextjs-portal { display: none !important; }" });
  }
  async function search(name) {
    await dialog.getByRole("searchbox").fill(name);
    const row = dialog.locator(".resultRow").filter({has:page.getByText(name, { exact:true })}).first();
    await row.waitFor();
    return row;
  }
  async function completeNavigation() {
    await dialog.waitFor({state:"hidden"});
    await page.locator("main[aria-busy=false]").waitFor();
    await pause(page);
  }
  const top = () => page.evaluate(() => window.scrollTo({ top:0,behavior:"instant" }));
  try {
    await load("/");
    console.log(width,"homepage");
    await capture("home",true);
    assert.equal(await page.locator(".gallery article").count(),4);
    for (const name of ["平板","笔记本","手表","手环","手机"]) {
      await press(page,name);
      assert.equal(await page.locator(".gallery article").count(),4,name);
    }
    await press(page,"换一组");
    assert.match(await page.locator(".duet .names").innerText(),/iPhone 17/);
    await press(page,"换一组"); await press(page,"换一组");
    await page.keyboard.press("Control+k");
    assert.equal(await page.evaluate(()=>document.activeElement.id),"home-search");
    await press(page,"切换明暗主题"); await capture("night"); await press(page,"切换明暗主题");
    if (mobile) {
      await press(page,"打开菜单");
      await dialog.waitFor();
      assert.equal(await dialog.getByRole("link").count(),4);
      await close();
    }
    await page.getByRole("link",{name:"完整对比",exact:true}).click();
    await page.locator(".poster").waitFor();
    await capture("duo",true);
    assert.equal(await page.locator(".part").count(),7);
    await press(page,"添加机型");
    const seventeen = await search("iPhone 17");
    await capture("picker");
    assert.equal(await dialog.locator(".resultRow:disabled").count(),1);
    await seventeen.click(); await completeNavigation();
    assert.match(page.url(),/device3=iphone-17/);
    assert.equal(await page.locator(".modelHero").count(),mobile ? 2 : 3);
    await capture("multi");
    if (mobile) {
      await press(page,"17 Pro");
      assert.equal(await page.locator(".modelHero .under").last().innerText(),"iPhone 17 Pro");
      await press(page,"全部 3 台");
    } else await press(page,"对比清单");
    await capture("manager");
    await dialog.locator(".list-item").last().click();
    await press(dialog,"移出对比"); await completeNavigation();
    await page.locator(".poster").waitFor();
    console.log(width,"selection");
    await page.locator(".heroName").last().click();
    await capture("menu");
    await press(dialog,"交换左右位置"); await completeNavigation();
    assert.equal(await page.locator(".heroName").first().innerText(),"iPhone 17 Pro");
    await page.locator(".heroName").last().click();
    await press(dialog,"交换左右位置"); await completeNavigation();
    await press(page,"更改 iPhone 17 Pro 配置");
    await press(dialog,"512 GB"); await press(dialog,"深蓝色"); await capture("config"); await press(dialog,"完成"); await completeNavigation();
    assert.match(await page.locator(".modelHero").last().innerText(),/深蓝色/);
    assert.match(page.url(),/storage2=512GB/);
    await page.goBack(); await page.locator(".poster").waitFor();
    await press(page,"影像"); await pause(page);
    await page.locator(".rail.is-stuck").waitFor();
    await capture("camera");
    await page.getByRole("switch").click();
    await capture("diff");
    assert.equal(await page.locator(".diff-count").innerText(), "20 项差异");
    assert.equal(await page.locator(".figure").count(),0);
    assert.ok(!await page.locator("#screen").innerText().then(s=>s.includes("最高刷新率")));
    await press(page,"相机与视频"); assert.equal(await page.locator("#fields-cam").isVisible(),false);
    await press(page,"相机与视频");
    await page.locator('[title="查看视频播放来源"]').click();
    await capture("evidence");
    assert.ok(await dialog.getByRole("link").count()===2);
    await close();
    await page.getByRole("switch").click();
    await press(page,"价格");
    await page.locator('[title="查看报价记录"]').first().click();
    await capture("quote");
    await press(dialog,"二手"); await close();
    await top();
    console.log(width,"details");
    await press(page,"分享对比"); await capture("share");
    await context.grantPermissions(["clipboard-read","clipboard-write"], { origin:base });
    await press(dialog,"复制链接"); await dialog.getByText("已复制").waitFor();
    const link = await page.evaluate(()=>navigator.clipboard.readText());
    assert.ok(link.startsWith(base+"/compare?") && link.includes("device1=iphone-air") && !link.includes("handoff"));
    await close();
    await load(link.slice(base.length));
    await press(page,"按需分析");
    await dialog.locator("textarea").fill("通勤时想轻一点，周末拍远处的风景");
    await capture("buy"); await press(dialog,"评估换机"); await press(dialog,"选择当前设备");
    const old = await search("iPhone 14 Pro");
    await old.click(); await capture("upgrade");
    await press(dialog,"开始分析");
    await page.waitForURL(/\/advisor\?intent=upgrade/, { waitUntil:"commit" });
    await button(page,"确认评估换机").waitFor();
    assert.equal(await page.getByLabel("文本描述与补充").inputValue(),"通勤时想轻一点，周末拍远处的风景");
    const current = page.getByRole("combobox",{name:"当前使用的设备"});
    assert.equal(await current.getAttribute("data-device-id"),"iphone-14-pro");
    assert.match(await current.inputValue(),/iPhone 14 Pro$/);
    assert.ok(!decodeURIComponent(page.url()).includes("通勤"));
    assert.ok(!requests.includes("/api/decisions"));
    await capture("advisor");
    console.log(width,"advisor");
    await load("/compare?mode=cross&start=1");
    await capture("first");
    await page.getByRole("button", { name:/^选择第二台/ }).click();
    await dialog.getByRole("heading", { name:"选择第二台" }).waitFor();
    await (await search("iPhone 17 Pro")).click(); await completeNavigation();
    assert.match(page.url(),/device2=iphone-17-pro/);
    assert.ok(!page.url().includes("device1="));
    await load(new URL(page.url()).pathname + new URL(page.url()).search);
    await press(page,"选择第一台");
    await dialog.getByRole("heading", { name:"选择第一台" }).waitFor();
    await (await search("iPhone Air")).click(); await completeNavigation();
    assert.deepEqual(await page.locator(".heroName").allInnerTexts(), ["iPhone Air","iPhone 17 Pro"]);
    await load("/compare?mode=cross&start=1");
    await page.locator(".slot").first().click();
    await (await search("iPhone Air")).click(); await completeNavigation();
    await capture("one");
    await page.locator(".blankdev").click();
    await (await search("iPhone 17 Pro")).click(); await completeNavigation();
    await page.locator(".poster").waitFor();
    await page.locator(".heroName").last().click();
    await press(dialog,"更换机型"); await (await search("iPhone 17")).click(); await completeNavigation();
    await capture("replace");
    assert.match(page.url(),/device2=iphone-17(?:&|$)/);
    if (mobile) await press(page,"自选机型");
    await press(page,"同系列历代"); await completeNavigation();
    await page.locator(".seriesMode").waitFor();
    await capture("series");
    await page.locator(".selectYears").click(); await press(dialog,"近 5 代"); await press(dialog,"查看对比"); await completeNavigation();
    assert.match(page.url(),/window=recent5/);
    await load("/compare/custom?category=phone&device1=iphone-air&device2=iphone-17-pro&device3=iphone-17&device4=iphone-16-pro");
    await page.waitForURL(url => url.pathname === "/compare" && url.searchParams.get("mode") === "cross");
    await page.locator(".modelsPanel").waitFor();
    assert.match(page.url(),/device4=iphone-16-pro/);
    await load("/"); await press(page,"加入对比 Galaxy S26"); await press(page,"加入对比 荣耀 Magic8 Pro");
    await page.getByRole("link",{name:"开始对比"}).click();
    await page.locator(".modelHero").first().waitFor();
    await capture("mixed");
    assert.match(await page.locator(".modelHero").first().innerText(),/Galaxy S26/);
    await load("/");
    await page.locator("#home-search").fill("Pixel 10 Pro"); await page.locator("#home-search").press("Enter");
    await page.waitForURL(/\/devices\?q=/);
    await page.locator("main").getByText("Google Pixel 10 Pro",{exact:true}).first().waitFor();
    await load("/");
    await page.locator(".trendcopy").click();
    await page.waitForURL(/metric=battery/); await page.getByRole("main").getByText("电池容量",{exact:true}).first().waitFor();
    console.log(width,"series, legacy route, gallery, search and trends passed");
  } catch (error) {
    console.error(page.url(), (await page.locator("body").innerText()).slice(0,260));
    await page.screenshot({ path:path.join(directory,width+"-error.png"), timeout:7000 }).catch(()=>{});
    throw error;
  } finally { await context.close(); }
}
try {
  for (const width of (process.argv[6] || "1440,390").split(",").map(Number)) await run(width);
  assert.deepEqual([...new Set(faults)],[]);
} finally { await browser.close(); }
