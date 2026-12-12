/** Admission of newly designed surfaces. Existing published cards are never rewritten. */
import type { DesignMode } from './config.ts'
import { canonicalJson } from './digest.ts'
import { AppCardError } from './errors.ts'
import type { CardComponent, CardDeclaration } from './types.ts'

function actionOf(c: CardComponent) {
  if (c.component==='ModelSwitch') return c.actionId
  if (c.component==='Collection') return (c.action as {id?:string}|undefined)?.id
  if (c.component!=='Button') return
  return (c.action as {event?:{context?:{actionId?:string}}})?.event?.context?.actionId
}

/** Only call with parseDeclaration output: the parser verifies each compiled intent and its exact UI. */
export function assertDesignMode(mode: DesignMode, next: CardDeclaration, prior?: CardDeclaration): void {
  if (mode === 'free') return
  const original = new Map(prior?.machineId === next.machineId
    ? prior.ui.surfaces.map(surface => [surface.id, surface])
    : [])
  const confirmed = new Set([...original.values()].flatMap(s=>s.components)
    .filter(c=>c.confirm || c.component==='ModelSwitch'||c.component==='Collection').map(actionOf).filter(Boolean))
  for (const surface of next.ui.surfaces) {
    const existing = original.get(surface.id)
    if (existing && existing.appId!==surface.appId) throw new AppCardError('DESIGN_MODE','不能把已有卡片分配给其他应用：'+surface.id)
    original.delete(surface.id)
    if (existing && canonicalJson(surface) === canonicalJson(existing)) continue
    if (surface.intent) {
      for (const node of surface.components) {
        if (node.component==='Button' && !node.confirm && confirmed.has(actionOf(node))) {
          throw new AppCardError('DESIGN_MODE','该操作需要保留确认，请使用带 confirm 的 commands：'+actionOf(node))
        }
      }
      continue
    }
    throw new AppCardError('DESIGN_MODE', `自动设计：${surface.id} 为新增或改动的卡片。请先查询 app_cards_describe(topic=design)，使用 intent 交由插件排版，其他卡片保持原样。`)
  }
  if (original.size) {
    throw new AppCardError('DESIGN_MODE','自动设计不能省略已发布卡片，请原样保留或使用 EditSurface：'+[...original.keys()].join(', '))
  }
}
