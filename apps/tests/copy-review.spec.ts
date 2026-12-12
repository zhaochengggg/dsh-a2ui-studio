import { describe, it, expect } from 'vitest';
import { assertDesign, designHints } from '../src/design-hints.ts';
import { interactionFixture } from './interaction-fixture.ts';
import type { CardComponent, CardDeclaration } from '../src/types.ts';
import { validateUi } from '../src/ui-catalog.ts';

function card(...components: CardComponent[]): CardDeclaration {
  const doc = interactionFixture();
  const surface = { ...doc.ui.surfaces[0]!, components };
  const result = { ...doc, ui: { ...doc.ui, surfaces: [surface] } };
  validateUi(result);
  return result;
}
const line = (text: string, id = 'root') => ({ id, component: 'Text', text });
const fold = (title: string) => ({ id: 'root', component: 'Disclosure', title, child: 'item' });
const section = (...ids: string[]) => ({ id: 'root', component: 'Column', children: ids });
const evidence = (n: number) => '说'.repeat(n);
const reviewed = (d: CardDeclaration) => designHints(d).map((h) => [h.code, h.severity]);

describe('two-stage review for operator-facing copy', () => {
  it('limits static prose by approximate display width, not English byte count', () => {
    expect(reviewed(card(line(evidence(20))))).toEqual([]);
    expect(reviewed(card(line('A'.repeat(40))))).toEqual([]);
    expect(reviewed(card(line(evidence(21))))).toEqual([['long-copy', 'warning']]);
    expect(reviewed(card(line(evidence(60))))).toEqual([['long-copy', 'warning']]);
    const over = designHints(card(line(evidence(61))));
    expect(() => assertDesign(over)).toThrow(/long-copy/);
    expect(JSON.stringify(over)).not.toContain(evidence(10));
  });
  it('guards the whole surface, including split paragraphs, without adding hidden or conditional prose', () => {
    const lines = Array.from({ length: 7 }, (_, i) => line('短短一段普通的说明文字', 'n' + i));
    expect(reviewed(card(section(...lines.map((c) => c.id)), ...lines))).toContainEqual([
      'dense-copy',
      'reject',
    ]);
    expect(reviewed(card(fold('诊断'), line(evidence(110), 'item')))).toEqual([]);
    expect(reviewed(card({ ...line(evidence(90)), visible: { path: '/form/failed' } }))).toEqual([]);
    expect(
      reviewed(card({ id: 'root', component: 'Text', text: { path: '/checks/metrics/summary' } })),
    ).toEqual([]);
    expect(reviewed(card(line('警告：此操作会导致中断。' + evidence(80))))).toEqual([]);
    expect(reviewed(card({ id: 'root', component: 'CodeBlock', text: evidence(150) }))).toEqual([]);
  });
  it('does not mistake history of service use or trends for the creation of a dashboard', () => {
    expect(reviewed(card(fold('卡片变更记录'), line('版本', 'item')))).toEqual([['card-history', 'reject']]);
    expect(reviewed(card(line('Panel changelog: updated layout')))).toEqual([['card-history', 'reject']]);
    expect(reviewed(card(fold('历史记录'), line('业务', 'item')))).toEqual([['history-section', 'warning']]);
    expect(
      reviewed(
        card(fold('历史功耗'), {
          id: 'item',
          component: 'Sparkline',
          label: '功耗',
          values: [15, 19],
          unit: 'W',
        }),
      ),
    ).toEqual([]);
    expect(reviewed(card(line('已安装版本 2.1')))).toEqual([]);
    expect(reviewed(card(line('点击下方按钮应用限速')))).toContainEqual(['redundant-copy', 'warning']);
  });
  it('grandfathers unchanged existing text and checks newly exposed prose and individual apps', () => {
    const prior = card(line(evidence(90)));
    const same = { ...prior, revision: prior.revision + 1 };
    expect(designHints(same, prior)).toEqual([]);
    const changed = card(line(evidence(91)));
    expect(() => assertDesign(designHints(changed, prior))).toThrow(/long-copy/);
    const text = line(evidence(100), 'item');
    const visible = card(section('item'), text);
    expect(() => assertDesign(designHints(visible, card(fold('说明'), text)))).toThrow(/long-copy/);
    const good = card(line('温度'));
    const next = {
      ...same,
      ui: { ...same.ui, surfaces: [...same.ui.surfaces, { ...good.ui.surfaces[0]!, id: 'second' }] },
    };
    expect(designHints(next, prior)).toEqual([]);
    expect(designHints(good, prior)).toEqual([]);
  });
  it('reports multiple static bindings without echoing contents or evaluating dynamic data', () => {
    const d = card(
      section('a', 'b', 'c'),
      { id: 'a', component: 'Text', text: { path: '/data/help/0' } },
      { id: 'b', component: 'Text', text: { path: '/data/help/1' } },
      { id: 'c', component: 'Text', text: { path: '/checks/runtime/summary' } },
    );
    const bad = { ...d, data: { help: ['卡片修改记录', '卡片变更记录：private info'] } };
    const hints = designHints(bad, d);
    expect(hints).toMatchObject([
      { severity: 'reject', code: 'card-history', component: 'a', also: ['main/b'] },
    ]);
    expect(JSON.stringify(hints)).not.toContain('private info');
    expect(() => assertDesign(hints)).toThrow('main/a, main/b');
    expect(designHints({ ...bad, revision: 2 }, bad)).toEqual([]);
  });
  it('does not block trimming unrelated lines when inherited copy exceeds the overall budget', () => {
    const doc = (text: string) =>
      card(section('old', 'next'), line(evidence(110), 'old'), line(text, 'next'));
    expect(designHints(doc('速率'), doc('实时速率'))).toEqual([]);
    expect(() => assertDesign(designHints(doc('实时速率'), doc('速率')))).toThrow(/dense-copy/);
  });
  it('a later rejection always wins over earlier warnings before deduplication and truncation', () => {
    const titles = [
      { ...line('重复', 'a'), variant: 'h3' },
      { ...line('重复', 'b'), variant: 'h3' },
    ];
    const first = card(
      section('a', 'b', 'c', 'd', 'e', 'f'),
      ...titles,
      line('历史记录', 'c'),
      line(evidence(21), 'd'),
      { id: 'e', component: 'Metric', label: evidence(14), value: 1 },
      line(evidence(23), 'f'),
    );
    const late = card(line(evidence(110)));
    const next = {
      ...first,
      ui: { ...first.ui, surfaces: [...first.ui.surfaces, { ...late.ui.surfaces[0]!, id: 'last' }] },
    };
    const hints = designHints(next);
    expect(hints).toHaveLength(5);
    expect(hints[0]).toMatchObject({ severity: 'reject', code: 'long-copy', surface: 'last' });
    expect(() => assertDesign(hints)).toThrow(/last\/root/);
  });
});
