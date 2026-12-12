/** Render the same studio stylesheet and live React controls without a GPU or SSH target. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)(process.env.DSH_SMOKE_PLAYWRIGHT || 'playwright');
const browser = await chromium.launch({ headless: true, executablePath: process.env.DSH_SMOKE_BROWSER });
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 960 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(new URL('../preview/presentation.html', import.meta.url).href);
  page.setDefaultTimeout(5000);
  const panel = page.locator('.mm-panel');
  const sync = panel.getByRole('checkbox');
  for (const theme of ['dark', 'light']) {
    if (theme === 'light') await page.getByText('切换主题').click();
    for (const narrow of [false, true]) {
      if (narrow) await page.getByText('切换宽窄').click();
      const [gpu0, gpu1] = await Promise.all(
        ['GPU 0', 'GPU 1'].map((text) => panel.getByText(text, { exact: true }).boundingBox()),
      );
      assert.ok(gpu0 && gpu1);
      assert.equal(narrow ? gpu0.x === gpu1.x : gpu0.y === gpu1.y, true, 'Cards must stack only when narrow');
      assert.equal(await panel.getByRole('meter').count(), 4);
      assert.equal(await panel.getByText('170 / 300 W', { exact: true }).count(), 1);
      assert.ok(
        await sync.evaluate(
          (e) => e.offsetWidth === e.offsetHeight && e.offsetWidth >= 14 && e.offsetWidth < 24,
        ),
      );
      for (const checked of [true, false, true]) {
        await sync.setChecked(checked);
        assert.equal(await panel.getByRole('slider').count(), checked ? 1 : 0);
        assert.equal(await panel.getByRole('spinbutton').count(), checked ? 0 : 2);
        assert.ok(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), 'Panel overflow');
      }
      if (narrow) await page.getByText('切换宽窄').click();
    }
    await panel.getByLabel('卡片版本').selectOption('draft');
    const scenario = panel.getByLabel('预览场景');
    await scenario.selectOption({ label: '异常' });
    await panel.locator('[data-warning=true]').waitFor();
    assert.equal(await panel.locator('[data-warning=true]').count(), 1);
    await scenario.selectOption({ label: '过期' });
    assert.equal(await panel.locator('[data-warning=true]').count(), 0);
    await panel.getByLabel('卡片版本').selectOption('');
    await sync.waitFor();
    console.log('PASS: presentation, controls, warning and expired state (' + theme + ')');
  }
  for (const demo of ['panel', 'settings', 'compare']) {
    await page.goto(new URL('../preview/presentation.html?demo=' + demo, import.meta.url).href);
    const surface = panel.locator('[data-studio-surface]');
    const heading = surface.getByRole('heading', { level: 3 });
    const status = surface.locator('summary').filter({ hasText: '健康' });
    await heading.waitFor();
    await status.waitFor();
    for (const theme of ['dark', 'light']) {
      if (theme === 'light') await page.getByText('切换主题').click();
      for (const width of [760, 532, 350, 292]) {
        await panel.evaluate((el, width) => (el.style.width = width + 'px'), width);
        const [h, s] = await Promise.all([heading.boundingBox(), status.boundingBox()]);
        assert.ok(
          h && s && Math.abs(h.y + h.height / 2 - s.y - s.height / 2) < 2,
          'Heading aligns with host status',
        );
        assert.ok(
          await surface.evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
          'Surface must fit ' + width,
        );
        if (demo === 'panel') {
          const values = await surface.locator('[data-layout=metrics] strong').evaluateAll((elements) =>
            elements.map((e) => {
              const { right, y } = e.getBoundingClientRect();
              return { right, y };
            }),
          );
          assert.equal(values.length, 3);
          for (const box of values) {
            const key = width >= 532 ? 'y' : 'right';
            assert.ok(Math.abs(box[key] - values[0][key]) < 1, 'Figures must share a baseline or right edge');
          }
          const disclosure = surface.getByText('运行模型', { exact: true });
          await disclosure.click();
          await surface.getByText(/Qwen3\.5/).waitFor();
          await disclosure.click();
        } else {
          const submit = surface.getByRole('button', {
            name: demo === 'compare' ? '应用功耗上限' : '应用限速',
          });
          assert.ok(await submit.isDisabled(), 'Examples must remain inert');
          const slider = surface.getByRole('slider');
          await slider.press('ArrowRight');
          assert.ok(await slider.evaluate((el) => el.offsetWidth > 80), 'A visible, operable track remains');
          assert.equal(await surface.locator('button[data-variant=primary]').count(), 1);
          const [track, button] = await Promise.all([slider.boundingBox(), submit.boundingBox()]);
          if (width >= 532)
            assert.ok(
              Math.abs(track.y + track.height / 2 - (button.y + button.height / 2)) < 3,
              'Slider and submit alignment',
            );
          if (demo === 'compare') {
            const sync = surface.getByRole('checkbox');
            await sync.uncheck();
            const widths = await slider.evaluateAll((nodes) =>
              nodes.map((n) => n.getBoundingClientRect().width),
            );
            assert.equal(widths.length, 2);
            assert.ok(Math.abs(widths[0] - widths[1]) < 1, 'Independent controls must share a scale');
            await sync.check();
          }
        }
      }
    }
    await panel.getByLabel('卡片版本').selectOption('draft');
    const scenario = panel.getByLabel('预览场景');
    await scenario.waitFor();
    await surface.locator('summary').filter({ hasText: '暂无观测' }).waitFor();
    assert.ok(!(await surface.innerText()).includes('过期'), 'No sample is not a stale sample');
    await scenario.selectOption({ label: '过期' });
    await surface.locator('summary').filter({ hasText: '观测已过期' }).waitFor();
    await scenario.selectOption({ label: '异常' });
    await surface.locator('summary').filter({ hasText: '异常' }).waitFor();
    console.log('PASS: Panel example ' + demo + ' across 4 widths and 2 themes');
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
