/** node tests/auto-gallery.mjs [optional-screenshot-directory]
 * Production card renderer, offline browser, synthetic checks, recorded actions only.
 * DSH_SMOKE_PLAYWRIGHT and DSH_SMOKE_BROWSER work as in auto-ui.mjs.
 */
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { build } from 'esbuild'

const { chromium } = createRequire(import.meta.url)(process.env.DSH_SMOKE_PLAYWRIGHT || 'playwright')
const output = process.argv[2]
if (output) await mkdir(output, {recursive:true})
const bundle = await build({
  absWorkingDir: join(import.meta.dirname,'..'),
  entryPoints: ['apps/tests/auto-gallery.tsx'], bundle:true, write:false,
  platform:'browser', format:'iife', target:'es2022', jsx:'automatic', loader:{'.css':'text'},
  define: { 'process.env.NODE_ENV':'"production"' },
  // Same scoped names as build.mjs; no test rules replace the production widgets.
  plugins:[{name:'styles', setup(builder){
    builder.onLoad({filter:/\.module\.css$/}, async ({path})=>{
      const names = {}
      const css = (await readFile(path,'utf8')).replace(/\.([a-zA-Z][\w-]*)/g, (_, n) =>
        '.' + (names[n] = 'dsh-ac-' + n))
      return {loader:'js',contents:`export const text=${JSON.stringify(css)};export default ${JSON.stringify(names)}`}
    })
  }}],
})
const layout = await readFile(new URL('../apps/tests/presentation.html', import.meta.url),'utf8')
const html = layout.split('<div id="root"')[0] + `<style>
  main[data-theme]{padding:20px;min-height:0}
  main>.mm-panel{height:auto;border:none;box-shadow:none}
</style><main data-theme="dark"><div class="mm-panel"></div></main>`
const browser = await chromium.launch({ headless:true, executablePath:process.env.DSH_SMOKE_BROWSER,
  channel:!process.env.DSH_SMOKE_BROWSER && process.platform === 'win32' ? 'msedge' : undefined })

try {
  if(output) {
    const viewer=await readFile(new URL('../apps/tests/gallery-viewer.html',import.meta.url),'utf8')
    const demo=html.replace('宿主集成预览','自动设计 · 场景预览')+
      '<script>'+bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script>'+viewer
    await writeFile(join(output,'index.html'),demo)
    const viewerPage=await browser.newPage({offline:true})
    const failures=[]
    viewerPage.on('pageerror',e=>failures.push(e.message))
    viewerPage.on('request',r=>failures.push(r.resourceType()))
    await viewerPage.setContent(demo)
    await viewerPage.getByRole('slider').first().waitFor({timeout:3000})
    await viewerPage.locator('#theme').click()
    await viewerPage.locator('#controls select').selectOption('strata-stopped')
    await viewerPage.getByRole('button',{name:'启动',exact:true}).click({timeout:3000})
    await viewerPage.locator('#simulation').filter({hasText:'模拟操作'}).waitFor({timeout:3000})
    assert.deepEqual(failures,[])
    await viewerPage.close()
  }
  const page = await browser.newPage({offline:true, reducedMotion:'reduce', serviceWorkers:'block',deviceScaleFactor:1.5})
  page.setDefaultTimeout(3500)
  const errors = []
  page.on('pageerror', e=>errors.push(e.message))
  page.on('console', e=>{ if(e.type()==='error') errors.push(e.text()) })
  await page.route('**/*', route=>{ errors.push('Unexpected network request'); return route.abort() })
  await page.setContent(html)
  await page.addScriptTag({content:bundle.outputFiles[0].text})
  const panel = page.locator('[data-machine-detail-card=apps]')
  const surface = panel.locator('[data-studio-surface]')
  const button = name=>surface.getByRole('button',{name,exact:true})
  const calls = ()=>page.evaluate(()=>window.gallery.calls)
  const settle = ()=>page.evaluate(async ()=>{
    await document.fonts.ready
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
  })
  async function show(name, observations, status) {
    await page.evaluate(args=>window.gallery.render(...args), [name, observations, status])
    await settle()
    assert.deepEqual(errors, [], name)
    assert.equal(await surface.count(), 1, name)
    assert.doesNotMatch(await panel.innerText(), /应用暂不可用|尚未纳管应用/, name)
  }
  async function resize(width,theme) {
    await page.setViewportSize({width:width+40,height:1200})
    await page.emulateMedia({colorScheme:theme})
    await page.locator('main').evaluate((el,theme)=>{
      el.dataset.theme = theme
      el.style.colorScheme = theme
    }, theme)
  }
  async function checkGeometry(context, width) {
    const { actual, problems } = await panel.evaluate(root=>{
      const frame = root.getBoundingClientRect()
      const problems = []
      for(const el of [root,...root.querySelectorAll('div,section,fieldset,figure,details,summary,label,select,button,input')]){
        const box = el.getBoundingClientRect()
        if(!box.width || !box.height) continue
        const css = getComputedStyle(el)
        const clipped = css.overflowX === 'visible' && el.clientWidth && el.scrollWidth > el.clientWidth + 1
        if(clipped || box.left < frame.left-1 || box.right > frame.right+1)
          problems.push([el.tagName,el.className,box.left,box.right,el.scrollWidth,el.clientWidth])
      }
      return {actual:frame.width,problems}
    })
    assert.ok(Math.abs(actual-width) <= 1, context + ' did not exercise the requested container width (' + actual + ')')
    assert.deepEqual(problems, [], context + ' horizontal overflow: ' + JSON.stringify(problems))
  }
  async function confirm(control, ok) {
    let message
    page.once('dialog', async dialog=>{
      message=dialog.message()
      if(ok) await dialog.accept()
      else await dialog.dismiss()
    })
    await control.click()
    assert.ok(message, 'action must ask before issuing a change')
    return message
  }
  async function expand(label) {
    const summary = surface.locator('details:not([open]) > summary').filter({hasText:label})
    await summary.first().click()
    await settle()
  }

  const cases = await page.evaluate(()=>window.gallery.cases)
  assert.equal(new Set(cases.map(example=>example.type)).size,12,'exercise every profile')
  let rendered=0
  for(const theme of ['dark','light']){
    for(const width of [260,532,760]){
      await resize(width,theme)
      for(const {name,title} of cases) {
        const context = `${name}-${width}-${theme}`
        await show(name)
        assert.ok(await surface.getByRole('heading',{name:title,exact:true}).isVisible(),context)
        if(output) await page.locator('main').screenshot({path:join(output,context+'.png'),animations:'disabled'})
        await checkGeometry(context,width)
        if(name==='storage'||name==='settings'){
          const label = name==='storage' ? '累计写入' : '线程数'
          assert.ok(!(await surface.innerText()).includes(label),context+' secondary content starts collapsed')
          await expand(name==='storage' ? /更多指标/ : /更多设置/)
          assert.ok((await surface.innerText()).includes(label),context+' overflow content remains reachable')
          await checkGeometry(context+' expanded',width)
        }
        rendered++
      }
    }
  }
  assert.deepEqual(await calls(), [],'passive display and disclosure must never dispatch')
  console.log(`PASS ${cases.length} scenarios · 12 profiles · ${rendered} renders (260 / 532 / 760, light + dark)`)

  await resize(260,'dark')
  for (const [name,phase,action] of [
    ['strata-stopped','已停止','启动'],['strata-running','运行中','停止'],
    ['strata-loading','加载中','停止'],['strata-failed','异常'],['strata-missing','暂无观测'],
  ]){
    await show(name)
    assert.equal(await surface.locator('[data-phase]').innerText(),phase)
    assert.equal(await surface.getByRole('combobox').count(),0,'No model API: no picker')
    assert.match(await surface.innerText(),/Qwen4 UD-IQ4_NL/)
    for(const label of ['启动','停止']) assert.equal(await button(label).isVisible(),label===action,name+' / '+label)
    if(name==='strata-loading') assert.match(await surface.innerText(),/63/)
    if(name==='strata-failed') assert.match(await surface.innerText(),/显存不足，模型加载失败/)
  }
  await show('inference-failed')
  assert.ok(await button('重试').isVisible())
  await confirm(button('重试'),false)
  const picker=surface.getByRole('combobox',{name:'目标模型'})
  for (const name of ['inference-expired','inference-loading','inference-stopped']) {
    await show(name)
    assert.ok(await picker.isDisabled(),name+' should not offer candidates')
    assert.ok(await button('切换').isDisabled(),name+' should not dispatch a switch')
  }
  await show('inference-models')
  await surface.getByRole('searchbox').fill('1023')
  assert.deepEqual(await picker.locator('option').evaluateAll(opts=>opts.map(o=>o.value)),['','checkpoint-1023'])
  assert.ok(await button('切换').isDisabled(),'search alone cannot switch models')
  await picker.selectOption('checkpoint-1023')
  assert.ok(await button('切换').isEnabled())
  for(const status of [
    {summary:'加载中',health:'unknown'}, {summary:'已停止',health:'unknown'},
    {summary:'状态未知',health:'unknown'}, {summary:'运行中',health:'unhealthy'}, {stale:true},
  ]) {
    await show('inference-models',undefined,status)
    assert.ok(await picker.isDisabled(),JSON.stringify(status))
    assert.ok(await button('切换').isDisabled(),'a prior selection cannot bypass the service state gate')
  }
  await show('inference-models')
  await picker.selectOption('checkpoint-1023')
  assert.match(await confirm(button('切换'),false),/checkpoint-1023/)
  assert.deepEqual(await calls(),[])
  await confirm(button('切换'),true)
  assert.deepEqual(await calls(),[{actionId:'switch',input:{model:'checkpoint-1023'}}])
  console.log('PASS lifecycle, progress, error, missing/expired evidence, long model search, confirmation')

  await show('gpu-throttle')
  const hot = surface.locator('[data-warning=true]')
  assert.equal(await hot.count(),1)
  assert.match(await hot.innerText(),/GPU 1/)
  assert.match(await hot.innerText(),/502/)
  assert.equal(await surface.getByRole('slider').count(),1)
  await surface.getByRole('checkbox').uncheck()
  assert.equal(await surface.getByRole('slider').count(),2)
  await surface.getByRole('slider').nth(1).press('ArrowLeft')
  await button('应用').click()
  assert.deepEqual((await calls()).at(-1),{actionId:'apply',input:{sync:false,p0:220,p1:215}})
  await show('resources')
  assert.match(await surface.innerText(),/47\s*\/\s*128\s*GiB/)
  await show('cluster')
  assert.equal(await surface.getByRole('heading',{name:/^Node /}).count(),3)
  assert.match(await hot.innerText(),/Node 5/,'an alert outside the first two groups must keep its place on screen')
  await surface.getByRole('button',{name:/其余/}).click()
  assert.equal(await surface.getByRole('heading',{name:/^Node /}).count(),6)
  await checkGeometry('cluster expanded',260)
  await show('network')
  await expand(/更多指标/)
  assert.equal(await surface.locator('svg polyline').count(),1)
  await show('monitor')
  assert.match(await surface.innerText(),/78\.3/)
  assert.equal(await surface.locator('svg polyline').count(),1)
  await show('storage')
  assert.match(await surface.innerText(),/可用/)
  assert.ok(await surface.locator('.dsh-ac-metric:visible').count()<=5)
  await expand(/更多指标/)
  assert.equal(await surface.locator('.dsh-ac-metric:visible').count(),12)
  console.log('PASS hot GPU, linked sliders, dynamic memory capacity, trends and 12-metric budget')

  await show('containers-expired')
  assert.equal(await surface.getByRole('button',{name:/重启/,disabled:false}).count(),0)
  await show('containers')
  const rows=surface.getByRole('listitem')
  assert.equal(await rows.count(),3)
  assert.match(await rows.first().innerText(),/worker-7/,'a late warning takes precedence')
  await surface.getByRole('button',{name:/展开其余/}).click()
  assert.equal(await rows.count(),6)
  await checkGeometry('container list expanded',260)
  const restart=rows.first().getByRole('button',{name:/重启/})
  const before=await calls()
  assert.match(await confirm(restart,false),/worker-7/)
  assert.deepEqual(await calls(),before)
  await confirm(restart,true)
  assert.deepEqual((await calls()).at(-1),{actionId:'restartOne',input:{id:'container-14'}})
  await show('queue')
  assert.equal(await rows.count(),2)
  assert.equal(await surface.getByRole('button').count(),0,'read-only queue')
  await show('jobs')
  const table = surface.getByRole('table')
  assert.match(await table.innerText(),/clip-02.mkv/)
  assert.doesNotMatch(await table.innerText(),/clip-07.mkv/)
  await button('全部 7 行').click()
  assert.match(await table.innerText(),/clip-07.mkv/)
  await checkGeometry('all jobs',260)
  await show('task')
  await surface.getByRole('spinbutton').fill('44')
  await button('运行').click()
  assert.deepEqual((await calls()).at(-1),{actionId:'run',input:{samples:44}})

  await show('table-corrupt')
  assert.match(await surface.innerText(),/执行中/)
  assert.ok(await button('取消任务').isEnabled())
  await confirm(button('取消任务'),false)
  await show('table-corrupt',{active:1,jobs:'temporarily-unavailable'})
  assert.ok(await button('取消任务').isEnabled())
  await show('table-corrupt',{active:1,jobs:[{name:'build-2',state:'运行中'}]})
  assert.match(await table.innerText(),/build-2/,'a transient malformed table must recover on refresh')
  await show('sparkline-corrupt')
  assert.match(await surface.innerText(),/12034/)
  assert.ok(await button('运行').isEnabled())
  await show('sparkline-corrupt',{requests:12035,samples:{error:'timeout'}})
  await button('运行').click()
  assert.deepEqual((await calls()).at(-1),{actionId:'run',input:{}})
  await show('sparkline-corrupt',{requests:12036,samples:[14,15,19,21]})
  assert.ok(await surface.locator('svg polyline[points*=","]').isVisible(),'a bad series must recover on refresh')
  console.log('PASS corrupt rows and malformed trend samples do not break unrelated controls or later updates')

  await show('settings-static')
  assert.ok(await surface.getByRole('checkbox',{name:'完成后验证'}).isVisible(),'unverified initial values must stay visible')
  assert.equal(await surface.locator('details > summary').filter({hasText:/更多设置/}).count(),0)
  await show('settings')
  const contextInput = surface.getByRole('spinbutton',{name:'上下文'})
  const concurrency = surface.getByRole('slider')
  assert.ok(await surface.getByRole('radio',{name:'高吞吐'}).isChecked())
  assert.equal(await contextInput.inputValue(),'49152')
  assert.equal(await concurrency.inputValue(),'6')
  await surface.getByRole('radio',{name:'低延迟'}).check()
  await concurrency.press('ArrowRight')
  await surface.getByRole('checkbox',{name:'缓存前缀'}).uncheck()
  const updated = {policy:'均衡',slots:9,context:65536,batch:256,threads:12,mmap:false}
  await show('settings',{...updated,slots:15})
  assert.ok(await button('应用').isDisabled(),'out-of-range current value blocks submission')
  await show('settings',{...updated,threads:null})
  assert.ok(await button('应用').isDisabled(),'invalid collapsed current value blocks submission')
  await show('settings',updated,{stale:true})
  assert.ok(await button('应用').isDisabled(),'expired observations cannot be silently resubmitted')
  await show('settings',updated)
  assert.equal(await contextInput.inputValue(),'65536','an untouched value follows the server')
  assert.equal(await concurrency.inputValue(),'7','a pending change survives the update')
  assert.ok(await surface.getByRole('radio',{name:'低延迟'}).isChecked())
  await expand(/更多设置/)
  assert.equal(await surface.getByRole('spinbutton',{name:'批量大小'}).inputValue(),'256')
  assert.equal(await surface.getByRole('spinbutton',{name:'线程数'}).inputValue(),'12')
  assert.ok(!await surface.getByRole('checkbox',{name:'内存映射'}).isChecked())
  await surface.getByRole('spinbutton',{name:'线程数'}).fill('16')
  await surface.locator('details[open] > summary').filter({hasText:/更多设置/}).click()
  await button('应用').click()
  assert.deepEqual((await calls()).at(-1),{actionId:'apply',input:{
    policy:'低延迟',concurrency:7,cache:false,name:'local',context:65536,batch:256,threads:16,memory:false,
  }})
  assert.deepEqual(errors,[])
  console.log('PASS warning-first row identity, denied stale actions, read-only queue, job table, typed inputs incl. hidden edits')

} finally {
  await browser.close()
}
