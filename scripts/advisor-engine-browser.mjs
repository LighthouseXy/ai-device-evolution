import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import path from "node:path";

const { chromium } = createRequire(import.meta.url)(process.argv[2] || "playwright");
const [executablePath, base = "http://127.0.0.1:3226", folder = ".task-tmp/advisor-browser"] = process.argv.slice(3);
assert.ok(["http://127.0.0.1:3226", "https://ai-device-evolution.vercel.app"].includes(base));
await mkdir(folder, {recursive:true});
const browser = await chromium.launch({ executablePath });
const results = [], errors = [];
async function scenario(width, upgrade) {
  const mobile = width < 700;
  const context = await browser.newContext({ viewport:{width,height:mobile ? 844 : 920}, isMobile:mobile,
    hasTouch:mobile, locale:"zh-CN", reducedMotion:"reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(40000);
  const steps = [];
  const label = width+"-"+(upgrade?"换机":"选购");
  const shot = async name => {
    await page.waitForTimeout(240);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({path:path.join(folder,label+"-"+name+".png")});
  };
  const button = name => page.getByRole("button",{name,exact:true});
  const change = async (name, action) => {
    const waiting = page.waitForResponse(r => r.url().startsWith(base+"/api/decisions") && ["POST","PATCH"].includes(r.request().method()));
    const start = performance.now();
    await action();
    const response = await waiting;
    assert.equal(response.status(),steps.length?200:201, name+" HTTP "+response.status());
    const {advisor,session} = await response.json();
    const d = advisor.decision;
    assert.equal(d.trace.policyVersion, "decision-core-3.0.0-preferences");
    assert.equal(d.trace.modelCalls,0);
    assert.equal(d.trace.agent.stopReason,"catalog");
    assert.equal(session.revision,steps.length+1);
    assert.equal(d.intentRevision,session.revision);
    assert.equal(d.budget.status,"unknown");
    assert.ok(d.recommendations.length && d.recommendations.every(row=>row.constraintResults.every(c=>c.status!=="fail")));
    await page.waitForFunction(model=>document.querySelector(".advisor-output article")?.textContent?.includes(model),d.recommendations[0].model);
    const ms = Math.round(performance.now()-start);
    const timings = await response.headerValue("server-timing");
    steps.push({name,ms,timings,serverMs:d.trace.agent.elapsedMs,revision:session.revision,
      preference:d.preference, budget:d.input.budget, devices:d.recommendations.map(r=>r.model), calls:d.trace.modelCalls});
    console.log(label, name, steps.at(-1).ms, steps.at(-1).devices.join(" / "));
    await shot(name);
    return d;
  };
  let posts = 0;
  page.on("pageerror", err=>errors.push(err.message.slice(0,120)));
  page.on("console", msg=>{if (/hydration|invalid html|cannot be a descendant/i.test(msg.text())) errors.push(msg.text().slice(0,120));});
  await page.route("**/*",async route=>{
    const r=route.request();
    if (new URL(r.url()).origin!==base) return route.abort();
    if (r.url().startsWith(base+"/api/") && r.method()!=="GET") {
      if(!r.url().startsWith(base+"/api/decisions")||!["POST","PATCH"].includes(r.method())) {
        errors.push("unexpected submission");return route.abort();
      }
      posts++;
      return route.continue({headers:{...r.headers(),"x-decision-model-limit":"0"}});
    }
    return route.continue();
  });
  try {
    const query=upgrade?"我用 iPhone 14 Pro 想换轻一点的手机":"预算5500元，256GB，拍照和游戏都要，拍照更重要";
    if(upgrade){
      await page.goto(base);
      const field=page.locator("#home-search");
      await field.fill(query);
      const choice=page.locator(".smart-panel [role=option]").first();
      await choice.waitFor();
      await choice.click();
      await page.waitForFunction(value=>document.querySelector("#advisor-intent")?.value===value,query);
      await page.locator('[data-device-id="iphone-14-pro"]').waitFor();
    } else {
      await page.goto(base+"/advisor");
      await page.locator("#advisor-intent").fill(query);
      await page.waitForFunction(()=> document.querySelector('[aria-label="预算上限"]')?.value==="5500");
    }
    assert.equal(posts,0);
    await shot("输入");
    const first=await change("结果",()=>button(upgrade?"确认评估换机":"生成推荐").click());
    if(upgrade){
      assert.deepEqual(first.input.currentDeviceIds,["iphone-14-pro"]);
      assert.ok(first.recommendations.every(row=>row.deviceId!=="iphone-14-pro"));
      assert.ok(first.assessment);
      const grip=await change("单手握持",()=>button("单手握持").click());
      assert.ok(grip.preference.grip);
      assert.deepEqual(grip.input.currentDeviceIds,["iphone-14-pro"]);
    } else {
      assert.equal(first.input.minStorageGb,256);
      assert.equal(first.input.budget.max,5500);
      assert.equal(first.preference.primary,"camera");
      const games=await change("游戏优先",()=>button("游戏优先").click());
      assert.equal(games.preference.primary,"performance");
      assert.equal(games.input.minStorageGb,256);
      assert.equal(games.input.budget.max,5500);
      assert.notDeepEqual(steps[0].devices, steps[1].devices);
      await page.locator("#advisor-followup").fill("预算增加500元，不考虑苹果");
      const next=await change("追问",()=>button("继续调整").click());
      assert.equal(next.input.budget.max,6000);
      assert.deepEqual(next.input.excludedBrands,["Apple"]);
      assert.equal(next.preference.primary,"performance");
      assert.equal(next.input.minStorageGb,256);
      assert.ok(next.recommendations.every(r=>r.brand!=="Apple"));
      await page.locator(".advisor-checks > summary").first().click();
      await page.locator(".advisor-checks[open]").first().scrollIntoViewIfNeeded();
      await shot("证据");
    }
    await page.reload();
    await page.getByText("历史结果 · 只读快照",{exact:true}).waitFor();
    assert.equal(posts,steps.length);
    await shot("刷新");
    results.push({width,upgrade,steps,posts});
  } catch (error) {
    await page.screenshot({path:path.join(folder,label+"-失败.png")}).catch(()=>{});
    throw error;
  } finally { await context.close(); }
}
try {
  for(const width of [1440,390]) for(const upgrade of [false,true]) await scenario(width,upgrade);
  assert.deepEqual(errors,[]);
} finally {
  await writeFile(path.join(folder,"checks.json"),JSON.stringify({base,results,errors},null,2));
  await browser.close();
}
