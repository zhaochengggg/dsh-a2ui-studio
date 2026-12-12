/** Authoring shorthand only. No Panel component is registered or persisted. */
import { z } from 'zod/v3'
import { AppCardError } from './errors.ts'
import type { CardComponent, CardDeclaration, CardSurface } from './types.ts'
import { validateUi } from './ui-catalog.ts'

const title = z.string().trim().min(1).refine(s => !s.includes('\0'), 'NUL is not allowed')
const id = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]*$/u)
const ids = z.array(id).min(1).max(512)

/** All slots point to existing component IDs; checkId is a check, not a component. */
export const panelSchema = z.object({
  id: z.literal('root'),
  component: z.literal('Panel'),
  title,
  checkId: id.optional(),
  metrics: ids.max(6).optional(),
  body: ids.optional(),
  controls: ids.optional(),
  actions: ids.optional(),
  receipt: id.optional(),
  details: ids.optional(),
  detailsTitle: title.optional(),
}).strict()

function expandSurface(surface: CardSurface, root: CardComponent): CardSurface {
  const panel = panelSchema.parse(root)
  const fail = (reason: string): never => {
    throw new AppCardError('DECLARATION_INVALID', `Panel ${surface.id}: ${reason}`)
  }
  const authored = new Map<string, CardComponent>()
  for (const item of surface.components) {
    if (item === root) continue
    if (item.component === 'Panel' || item.id === 'root') fail('only one Panel is allowed, as root')
    if (authored.has(item.id)) fail(`duplicate component: ${item.id}`)
    authored.set(item.id, item)
  }
  if (panel.detailsTitle && !panel.details) fail('detailsTitle requires details')
  const used = new Set<string>()
  function slot(field: string, refs?: readonly string[], type?: string) {
    for (const ref of refs ?? []) {
      const item = authored.get(ref)
      if (!item) fail(`${field} references unknown component: ${ref}`)
      if (type && item?.component !== type) fail(`${field} requires ${type} components: ${ref}`)
      if (used.has(ref)) fail(`duplicate slot reference: ${ref}`)
      used.add(ref)
    }
  }
  slot('metrics', panel.metrics, 'Metric')
  slot('body', panel.body)
  slot('controls', panel.controls)
  slot('actions', panel.actions, 'Button')
  slot('receipt', panel.receipt ? [panel.receipt] : [], 'RunReceipt')
  slot('details', panel.details)
  if (!used.size) fail('at least one content slot is required')

  const generated: CardComponent[] = []
  function add(item: CardComponent) {
    if (authored.has(item.id)) fail(`component ID conflicts with generated ID: ${item.id}`)
    generated.push(item)
    return item.id
  }
  const heading = add({ id: 'panel-title', component: 'Text', variant: 'h3', text: panel.title })
  const children: string[] = []
  if (panel.checkId) {
    const status = add({ id: 'panel-status', component: 'Status', variant: 'compact', checkId: panel.checkId })
    children.push(add({ id: 'panel-header', component: 'Row', align: 'center', justify: 'spaceBetween', children: [heading, status] }))
  } else children.push(heading)
  if (panel.metrics) {
    // Four readings form two comparable pairs, never a strip of three plus an orphan.
    const columns = panel.metrics.length === 4 ? 2 : Math.min(panel.metrics.length, 3)
    children.push(add({ id: 'panel-metrics', component: 'Grid', columns, children: panel.metrics }))
  }
  children.push(...panel.body ?? [])
  const settings = [...panel.controls ?? []]
  if (panel.actions) settings.push(add({ id: 'panel-actions', component: 'Row', justify: 'end', children: panel.actions }))
  if (panel.receipt) settings.push(panel.receipt)
  if (settings.length) children.push(add({ id: 'panel-settings', component: 'Column', children: settings }))
  if (panel.details) {
    const child = add({ id: 'panel-detail-items', component: 'Column', children: panel.details })
    children.push(add({ id: 'panel-details', component: 'Disclosure', title: panel.detailsTitle ?? '详情', child }))
  }
  return { ...surface, components: [{ id: 'root', component: 'Column', children }, ...generated, ...authored.values()] }
}

/** Check the expanded graph with the same installed schemas used by the publisher. */
export function expandPanels(declaration: CardDeclaration): CardDeclaration {
  const authored = new Set<string>()
  const surfaces = declaration.ui.surfaces.map(surface => {
    const panel = surface.components.find(item => item.component === 'Panel')
    if (!panel) return surface
    authored.add(surface.id)
    return expandSurface(surface, panel)
  })
  if (!authored.size) return declaration
  const expanded = { ...declaration, ui: { ...declaration.ui, surfaces } }
  validateUi(expanded, authored)
  return expanded
}
