/** Exercise the installed plugin in the real DSH shell, not a fixture stylesheet. */
import assert from 'node:assert/strict';

// Measure painted boxes, not class names or compiled CSS-module hashes. The
// profile avatar has different geometry; More is the unpinned native panel row.
async function row(button) {
  return button.evaluate((el) => {
    const s = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    const icon = el.querySelector('svg').getBoundingClientRect();
    const label = [...el.children].find((child) => child.textContent.trim() && !child.querySelector('svg'));
    return {
      left: Math.round(box.left),
      width: Math.round(box.width),
      height: Math.round(box.height),
      iconLeft: Math.round(icon.left),
      iconWidth: icon.width,
      iconHeight: icon.height,
      labelLeft: label ? Math.round(label.getBoundingClientRect().left) : null,
      inset: s.borderInlineStartWidth,
      radius: s.borderRadius,
      clip: s.backgroundClip,
      color: s.color,
      background: s.backgroundColor,
      font: s.fontFamily,
      fontSize: s.fontSize,
      weight: s.fontWeight,
      lineHeight: s.lineHeight,
    };
  });
}

async function keyboardRing(page, button) {
  await page.keyboard.press('Tab');
  await button.focus();
  return button.evaluate((el) => {
    const s = getComputedStyle(el);
    return el.matches(':focus-visible') && s.outlineStyle !== 'none' && s.outlineWidth !== '0px'
      ? [s.outlineWidth, s.outlineStyle, s.outlineColor, s.outlineOffset]
      : null;
  });
}

async function pointerStates(page, button) {
  await button.hover();
  const hover = await row(button);
  await page.mouse.down();
  try {
    return { hover, down: await row(button) };
  } finally {
    // Release outside the row. Do not accidentally toggle the menu or dialog.
    await page.mouse.move(500, 10);
    await page.mouse.up();
  }
}

async function checkSidebar(page, wide) {
  const plugin = page.getByRole('button', { name: '计算机档案', exact: true });
  const native = page.locator('nav button[aria-haspopup="menu"]:visible').first();
  await page.locator(`.mm-footer[data-wide="${wide}"]`).waitFor();
  await plugin.click({ trial: true });
  await native.click({ trial: true });
  await page.mouse.move(500, 10);
  const idle = await row(native);
  assert.deepEqual(await row(plugin), idle, `Sidebar geometry and ink (wide=${wide})`);
  const ring = await keyboardRing(page, native);
  assert.ok(ring, 'Native sidebar must show a keyboard focus indicator');
  assert.deepEqual(await keyboardRing(page, plugin), ring, 'Keyboard focus must match DSH');
  const states = await pointerStates(page, native);
  assert.notEqual(states.hover.background, idle.background, 'Native reference must actually paint hover');
  assert.deepEqual(await pointerStates(page, plugin), states, 'Sidebar hover and mouse-down must match DSH');

  await native.press('Enter');
  await page.locator('nav button[aria-haspopup="menu"][aria-expanded="true"]').waitFor();
  const expanded = await row(native);
  await page.keyboard.press('Escape');
  await page.locator('nav button[aria-haspopup="menu"][aria-expanded="false"]').waitFor();
  await plugin.press('Enter');
  const panel = page.getByRole('dialog', { name: '计算机档案', exact: true });
  await panel.waitFor();
  assert.equal(await plugin.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(
    await row(plugin),
    expanded,
    'The open panel must keep its native selected fill off hover',
  );
  return panel;
}

// Undefined properties with fallback values do not cause console errors.
// Audit the installed rules (including inactive hover/media branches) against
// the host theme, without relying on an assumed list of token names.
async function checkTokens(page) {
  const result = await page.evaluate(() => {
    const tokens = new Set();
    function collect(rules) {
      for (const rule of rules) {
        if (
          rule.selectorText &&
          /\.mm-|\.dsh-ac-|data-app-card-|data-machine-detail-card|data-mgmt-/.test(rule.selectorText)
        ) {
          for (const [, name] of rule.style.cssText.matchAll(/var\(\s*(--(?:dsw-|dsh-sidebar-)[\w-]+)/g))
            tokens.add(name);
        }
        if (rule.cssRules) collect(rule.cssRules);
      }
    }
    for (const node of document.querySelectorAll('style[data-dsh-control-studio]'))
      collect(node.sheet.cssRules);
    const host = getComputedStyle(document.querySelector('.mm-footer'));
    return { count: tokens.size, missing: [...tokens].filter((name) => !host.getPropertyValue(name).trim()) };
  });
  assert.ok(result.count > 0, 'Installed control styles were not found');
  assert.deepEqual(result.missing, [], 'Undefined host CSS variables in control styles');
}

// Inspect the real element after interaction, not just its class or declared color.
async function checkControls(page, panel) {
  const icons = panel.locator('button[data-mgmt-icon-button]');
  const geometry = await icons.evaluateAll((nodes) =>
    nodes.map((node) => {
      const s = getComputedStyle(node);
      return [s.width, s.height, s.borderWidth, s.borderRadius, s.padding, s.backgroundColor];
    }),
  );
  assert.ok(geometry.length >= 3, 'Compare directory and card toolbar buttons');
  for (const item of geometry) assert.deepEqual(item, geometry[0]);
  const disabled = panel.getByRole('button', { name: '刷新应用状态' });
  assert.ok(await disabled.isDisabled(), 'A fixture with no card has nothing to refresh');
  const ink = (el) =>
    el.evaluate((node) => {
      const s = getComputedStyle(node);
      return [s.backgroundColor, s.color, s.opacity];
    });
  const before = await ink(disabled);
  await disabled.hover();
  assert.deepEqual(await ink(disabled), before, 'Disabled actions ignore hover');
  await panel.getByRole('button', { name: '编辑', exact: true }).click();
  await panel.getByRole('button', { name: '添加连接' }).click();
  const radio = panel.getByRole('radio');
  assert.ok(
    await radio.evaluate((e) => e.offsetWidth > 0 && e.offsetWidth === e.offsetHeight && e.offsetWidth < 25),
  );
  const save = panel.getByRole('button', { name: '保存档案' });
  const idle = await ink(save);
  await save.hover();
  const hovered = await ink(save);
  assert.notDeepEqual(hovered, idle, 'Primary hover must have feedback');
  for (const [bg, fg] of [idle, hovered]) {
    const luminance = (color) => {
      const rgb = color.match(/^rgb\((\d+), (\d+), (\d+)\)$/);
      assert.ok(rgb, 'Primary must use an opaque foreground and background: ' + color);
      const [r, g, b] = rgb
        .slice(1)
        .map((n) => Number(n) / 255)
        .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [low, high] = [luminance(bg), luminance(fg)].sort((a, b) => a - b);
    assert.ok((high + 0.05) / (low + 0.05) >= 4.5, 'Save label must stay legible on hover');
  }
  await panel.getByRole('button', { name: '取消', exact: true }).click();
  await panel.getByRole('button', { name: '放弃修改' }).click();
  await panel.getByText('应用卡片', { exact: true }).waitFor();
}

async function checkPanel(page, panel) {
  const fixture = panel.locator('.mm-item').filter({ hasText: 'Compatibility fixture' });
  const cards = panel.getByText('应用卡片', { exact: true }).first();
  const filters = panel.locator('.mm-filters');
  const selected = filters.locator('button[aria-pressed=true]');
  const unselected = filters.locator('button[aria-pressed=false]');
  await fixture.waitFor().catch(async (error) => {
    console.error('Initial directory state:', (await panel.innerText()).slice(0, 320));
    throw error;
  });
  assert.equal(await selected.innerText(), '已纳管');
  const fill = (button) => button.evaluate((el) => getComputedStyle(el).backgroundColor);
  assert.notEqual(await fill(selected), await fill(unselected), 'Pressed filter must be visually distinct');
  await unselected.press('Space');
  await fixture.waitFor({ state: 'hidden' });
  assert.equal(await selected.innerText(), '已归档');
  await unselected.press('Space');
  await fixture.click();
  await cards.waitFor();
  await checkTokens(page);
  await checkControls(page, panel);

  const handle = panel.getByRole('separator', { name: '调整计算机面板宽度' });
  const width = async () => Number(await handle.getAttribute('aria-valuenow'));
  const initial = await width();
  await handle.press('ArrowRight');
  assert.ok((await width()) < initial, 'Keyboard resize should narrow the panel');
  await handle.press('ArrowLeft');
  assert.equal(await width(), initial);
  const edge = await handle.boundingBox();
  await page.mouse.move(edge.x + edge.width / 2, edge.y + 20);
  await page.mouse.down();
  await page.mouse.move(edge.x + edge.width / 2 - 40, edge.y + 20, { steps: 4 });
  await page.mouse.up();
  assert.equal(await width(), initial + 40, 'Pointer drag must resize the panel');

  await page.setViewportSize({ width: 390, height: 800 });
  const back = panel.getByRole('button', { name: '计算机列表' });
  await back.waitFor();
  assert.ok((await cards.isVisible()) && !(await fixture.isVisible()), 'Narrow detail must replace list');
  assert.ok(
    await panel.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return box.left >= -1 && box.right <= innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1;
    }),
    'Narrow panel must fit the viewport',
  );
  await back.click();
  await fixture.waitFor().catch(async (error) => {
    console.error('After back:', (await panel.innerText()).slice(0, 320));
    throw error;
  });
  assert.ok(!(await cards.isVisible()), 'Back must restore just the list');
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
}

// The host owns composer sizing. Compare painted positions across reflows, not
// a viewport-derived offset (which breaks as soon as the sidebar changes).
async function checkMentions(page) {
  const original = page.viewportSize();
  const input = page.locator('[data-composer-input][contenteditable="true"]:visible').last();
  const chips = page.locator('[data-machine-chips-dock] .mm-chip');
  const toggle = page.locator('[data-sidebar-toggle]:visible').first();
  await page.setViewportSize({ width: 1920, height: 960 });
  await page.locator('.mm-footer[data-wide="true"]').waitFor();
  await input.click();
  await input.pressSequentially('@machine:compat-test @machine:compat-long ');
  await chips.nth(1).waitFor().catch(async (error) => {
    console.error('Test composer after typing:', await input.textContent(), await chips.allTextContents());
    throw error;
  });
  const aligned = async (narrow = false) => {
    await page.waitForFunction((wrap) => {
      const input = document.querySelector('[data-composer-input]');
      const card = document.querySelector('[data-composer-card]')?.getBoundingClientRect();
      const chips = [...document.querySelectorAll('[data-machine-chips-dock] .mm-chip')];
      if (!input || !card || chips.length !== 2) return false;
      const start = input.getBoundingClientRect().left + parseFloat(getComputedStyle(input).paddingLeft);
      const [first, next] = chips.map((el) => el.getBoundingClientRect());
      return Math.abs(first.left - start) <= 3 && (!wrap || next.top >= first.bottom) &&
        [first, next].every((box) => box.left >= card.left && box.right <= card.right && box.bottom <= card.top);
    }, narrow);
  };
  await aligned();
  for (const wide of [false, true]) {
    await toggle.click();
    await page.locator(`.mm-footer[data-wide="${wide}"]`).waitFor();
    await aligned();
  }
  await page.setViewportSize({ width: 390, height: 800 });
  await aligned(true);
  await chips.nth(1).getByRole('button', { name: /compat-long/ }).click();
  await chips.nth(1).waitFor({ state: 'detached' });
  assert.equal((await input.textContent()).trim(), '@machine:compat-test');
  await chips.first().getByRole('button', { name: /compat-test/ }).click();
  await page.locator('[data-machine-chips-dock]').waitFor({ state: 'detached' });
  assert.equal((await input.textContent()).trim(), '');
  await page.setViewportSize(original);
}

export async function verifyHostUi(page) {
  // The first-run notice may mount after the sidebar button.
  const notice = page.getByRole('dialog').getByRole('button', { name: /^继续$|^Continue$/i });
  await page.addLocatorHandler(
    notice,
    async () => {
      await notice.click();
    },
    { times: 1 },
  );
  await checkMentions(page);
  const wide = await checkSidebar(page, true);
  await wide.getByRole('textbox', { name: '搜索计算机' }).press('Escape');
  await wide.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.mm-footer').getAttribute('aria-expanded'), 'false');
  await page.locator('[data-sidebar-toggle]:visible').first().click();
  const rail = await checkSidebar(page, false);
  await checkPanel(page, rail);
}
