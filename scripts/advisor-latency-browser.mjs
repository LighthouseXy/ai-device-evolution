import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const { chromium } = createRequire(import.meta.url)(process.argv[2] || "playwright");
const [executablePath, base = "http://127.0.0.1:3226", folder = ".task-tmp/advisor-network"] = process.argv.slice(3);
assert.ok(["http://127.0.0.1:3226", "https://ai-device-evolution.vercel.app"].includes(base));
await mkdir(folder, {recursive:true});
const browser = await chromium.launch({executablePath});
const results = [];
try {
  for (const width of [390,390,1440,390]) {
    const page = await browser.newPage({
      locale:"zh-CN", viewport:{width,height:width===390?844:920}, hasTouch:width===390, isMobile:width===390,
      extraHTTPHeaders:{"X-Decision-Model-Limit":"0"}, reducedMotion:"reduce",
    });
    page.setDefaultTimeout(45000);
    const run = results.length / 2 + 1;
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    let posts = 0;
    page.on("request", req => {
      if (req.url().startsWith(base+"/api/decisions") && req.method() !== "GET") posts++;
    });
    await page.goto(base);
    const query = "我用 iPhone 14 Pro 想换轻一点的手机";
    await page.locator("#home-search").fill(query);
    await page.locator(".smart-panel [role=option]").first().click();
    await page.waitForFunction(q => document.querySelector("#advisor-intent")?.value === q,query);
    await page.locator('[data-device-id="iphone-14-pro"]').waitFor();
    assert.equal(posts,0);
    for (const [index,name] of ["确认评估换机","单手握持"].entries()) {
      const button = page.getByRole("button",{name,exact:true});
      await button.scrollIntoViewIfNeeded();
      const waiting = page.waitForResponse(r => r.url().startsWith(base+"/api/decisions") && r.request().method()===(index ? "PATCH" : "POST"));
      await button.evaluate(el => el.addEventListener("click", () => {
        performance.clearResourceTimings();
        const start = performance.now();
        window.measured = new Promise(resolve => {
          const old = document.querySelector(".advisor-output article");
          const obs = new MutationObserver(() => {
            const card = document.querySelector(".advisor-output article");
            if (!card || card===old) return;
            obs.disconnect();
            requestAnimationFrame(()=>requestAnimationFrame(()=>resolve({start,end:performance.now()})));
          });
          obs.observe(document.body,{childList:true,subtree:true});
        });
      }, {once:true,capture:true}));
      await button.click();
      const res = await waiting;
      assert.equal(res.status(),index ? 200 : 201);
      const data = await res.json();
      const d = data.advisor.decision;
      assert.equal(d.trace.modelCalls,0);
      assert.equal(data.session.revision,index+1);
      assert.deepEqual(d.input.currentDeviceIds,["iphone-14-pro"]);
      assert.ok(d.assessment && d.recommendations.length && d.recommendations.every(r=>r.deviceId!=="iphone-14-pro"));
      if(index)assert.ok(d.preference.grip);
      await page.locator(".advisor-output article").first().waitFor();
      const timings = await page.evaluate(async()=>{
        const {start,end} = await Promise.race([window.measured,new Promise((_,reject)=>setTimeout(()=>reject(Error("Missing updated result")),10000))]);
        const entry = performance.getEntriesByType("resource").find(e=>e.name.startsWith(location.origin+"/api/decisions"));
        const ms = n=>Math.round(n);
        return {total:ms(end-start),dispatch:ms(entry.startTime-start),connection:ms(entry.connectEnd-entry.connectStart),
          wait:ms(entry.responseStart-entry.startTime),download:ms(entry.responseEnd-entry.responseStart),
          display:ms(end-entry.responseEnd),protocol:entry.nextHopProtocol,transfer:entry.transferSize,
          encoded:entry.encodedBodySize,decoded:entry.decodedBodySize};
      });
      const headers = res.headers();
      const route = (headers["x-vercel-id"] || "").split("::").filter(part=>/^[a-z]{3}\d+$/.test(part));
      const row = {run,width,name,...timings,route,timing:headers["server-timing"],encoding:headers["content-encoding"],engine:d.trace.agent.elapsedMs,
        models:d.recommendations.map(r=>r.model),calls:d.trace.modelCalls};
      results.push(row);
      console.log(JSON.stringify(row));
      await page.screenshot({path:path.join(folder,run+"-"+name+".png")});
    }
    assert.equal(posts,2);
    assert.deepEqual(errors,[]);
    await page.context().close();
  }
} finally {
  await writeFile(path.join(folder,"timing.json"),JSON.stringify(results,null,2));
  await browser.close();
}
