/** node tests/auto-ui.mjs [optional-screenshot-folder]
 * Same DSH_SMOKE_PLAYWRIGHT and DSH_SMOKE_BROWSER overrides as presentation-ui.mjs.
 * Compile the host's auto layouts and mount the real machine + card cascade entirely offline.
 */
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { build } from 'esbuild';

const { chromium } = createRequire(import.meta.url)(process.env.DSH_SMOKE_PLAYWRIGHT || 'playwright');
const output = process.argv[2];
if (output) await mkdir(output, { recursive: true });
const bundle = await build({
  absWorkingDir: join(import.meta.dirname, '..'),
  entryPoints: ['apps/tests/auto-preview.tsx'], bundle: true, write: false,
  platform: 'browser', format: 'iife', target: 'es2022', jsx: 'automatic', loader: { '.css': 'text' },
  define: { 'process.env.NODE_ENV': '"production"' },
  // Same scoped CSS module export as build.mjs; no alternate component styles for tests.
  plugins: [{ name: 'styles', setup(builder) {
    builder.onLoad({ filter: /\.module\.css$/ }, async ({ path }) => {
      const names = {};
      const css = (await readFile(path, 'utf8')).replace(/\.([a-zA-Z][\w-]*)/g, (_, n) =>
        '.' + (names[n] = 'dsh-ac-' + n));
      return { loader: 'js', contents: `export const text=${JSON.stringify(css)};export default ${JSON.stringify(names)}` };
    });
  } }],
});
const layout = await readFile(new URL('../apps/tests/presentation.html', import.meta.url), 'utf8');
const html = layout.split('<div id="root"')[0] + `<style>
  main[data-theme]{padding:20px;min-height:0}
  main>.mm-panel{height:auto;border:none;box-shadow:none}
</style><main data-theme="dark"><div class="mm-panel"></div></main>`;
const browser = await chromium.launch({ headless: true, executablePath: process.env.DSH_SMOKE_BROWSER,
  channel: !process.env.DSH_SMOKE_BROWSER && process.platform === 'win32' ? 'msedge' : undefined });
try {
  const page = await browser.newPage({ offline: true, reducedMotion: 'reduce', serviceWorkers: 'block', deviceScaleFactor: 1.5 });
  const errors = [];
  page.setDefaultTimeout(4000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', e => { if (e.type() === 'error') errors.push(e.text()); });
  await page.route('**/*', route => route.abort());
  await page.setContent(html);
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const panel = page.locator('[data-machine-detail-card=apps]');
  const surface = panel.locator('[data-studio-surface]');
  const select = surface.getByRole('combobox', { name: '目标模型' });
  const button = (name) => surface.getByRole('button', { name, exact: true });
  const change = button('切换');
  const phase = surface.locator('[data-phase]');
  const phaseColors = new Set();
  const expectPhase = async text => {
    assert.equal(await phase.innerText(), text);
    phaseColors.add(await phase.evaluate(el => getComputedStyle(el).color));
  };
  const calls = () => page.evaluate(() => window.studioTest.calls);
  const show = async (options = {}) => {
    await page.evaluate(options => window.studioTest.render(options), options);
    await settle();
    assert.deepEqual(errors, []);
    assert.equal(await panel.getByRole('alert').count(), 0, await panel.innerText());
    await surface.locator(':scope > *').first().waitFor();
  };
  const settle = () => page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const capture = async (name, width, theme) => {
    await page.setViewportSize({ width: width + 40, height: 1200 });
    await page.emulateMedia({ colorScheme: theme });
    await page.locator('main').evaluate((node, value) => {
      node.dataset.theme = value;
      node.style.colorScheme = value;
    }, theme);
    await settle();
    const overflow = await panel.evaluate(el =>
      [el, ...el.querySelectorAll('div, button, section, select, input')].filter(node =>
        node.getClientRects().length && node.clientWidth && node.scrollWidth > node.clientWidth + 1
      ).map(node => node.tagName + '.' + node.className + ' ' + node.scrollWidth + '/' + node.clientWidth));
    if (output) await page.locator('main').screenshot({
      path: join(output, `${name}-${width}-${theme}.png`), animations: 'disabled',
    });
    assert.deepEqual(overflow, [], `${name} at ${width}px overflows: ${overflow.join(', ')}`);
  };
  const confirm = async (target, accept) => {
    let question;
    page.once('dialog', async dialog => {
      question = dialog.message();
      if (accept) await dialog.accept();
      else await dialog.dismiss();
    });
    await target.click();
    assert.ok(question, 'Expected an explicit confirmation');
    return question;
  };

  await show();
  await expectPhase('运行中');
  assert.ok(await change.isDisabled());
  const current = 'Qwen4 UD-IQ4_NL', selected = 'Qwen3.5-9B';
  assert.deepEqual(await select.locator('option').evaluateAll(options => options.map(o => o.value)),
    ['', selected, 'Ornith 9B']);
  for (const theme of ['dark', 'light']) {
    for (const width of [760, 532, 330, 260]) {
      await capture('service', width, theme);
      const [titleBox, phaseBox, stopBox] = await Promise.all([
        surface.getByRole('heading', { name: 'Strata' }).boundingBox(), phase.boundingBox(), button('停止').boundingBox(),
      ]);
      const midpoint = box => box.y + box.height / 2;
      assert.ok(Math.abs(midpoint(titleBox) - midpoint(phaseBox)) < 2, 'Title and status must align');
      assert.ok(Math.abs(midpoint(phaseBox) - midpoint(stopBox)) < 2, 'Status and action must align');
    }
  }
  await select.selectOption(selected);
  await capture('select', 532, 'dark');
  await panel.getByRole('button', { name: '刷新应用状态' }).click();
  await settle();
  assert.equal(await select.inputValue(), selected, 'Keep a valid draft across refresh');
  assert.ok((await confirm(change, false)).includes(selected));
  assert.deepEqual(await calls(), []);
  assert.ok((await confirm(change, true)).includes(selected));
  assert.deepEqual(await calls(), [{ actionId: 'switch', input: { model: selected } }]);
  await show({ receipt: true });
  await surface.getByText(/执行完成/).waitFor();
  await surface.getByText(current, { exact: true }).waitFor();
  await show({ model: selected });
  await surface.getByText(selected, { exact: true }).waitFor();
  assert.ok(await change.isDisabled());
  await select.selectOption('Ornith 9B');
  await show({ models: [current, selected] });
  assert.equal(await select.inputValue(), '');
  assert.ok(await change.isDisabled(), 'Removed candidates cannot be submitted');
  await show({ disabled: true });
  assert.ok(await change.isDisabled() && await select.isDisabled());
  await show({ model: 'qwen-' + 'x'.repeat(128), models: ['qwen-' + 'y'.repeat(128)] });
  await capture('long-id', 260, 'light');
  console.log('PASS: both themes, 4 widths, candidate refresh, cancel, confirm, exact payload and receipt vs. evidence');

  await show();
  await confirm(button('停止'), false);
  assert.equal((await calls()).length, 1);
  await confirm(button('停止'), true);
  assert.deepEqual((await calls()).at(-1), { actionId: 'stop', input: {} });
  await show({ summary: '已停止', health: 'unknown' });
  await capture('stopped', 330, 'dark');
  await expectPhase('已停止');
  await button('启动').click();
  assert.deepEqual((await calls()).at(-1), { actionId: 'start', input: {} });
  await show({ summary: '加载中', health: 'unknown' });
  await expectPhase('加载中');
  await capture('loading', 330, 'dark');
  await show({ summary: '已停止', health: 'unhealthy' });
  await expectPhase('异常');
  assert.equal(phaseColors.size, 4, 'Running, loading, stopped and failed states need distinct colors');
  await capture('failed', 330, 'dark');
  for (const [options, expected] of [[{ stale: true }, '观测已过期'], [{ missing: true }, '暂无观测']]) {
    await show(options);
    assert.equal(await phase.innerText(), expected);
    assert.ok(await change.isDisabled() && await select.isDisabled());
    assert.equal(await surface.getByRole('button', { name: /^(启动|停止)$/ }).count(), 0);
    await capture(options.stale ? 'stale' : 'missing', 330, 'dark');
  }
  await show({ expiresIn: 650 });
  await select.selectOption(selected);
  assert.ok(await change.isEnabled());
  await phase.filter({ hasText: '观测已过期' }).waitFor();
  await settle();
  assert.ok(await change.isDisabled() && await select.isDisabled(), 'Local expiration blocks switching');
  await show({ draft: true });
  await panel.getByLabel('卡片版本').selectOption('inert');
  await panel.getByLabel('预览场景').selectOption({ label: '运行中' });
  await phase.filter({ hasText: '运行中' }).waitFor();
  assert.ok(await change.isDisabled() && await select.isDisabled() && await button('停止').isDisabled());
  assert.equal((await calls()).length, 3);
  console.log('PASS: service state, start/stop, stale and missing checks, local expiration, inert draft');

  await show({ kind: 'compare' });
  const slider = surface.getByRole('slider');
  const sync = surface.getByRole('checkbox');
  assert.equal(await surface.getByRole('slider', { name: '两卡' }).count(), 1);
  for (const theme of ['dark', 'light']) {
    for (const width of [760, 532, 330, 260]) {
      await capture('compare', width, theme);
      const [left, right] = await surface.locator('.dsh-ac-card').evaluateAll(cards =>
        cards.map(card => card.getBoundingClientRect().top));
      assert.ok(left !== undefined && right !== undefined && (width >= 532 ? left === right : left < right),
        'Expected responsive GPU grid at ' + width);
    }
  }
  assert.equal(await slider.count(), 1);
  await slider.press('ArrowRight');
  await sync.uncheck();
  assert.equal(await slider.count(), 2);
  await slider.nth(1).press('ArrowLeft');
  await capture('independent', 532, 'dark');
  await sync.check();
  assert.equal(await slider.count(), 1);
  assert.equal((await calls()).length, 3, 'Input edits alone must never admit a change');
  await button('应用').click();
  assert.deepEqual((await calls()).at(-1), { actionId: 'apply', input: { sync: true, p0: 205, p1: 205 } });
  await sync.uncheck();
  await button('应用').click();
  assert.deepEqual((await calls()).at(-1), { actionId: 'apply', input: { sync: false, p0: 205, p1: 195 } });
  await confirm(button('恢复默认'), true);
  assert.deepEqual((await calls()).at(-1), { actionId: 'reset', input: {} });
  assert.deepEqual(errors, []);
  console.log('PASS: dual GPU comparison and synchronized/independent editing');

  for (const kind of ['monitor', 'settings', 'task']) {
    await show({ kind });
    for (const theme of ['dark', 'light']) {
      for (const width of [532, 260]) await capture(kind, width, theme);
    }
    if (kind === 'monitor') {
      await surface.getByText(/79\.2/).waitFor();
      assert.equal(await surface.locator('svg polyline').count(), 1);
    } else if (kind === 'settings') {
      await surface.getByRole('radio', { name: '低延迟' }).check();
      await surface.getByRole('spinbutton').fill('32');
      await surface.getByRole('textbox').fill('');
      assert.ok(await button('应用').isDisabled(), 'An empty required field blocks submission');
      await surface.getByRole('textbox').fill('local-v2');
      await button('应用').click();
      assert.deepEqual((await calls()).at(-1), {
        actionId: 'save', input: { preset: '低延迟', batch: 32, alias: 'local-v2' },
      });
    } else {
      await surface.getByRole('spinbutton').fill('50');
      await button('运行').click();
      assert.deepEqual((await calls()).at(-1), { actionId: 'run', input: { samples: 50 } });
    }
  }
  assert.deepEqual(errors, []);
  console.log('PASS: monitor trends, required fields, choice and numeric settings, task payload');
} finally {
  await browser.close();
}
