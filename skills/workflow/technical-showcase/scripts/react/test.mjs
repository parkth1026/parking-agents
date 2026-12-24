import { chromium } from "playwright-core"
import assert from "node:assert/strict"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

// 只用 Playwright 内置 headless shell。系统 Chrome/Edge 的新 profile 在 Chromium 153+ 会触发一次
// Windows 登录失败计数，多次后账户被锁（https://issues.chromium.org/issues/541310282）。
const browser = await chromium.launch({ headless: true })
const errorsOf = page => {
  const errors = []
  page.on("pageerror", e=>errors.push(e.message))
  page.on("console", m=>{if(m.type()==="error") errors.push(m.text().slice(0,240))})
  page.on("request", r=>{if(/^https?:/.test(r.url())) errors.push(r.url())})
  return errors
}
const widths = [320,390,768,1440]

// 等两帧。视口、语言和锚点变化后的布局、ResizeObserver 回调和滚动都在帧内完成，之后的读数才作数。
const settled = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))

async function headerIssues(page) {
  const header = page.locator("header").first()
  if (!await header.count()) return []
  await settled(page)
  const at = await page.evaluate(() => `（${document.documentElement.lang}，${innerWidth} px）`)
  const issues = await header.evaluate((h, at) => {
    const px = n => Math.round(n * 100) / 100
    return [...h.querySelectorAll("a,button,[role=button],[role=tab],[role=link]")].flatMap(el => {
      const r = el.getBoundingClientRect()
      return el.getClientRects().length && (r.width < 44 || r.height < 44)
        ? [`页头点击目标小于 44×44 px：${el.tagName} ${px(r.width)}×${px(r.height)} px ${el.innerText.trim().slice(0,30)}${at}`] : []
    })
  }, at)
  for (const link of await header.locator("nav a").all()) {
    if (!await link.isVisible()) continue
    await link.click()
    await settled(page)
    issues.push(...await link.evaluate((a, at) => {
      const header = document.querySelector("header"), target = document.getElementById(a.hash.slice(1))
      return target && !target.contains(header) && target.getBoundingClientRect().top < header.getBoundingClientRect().bottom - 1
        ? [`导航目标被页头遮住：${a.hash}${at}`] : []
    }, at))
  }
  return issues
}

// 交付文件检查，入口 npm test -- <文件.html>。
async function checkDeliverable(file) {
  const page = await browser.newPage({offline:true, reducedMotion:"reduce"})
  const errors = errorsOf(page)
  const issues = []
  page.setDefaultTimeout(3000)
  await page.goto(pathToFileURL(resolve(file)).href)
  const langs = await page.locator("[data-lang]").evaluateAll(els=>[...new Set(els.map(el=>el.dataset.lang))])
  for (const lang of langs.length ? langs : [null]) {
    if (lang) {
      await page.click('[data-lang="'+lang+'"]')
      const switched = await page.waitForFunction(l=>document.documentElement.lang===l, lang).then(()=>true, ()=>false)
      if (!switched) issues.push("语言切换后 html[lang] 不是 " + lang)
    }
    for (const width of widths) {
      await page.setViewportSize({width,height:900})
      await page.evaluate(async()=>{await Promise.all([...document.images].map(i=>i.decode().catch(()=>{})))})
      issues.push(...await page.evaluate(()=>[...document.querySelectorAll("html,body,header,main,section,nav,button,[role=tablist]")]
        .filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.tagName+":"+(el.innerText||"").slice(0,50))))
      issues.push(...await headerIssues(page))
    }
  }
  if (!langs.length) issues.push("页面没有 [data-lang] 语言按钮")
  issues.push(...errors)
  await page.close()
  const unique = [...new Set(issues)]
  console.log(JSON.stringify({file:resolve(file), languages:langs, issues:unique}, null, 1))
  return unique.length === 0
}

let ok = true
try {
  if (process.argv[2]) ok = await checkDeliverable(process.argv[2])
  else for (const name of ["comparison","process","capability"]) {
    const url = new URL("../../dist/"+name+".html",import.meta.url).href
    const page = await browser.newPage({offline:true, reducedMotion:"reduce"})
    const errors = errorsOf(page)
    page.setDefaultTimeout(3000)
    await page.goto(url)
    await page.waitForSelector("h1")
    assert.deepEqual(await page.locator("[data-lang]").evaluateAll(els=>els.map(el=>el.dataset.lang)),["en","zh-CN"])
    for(const lang of ["en","zh-CN"]){
      await page.click('[data-lang="'+lang+'"]')
      await page.waitForSelector('html[lang="'+lang+'"] h1')
      if(lang==="zh-CN") assert.match(await page.locator("h1").innerText(),/[\u4e00-\u9fff]/)
      for (const width of [320,390,768,1024,1440]){
        await page.setViewportSize({width,height:900})
        const issues=await page.evaluate(async()=>{
          await Promise.all([...document.images].map(i=>i.decode()))
          return [...document.querySelectorAll("html,header,.route,.choices,[role=tablist],button")]
            .filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.tagName+":"+el.innerText.slice(0,50))
        })
        assert.deepEqual(issues,[],[name,lang,width,issues].join(" "))
        if(lang==="en" && process.env.SCREENSHOTS && [390,1440].includes(width))
          await page.screenshot({path:"dist/"+name+width+".jpg",fullPage:true})
        assert.deepEqual(await headerIssues(page),[],[name,lang,width].join(" "))
      }
    }
    await page.goto(url)
    await page.waitForSelector('html[lang="en"] h1')
    if(name==="comparison"){
      const images=page.locator(".frame img")
      const before=await images.evaluateAll(els=>els.map(i=>i.src))
      await page.locator(".choices label").last().click()
      assert((await images.evaluateAll(els=>els.map(i=>i.src))).every((src,i)=>src!==before[i]))
      await page.getByText("2×",{exact:true}).click()
      await page.getByText("→",{exact:true}).click()
      assert.deepEqual(await images.evaluateAll(els=>els.map(i=>i.style.transformOrigin)),["70% 50%","70% 50%"])
      const frame=page.locator(".frame").first()
      await frame.scrollIntoViewIfNeeded()
      const box=await frame.boundingBox()
      const x=box.x+box.width/2, y=box.y+box.height/2
      await page.mouse.move(x,y)
      await page.mouse.down()
      await page.mouse.move(x+50,y+20,{steps:5})
      await page.mouse.up()
      const positions=await images.evaluateAll(els=>els.map(i=>i.style.transformOrigin))
      assert.equal(positions[0],positions[1])
      assert.notEqual(positions[0],"70% 50%")
      await page.getByText("Wipe",{exact:true}).click()
      const slider=page.getByRole("slider")
      await slider.press("ArrowRight")
      await page.click('[data-lang="zh-CN"]')
      assert.equal(await slider.getAttribute("aria-valuenow"),"51")
      await page.getByText("重置",{exact:true}).click()
      assert.equal(await slider.getAttribute("aria-valuenow"),"50")
    }
    if(name==="process"){
      await page.getByRole("tab").last().click()
      assert.equal(await page.getByRole("tabpanel").locator("img").getAttribute("alt"),"Materials")
      await page.getByText("More views",{exact:true}).click()
      assert.equal(await page.locator('[data-slot="card"]').count(),3)
    }
    if(name==="capability") assert.equal(await page.locator('[data-slot="card"]').count(),3)
    assert.deepEqual(errors,[])
    console.log(name,"offline OK")
    await page.close()
  }
} finally { await browser.close() }
if (!ok) process.exit(1)
