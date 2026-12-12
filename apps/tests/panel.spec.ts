import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseDeclaration } from '../src/declaration.ts'
import { executionDigest } from '../src/digest.ts'
import { panelSchema } from '../src/panel.ts'
import type { CardComponent, CardDeclaration } from '../src/types.ts'
import { catalogApis, validateUi } from '../src/ui-catalog.ts'

const example: CardDeclaration = JSON.parse(readFileSync(new URL('../examples/minimal.json', import.meta.url), 'utf8'))
const surface = example.ui.surfaces[0]!
const panel = { id: 'root', component: 'Panel', title: '本机服务' }
const summary = { id: 'summary', component: 'Text', text: '在线' }
const metric = (n: number) => ({ id: 'value'+n, component: 'Metric', label: '温度', value: n, unit: '°C' })
const documentWith = (...components: CardComponent[]) => ({
  ...example, ui: { ...example.ui, surfaces: [{ ...surface, components }] },
})
const compile = (...components: CardComponent[]) => parseDeclaration(documentWith(...components)).ui.surfaces[0]!.components

describe('Panel authoring shorthand', () => {
  it('emits only v1 nodes without changing inputs, authority, or the renderer catalog', () => {
    const draft = documentWith(
      { ...panel, checkId: 'available', metrics: ['value1','value0'], body: ['summary'],
        controls: ['toggle'], actions: ['action'], receipt: 'receipt', details: ['notes'] },
      summary, metric(0), metric(1),
      { id: 'toggle', component: 'CheckBox', label: '同步', value: { path: '/form/sync' } },
      ...surface.components.filter(c => c.id.startsWith('action')),
      { id: 'receipt', component: 'RunReceipt', actionId: 'say' },
      { id: 'notes', component: 'Text', text: '说明' },
    )
    const original = structuredClone(draft)
    const compiled = parseDeclaration(draft)
    expect(draft).toEqual(original)
    expect(parseDeclaration(draft)).toEqual(compiled)
    expect(parseDeclaration(compiled)).toEqual(compiled)
    expect(executionDigest(compiled, {})).toBe(executionDigest(example, {}))
    expect(catalogApis().some(api => api.name === 'Panel')).toBe(false)
    expect(() => validateUi(compiled)).not.toThrow()
    const nodes = compiled.ui.surfaces[0]!.components
    expect(nodes).toEqual([
      { id: 'root', component: 'Column', children: ['panel-header','panel-metrics','summary','panel-settings','panel-details'] },
      { id: 'panel-title', component: 'Text', variant: 'h3', text: '本机服务' },
      { id: 'panel-status', component: 'Status', variant: 'compact', checkId: 'available' },
      { id: 'panel-header', component: 'Row', align: 'center', justify: 'spaceBetween', children: ['panel-title','panel-status'] },
      { id: 'panel-metrics', component: 'Grid', columns: 2, children: ['value1','value0'] },
      { id: 'panel-actions', component: 'Row', justify: 'end', children: ['action'] },
      { id: 'panel-settings', component: 'Column', children: ['toggle','panel-actions','receipt'] },
      { id: 'panel-detail-items', component: 'Column', children: ['notes'] },
      { id: 'panel-details', component: 'Disclosure', title: '详情', child: 'panel-detail-items' },
      ...original.ui.surfaces[0]!.components.slice(1),
    ])
  })

  it('omits empty chrome and keeps source order in mixed declarations, including legacy unused nodes', () => {
    const draft = documentWith(summary, { ...panel, body: ['summary'] })
    const legacy = { ...surface, id: 'legacy', components: [...surface.components, summary] }
    const compiled = parseDeclaration({ ...draft, ui: { ...draft.ui, surfaces: [legacy, ...draft.ui.surfaces] } })
    expect(compiled.ui.surfaces[0]).toEqual(legacy)
    expect(compiled.ui.surfaces[1]!.components).toEqual([
      { id: 'root', component: 'Column', children: ['panel-title','summary'] },
      { id: 'panel-title', component: 'Text', variant: 'h3', text: panel.title }, summary,
    ])
    expect(compile({ ...panel, detailsTitle: '日志', details: ['summary'] }, summary))
      .toContainEqual(expect.objectContaining({ component: 'Disclosure', title: '日志' }))
  })

  it.each([[1,1], [2,2], [3,3], [4,2], [5,3], [6,3]] as const)('lays out %i metrics in %i columns', (count, columns) => {
    const items = Array.from({length: count}, (_, i) => metric(i))
    const nodes = compile({ ...panel, metrics: items.map(c => c.id) }, ...items)
    expect(nodes.find(c => c.component === 'Grid')?.columns).toBe(columns)
  })

  it('rejects invalid author fields, duplicate slots, mis-typed IDs and generated name collisions', () => {
    const good = { ...panel, body: ['summary'] }
    expect(panelSchema.parse(good)).toEqual(good)
    for (const fields of [
      { title: ' ' }, { title: '\0' }, { id: 'nested' }, { unknown: true }, { checkId: 'other' },
      { body: [] }, { body: ['root'] }, { body: ['missing'] }, { body: ['summary','summary'] },
      { controls: ['summary'] }, { detailsTitle: '无内容' }, { metrics: [], body: ['summary'] },
    ]) expect(() => compile({ ...good, ...fields }, summary)).toThrow()
    expect(() => compile(panel)).toThrow(/content slot/)
    expect(() => compile(good, summary, summary)).toThrow(/duplicate/)
    expect(() => compile(good, summary, { ...panel, id: 'other' })).toThrow(/only one/)
    expect(() => compile(good, summary, { ...summary, id: 'root' })).toThrow(/only one/)
    expect(() => compile(good, summary, { ...summary, id: 'panel-title' })).toThrow(/conflicts/)
    expect(() => compile({ ...panel, metrics: ['summary'] }, summary)).toThrow(/Metric/)
    expect(() => compile({ ...panel, actions: ['summary'] }, summary)).toThrow(/Button/)
    expect(() => compile({ ...panel, receipt: 'summary' }, summary)).toThrow(/RunReceipt/)
    const seven = Array.from({length:7}, (_, i) => metric(i))
    expect(() => compile({ ...panel, metrics: seven.map(m => m.id) }, ...seven)).toThrow()
  })

  it('uses the catalog for nested references, checks and action ownership, not field-name guesses', () => {
    const root = { ...panel, body: ['tabs'] }
    const tabs = { id: 'tabs', component: 'Tabs', tabs: [{ title: '标签', child: 'summary' }] }
    expect(() => compile(root, tabs, summary)).not.toThrow()
    expect(() => compile(root, tabs)).toThrow(/Unknown component reference/)
    expect(() => compile(root, tabs, summary, metric(0))).toThrow(/Unreachable.*value0/)
    expect(() => compile(root, tabs, { id: 'summary', component: 'Column', children: ['tabs'] })).toThrow(/Cyclic/)
    expect(() => compile({ ...panel, actions: ['action'] }, {
      id: 'action', component: 'Button', child: 'summary',
      action: { event: { name: 'app.invoke', context: { actionId: 'imaginary', input: {} } } },
    }, summary)).toThrow(/Unknown action/)
    const crossApp = documentWith({ ...panel, checkId: 'available', body: ['summary'] }, summary)
    expect(() => parseDeclaration({ ...crossApp, apps: { ...example.apps, other: { name: '别的应用' } },
      checks: { available: { ...example.checks.available, appId: 'other' } } })).toThrow(/Unknown check/)
  })

  it('applies the existing 512-component bound after expansion', () => {
    const items = Array.from({length:511}, (_, i) => ({ ...summary, id: 'text'+i }))
    const many = (parts: typeof items) => compile({ ...panel, body: parts.map(c => c.id) }, ...parts)
    expect(many(items.slice(1))).toHaveLength(512)
    expect(() => many(items)).toThrow(/512/)
  })
})
