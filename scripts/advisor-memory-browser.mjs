import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const { chromium } = createRequire(import.meta.url)(process.argv[2] || "playwright");
const [executablePath, base = "http://127.0.0.1:3226", folder = ".task-tmp/memory-browser"] = process.argv.slice(3);
assert.ok(["http://127.0.0.1:3226","https://ai-device-evolution.vercel.app"].includes(base));
await mkdir(folder, { recursive:true });
const browser = await chromium.launch({executablePath});
const report = [], errors = [];
async function scenario(upgrade) {
  const width = upgrade ? 390 : 1440;
  const label = upgrade ? "手机换机" : "电脑选购";
  const context = await browser.newContext({viewport:{width,height:upgrade ? 844 : 940},hasTouch:upgrade,
    isMobile:upgrade, reducedMotion:"reduce",locale:"zh-CN"});
  const requests = [], times = [], tokens = [];
  context.on("page",p => p.on("pageerror",err => errors.push(err.message.slice(0,140))));
  await context.route("**/*",r=>{
    const req = r.request(), url = new URL(req.url());
    if (url.origin !== base) return r.abort();
    if (req.method() === "GET") return r.continue();
    if (!url.pathname.startsWith("/api/decisions") || !["POST","PATCH","DELETE"].includes(req.method())) {
      errors.push("未知写入"); return r.abort();
    }
    requests.push(req.method());
    return r.continue({headers:{...req.headers(),"x-decision-model-limit":"0"}});
  });
  const open = async (url = "/advisor") => {
    const p = await context.newPage();
    p.setDefaultTimeout(24000);
    await p.goto(base + url,{waitUntil:"load"});
    return p;
  };
  let page = await open();
  const button = name => page.getByRole("button",{name, exact:true});
  const click = name => button(name).click();
  const amount = () => page.getByLabel("预算上限",{exact:true}).inputValue();
  const submit = upgrade ? "确认评估换机" : "生成推荐";
  const shot = async name=>{
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));
    await page.screenshot({path:path.join(folder,label+"-"+name+".png")});
  };
  const run = async (name,method="POST")=>{
    const response = page.waitForResponse(r=>r.url().startsWith(base+"/api/decisions") && r.request().method()===method);
    const start = performance.now();
    await click(name);
    const res = await response;
    assert.ok(res.ok(),method+" "+res.status());
    const {advisor,session,token} = await res.json();
    if (token) tokens.push(token);
    if (method==="DELETE") return;
    const d = advisor.decision;
    assert.equal(d.trace.modelCalls,0);
    await page.locator("#advisor-followup").waitFor();
    await page.locator(".advisor-output article").first().waitFor();
    times.push({name,ms:Math.round(performance.now()-start),revision:session.revision,calls:d.trace.modelCalls});
    return d;
  };
  const reuse = async ()=>{
    const before = requests.length;
    await click("修改需求");
    await button(submit).waitFor();
    const start = performance.now();
    await click(submit);
    await page.getByText("已复用上次推荐",{exact:true}).waitFor({timeout:5000});
    await page.locator("#advisor-followup").waitFor();
    await page.locator(".advisor-output article").first().waitFor();
    times.push({name:"复用",ms:Math.round(performance.now()-start),requests:requests.length-before});
    assert.equal(requests.length,before);
    console.log(label,times.at(-1));
  };
  try {
    const query = upgrade ? "想换轻一点的手机" : "预算5500元，256GB，拍照优先";
    if (upgrade) {
      await click("评估换机");
      await page.getByRole("combobox",{name:"当前使用的设备"}).fill("iPhone 14 Pro");
      await page.getByRole("option",{name:/iPhone 14 Pro/}).first().click();
      await page.locator('[data-device-id="iphone-14-pro"]').waitFor();
    }
    await page.locator("#advisor-intent").fill(query);
    if (!upgrade) await click("游戏");
    const saved = () => page.evaluate(()=>Object.entries(localStorage).filter(([k])=>k.startsWith("advisor:preferences:")));
    assert.deepEqual(await saved(),[]);
    await click("记住偏好");
    await page.getByText("已保存到此浏览器。").waitFor();
    const values = await saved();
    assert.equal(values.length,1);
    assert.ok(!values[0][1].includes(query));
    await shot("已记住");
    assert.equal(requests.length,0);
    const first = await run(submit);
    if (upgrade) assert.deepEqual(first.input.currentDeviceIds,["iphone-14-pro"]);
    else assert.equal(first.input.budget.max,5500);
    await reuse();
    await shot("复用");
    if (!upgrade) {
      await page.locator("#advisor-followup").fill("预算增加500元，不考虑苹果");
      const next = await run("继续调整","PATCH");
      assert.equal(next.intentRevision,2);
      assert.equal(next.input.budget.max,6000);
      assert.deepEqual(next.input.excludedBrands,["Apple"]);
      await click("更新偏好");
      assert.equal(JSON.parse((await saved())[0][1]).budgetMax,6000);
      await reuse();
      await click("修改需求");
      await page.locator("#advisor-intent").fill("预算6500元，256GB，拍照优先");
      assert.equal((await run(submit)).input.budget.max,6500);
    } else {
      const refreshed = await run("重新生成");
      assert.notEqual(refreshed.decisionId,first.decisionId);
      await reuse();
      const grip = await run("单手握持","PATCH");
      assert.ok(grip.preference.grip);
      assert.equal(grip.intentRevision,2);
    }
    const stored = await page.evaluate(()=>JSON.stringify([sessionStorage,localStorage]));
    assert.ok(tokens.length && tokens.every(token=>!stored.includes(token)));
    await run("结束会话","DELETE");
    await page.getByText("历史结果 · 只读快照",{exact:true}).waitFor();
    await click("修改需求");
    await run(submit);
    const total = requests.length;
    const firstTab = page;
    page = await open();
    await page.locator("#advisor-intent").waitFor();
    if (upgrade) {
      assert.equal(await button("套用偏好").count(),0);
      await click("评估换机");
      await page.getByRole("combobox",{name:"当前使用的设备"}).waitFor();
    }
    await button("套用偏好").waitFor();
    await click("套用偏好");
    if (upgrade) {
      await page.locator('[data-device-id="iphone-14-pro"]').waitFor();
      await button("移除场景 减轻重量").waitFor();
    } else {
      assert.equal(await amount(),"6000");
      assert.equal(await button("游戏").getAttribute("aria-pressed"),"true");
      await page.getByRole("button",{name:/移除排除品牌 Apple/}).waitFor();
      await page.locator(".advisor-equipment select").selectOption("tablet");
      assert.equal(await page.locator(".advisor-memory").getByText(/已记住/).count(),0);
      await page.locator(".advisor-equipment select").selectOption("phone");
    }
    assert.equal(await page.locator("#advisor-intent").inputValue(),"");
    await shot("跨页套用");
    if (!upgrade) {
      page = await open("/");
      await page.locator("#home-search").fill("预算4500元，512GB，拍照优先");
      await page.locator(".smart-panel [role=option]").filter({hasText:/按需求选购/}).first().click();
      await button("套用偏好").waitFor();
      await click("套用偏好");
      assert.equal(await amount(),"4500");
      await page.getByRole("button",{name:/移除最低存储.*512/}).waitFor();
    }
    await page.locator(".advisor-memory summary").click();
    await click("清除记忆");
    assert.deepEqual(await saved(),[]);
    await firstTab.locator(".advisor-memory").getByRole("button",{name:"记住偏好"}).waitFor();
    assert.equal(requests.length,total);
    if (!upgrade) {
      await context.addInitScript(()=>Object.defineProperty(window,"localStorage",{get(){throw new Error("blocked");}}));
      page = await open();
      await click("记住偏好");
      await page.getByText(/无法更改本机偏好/).waitFor();
      assert.ok(await button(submit).isEnabled());
    }
    report.push({label,requests,times});
    console.log(label,requests);
  } catch (error) {
    console.log(label,requests,times);
    await shot("失败").catch(()=>{});
    throw error;
  } finally {await context.close();}
}
try {
  await scenario(false);
  await scenario(true);
  assert.deepEqual(errors,[]);
  await writeFile(path.join(folder,"report.json"),JSON.stringify({base,report,errors},null,2));
} finally {await browser.close();}
