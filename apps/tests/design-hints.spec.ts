import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseDeclaration } from '../src/declaration.ts'
import { designHints } from '../src/design-hints.ts'
import type { CardComponent, CardDeclaration } from '../src/types.ts'
import { validateUi } from '../src/ui-catalog.ts'
import { interactionFixture } from './interaction-fixture.ts'

const reference = readFileSync(new URL('../skills/app-cards-authoring/references/service-card.md', import.meta.url), 'utf8')
const example = parseDeclaration(JSON.parse(reference.split('```json')[1]!.split('```')[0]!))
const surface = example.ui.surfaces[0]!
const dashboard = (components: CardComponent[]): CardDeclaration => ({
  ...example, ui: { ...example.ui, surfaces: [{ ...surface, components }] },
})
const group = (component: string, children: string[]): CardComponent => ({ id: 'root', component, children })
const metric = (id: string): CardComponent => ({ id, component: 'Metric', label: '读数', value: 1 })
function button(id: string, variant = 'default'): CardComponent[] {
  return [
    { id, component: 'Button', variant, child: id + '-label',
      action: { event: { name: 'app.invoke', context: { actionId: 'start', input: { path: '/form' } } } } },
    { id: id + '-label', component: 'Text', text: '设置' },
  ]
}
function codes(doc: CardDeclaration) {
  validateUi(doc)
  return designHints(doc).map(h => h.code)
}

describe('non-blocking design hints', () => {
  it('stays quiet on the packaged service and interactive GPU examples', () => {
    expect(codes(example)).toEqual([])
    expect(codes(interactionFixture())).toEqual([])
  })

  it('points to authored controls when Panel expands to generated containers', () => {
    const doc = parseDeclaration(dashboard([
      { id: 'root', component: 'Panel', title: '服务', metrics: ['m1', 'm2', 'm3'], actions: ['a', 'b'] },
      metric('m1'), metric('m2'), metric('m3'), ...button('a', 'primary'), ...button('b', 'primary'),
    ]))
    expect(codes(doc)).toEqual(['primary-overload'])
    expect(designHints(doc)[0]?.component).toBe('b')
  })

  it('flags non-writable values and duplicated literal units, without returning labels or source', () => {
    const doc = dashboard([
      group('Column', ['bad', 'ok', 'derived', 'dimmed', 'gauge', 'other', 'dynamic']),
      { id: 'bad', component: 'Slider', value: 2, label: 'PRIVATE', min: 0, max: 3 },
      { id: 'ok', component: 'Slider', value: { path: '/form/v' }, label: '功耗', min: 0, max: 3 },
      { id: 'derived', component: 'CheckBox', value: { call: 'not', args: { value: true } }, label: '同步' },
      { id: 'dimmed', component: 'NumberField', value: 1, disabled: true, label: '静态' },
      { id: 'gauge', component: 'telemetry.v1.Gauge', label: 'PRIVATE（W）', value: 42, max: 300, unit: 'W' },
      { id: 'other', component: 'Progress', label: '功率 (mW)', value: 1, unit: 'W' },
      { id: 'dynamic', component: 'Metric', label: { path: '/data/label' }, unit: 'W', value: 1 },
    ])
    const before = structuredClone(doc)
    expect(codes(doc)).toEqual(['readonly-input', 'duplicate-unit'])
    expect(designHints(doc)).toMatchObject([
      { surface: surface.id, component: 'bad', tip: expect.stringContaining('/form') },
      { surface: surface.id, component: 'gauge', tip: expect.stringContaining('unit') },
    ])
    expect(JSON.stringify(designHints(doc))).not.toContain('PRIVATE')
    expect(doc).toEqual(before)
    const [, ...fields] = doc.ui.surfaces[0]!.components
    expect(codes(dashboard([group('Column', ['derived']), ...fields]))).toEqual(['readonly-input'])
    expect(codes(dashboard([group('Column', ['ok', 'dimmed', 'other', 'dynamic']), ...fields]))).toEqual([])
  })

  it('distinguishes content-width cards, equal columns, bare wrappers and warning containers', () => {
    const cards = ['a', 'b'].flatMap(id => [{ id, component: 'Card', child: id + '-m' }, metric(id + '-m')])
    expect(codes(dashboard([group('Row', ['a', 'b']), ...cards]))).toEqual(['row-cards'])
    expect(codes(dashboard([group('Grid', ['a', 'b']), ...cards]))).toEqual([])
    const outer = { id: 'root', component: 'Card', child: 'a' }
    expect(codes(dashboard([outer, ...cards]))).toEqual(['nested-card'])
    expect(codes(dashboard([{ ...outer, warning: { path: '/data/warn' } }, ...cards]))).toEqual([])
  })

  it('suggests grouping only for runs of peer controls, and respects conditional alternatives', () => {
    const root = group('Column', ['a', 'b', 'c', 'x', 'y', 'z'])
    const rows = [metric('a'), metric('b'), metric('c'), ...button('x', 'primary'), ...button('y', 'primary'), ...button('z')]
    expect(codes(dashboard([root, ...rows]))).toEqual(['primary-overload', 'stacked-metrics', 'stacked-actions'])
    expect(codes(dashboard([root, ...rows.map(c => ['a', 'x'].includes(c.id)
      ? { ...c, visible: { path: '/form/separate' } } : c)]))).toEqual([])
    expect(codes(dashboard([group('Column', ['a', 'b', 'title', 'c']), ...rows,
      { id: 'title', component: 'Text', text: '其他参数', visible: { path: '/form/advanced' } }]))).toEqual([])
    expect(codes(dashboard([group('Column', ['x', 'y', 'z']),
      ...button('x'), ...button('y'), ...button('z', 'danger')]))).toEqual([])
  })

  it('only warns for repeated visible summaries and explicitly visible empty receipts', () => {
    const rows: CardComponent[] = [
      group('Column', ['s', 'text', 'start', 'stop']),
      { id: 's', component: 'Status', checkId: 'unitState', variant: 'detailed' },
      { id: 'text', component: 'Text', text: { path: '/checks/unitState/summary' } },
      { id: 'start', component: 'RunReceipt', actionId: 'start', empty: 'label' },
      { id: 'stop', component: 'RunReceipt', actionId: 'stop', empty: 'label' },
    ]
    expect(codes(dashboard(rows))).toEqual(['repeated-summary', 'idle-receipts'])
    expect(codes(dashboard(rows.map(c => c.id === 's' ? { ...c, variant: 'compact' } :
      c.id === 'start' ? { ...c, empty: 'hidden' } : c)))).toEqual([])
  })

  it('recognizes preview data for the referenced check, not arbitrary scenarios or inactive branches', () => {
    const readout = { ...metric('visible'), value: { path: '/checks/unitState/value/pid' } }
    const doc = dashboard([
      { id: 'root', component: 'Tabs', tabs: [{ title: '服务', child: 'visible' }] }, readout,
      { ...readout, id: 'orphan', value: { path: '/checks/httpReady/value/code' } },
    ])
    const sample = { health: 'healthy' as const, summary: '正常', value: { pid: 5 } }
    const preview = (id: string) => ({ ...doc, ui: { ...doc.ui, previewScenarios: [{ name: '运行', checks: { [id]: sample } }] } })
    expect(codes(preview('httpReady'))).toEqual(['missing-preview'])
    expect(codes(preview('unitState'))).toEqual([])
    expect(codes(dashboard([{ ...readout, id: 'root', visible: false }]))).toEqual([])
  })

  it('caps distinct codes globally with higher-impact controls ahead of earlier cosmetic findings', () => {
    const one = dashboard([
      group('Column', ['a', 'b', 'c', 'x', 'y', 'z', 'cards']),
      { ...metric('a'), value: { path: '/checks/unitState/value/pid' } }, metric('b'), metric('c'),
      ...button('x', 'primary'), ...button('y', 'primary'), ...button('z'),
      { id: 'cards', component: 'Row', children: ['outer', 'other'] },
      { id: 'outer', component: 'Card', child: 'inner' }, { id: 'inner', component: 'Card', child: 'c' },
      { id: 'other', component: 'Card', child: 'a' },
    ])
    const doc = { ...one, ui: { ...one.ui, surfaces: [...one.ui.surfaces,
      { ...surface, id: 'two', components: [{ id: 'root', component: 'NumberField', label: '温度 (°C)', unit: '°C', value: 5 }] },
    ] } }
    expect(codes(doc)).toEqual(['readonly-input', 'duplicate-unit', 'primary-overload', 'row-cards', 'nested-card'])
    expect(designHints(doc)[0]?.surface).toBe('two')
  })
})
