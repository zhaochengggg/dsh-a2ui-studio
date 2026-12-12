/** Author-only checks after structural validation. Never mutate cards or execution policy. */
import { reviewCopy, type CopyFinding } from './copy-review.ts'
import { AppCardError } from './errors.ts'
import {planFields, profiles} from './auto-layout.ts'
import type { CardComponent, CardDeclaration, JsonValue } from './types.ts'

// Priority is global, not per surface. Use fixed copy, never echo command, label or observation data.
const tips = {
  'too-many-pins': '主指标超过 3 个。只把直接影响判断的读数标为 primary，异常由告警突出。',
  'long-form': '首屏参数过多。编辑已有配置应绑定真实 current；分开无关操作，不要藏起会提交的默认值。',
  'repeated-reading': '在同一组重复使用了相同读数。保留最直观的一种表达。',
  'crowded-surface': '同一张卡承担的任务太多。优先保留主操作和能影响决策的数据，避免把所有列表和参数堆在一起。',
  'readonly-input': '此控件的值不可写。需要编辑时直接绑定 /form 或 /local；只展示时用 Text 或 Metric。',
  'duplicate-unit': '读数已由 unit 显示单位，去掉 label 末尾重复的单位。',
  'repeated-summary': '详细 Status 已显示同一检查的摘要。去掉重复 Text，或改用紧凑 Status。',
  'primary-overload': '同一组有多个 primary。突出最常用的操作，其余用 default 或 borderless。',
  'row-cards': 'Row 按内容宽度排列。并列对比卡片时用 Grid 设置 columns，窄屏自动折行。',
  'nested-card': '两层 Card 直接嵌套会重复边框和留白。保留一层，内部用 Column 排列内容。',
  'idle-receipts': '多个回执空闲时都会显示“暂无运行”。省略 empty；只需最新结果时可合用 actionIds。',
  'stacked-metrics': '连续的大号 Metric 占用较多高度。同级读数可放进 Grid，次要信息用紧凑文字。',
  'stacked-actions': '多枚短按钮逐行堆叠。相关操作可放到自动换行的 Row，危险操作仍单独放置。',
  'missing-preview': '此读数没有对应的预览数据。用 ui.previewScenarios 补充该检查的正常与异常样本，核对真实面板。',
}
type Code = keyof typeof tips
export interface DesignHint {
  code: Code | CopyFinding['code']
  severity: 'warning' | 'reject'
  also?: string[]
  surface: string
  component: string
  tip: string
}

const inputs = new Set(['NumberField', 'Slider', 'TextField', 'CheckBox', 'ChoicePicker'])
const readings = new Set(['Progress', 'telemetry.v1.Gauge', 'Metric', 'Sparkline', 'NumberField', 'Slider'])
const layouts = new Set(['Row', 'Column', 'Grid', 'List'])

function pathOf(value: JsonValue | undefined): string | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value) && typeof value.path === 'string') return value.path
}

function repeatsUnit({ label, unit }: CardComponent): boolean {
  if (typeof label !== 'string' || typeof unit !== 'string' || !unit.trim()) return false
  const name = label.trimEnd()
  return [`(${unit.trim()})`, `（${unit.trim()}）`, ` ${unit.trim()}`].some(suffix => name.endsWith(suffix))
}

/** Inspect only static composition, never evaluate expressions or instantiate extensions. */
export function designHints(declaration: CardDeclaration, prior?: CardDeclaration): DesignHint[] {
  const copy = new Map<CopyFinding['code'],DesignHint>()
  const baseline = new Map(prior?.machineId === declaration.machineId ? prior.ui.surfaces.map(s => [s.id,s]) : [])
  const findings = new Map<Code, DesignHint>()
  const previewed = new Set(declaration.ui.previewScenarios?.flatMap(s => Object.keys(s.checks)))
  for (const surface of declaration.ui.surfaces) {
    const old = baseline.get(surface.id)
    for (const hint of reviewCopy(surface,declaration.data,old?.appId === surface.appId ? old : undefined,prior?.data)) {
      const first = copy.get(hint.code)
      if (!first || (hint.severity === 'reject' && first.severity !== 'reject')) {
        copy.set(hint.code,hint)
      } else if (hint.severity === 'reject') {
        // Return multiple actionable locations in one bounded hint without echoing the actual text.
        const at = `${hint.surface}/${hint.component}`
        if (at !== `${first.surface}/${first.component}` && !first.also?.includes(at) && (first.also?.length ?? 0) < 7) {
          (first.also ??= []).push(at)
        }
      }
    }
    const components = new Map(surface.components.map(c => [c.id, c]))
    const visited = new Set<string>()
    function suggest(code: Code, target: CardComponent) {
      if (!findings.has(code)) findings.set(code, { code, severity:'warning', surface: surface.id, component: target.id, tip: tips[code] })
    }
    function lookup(id: JsonValue | undefined) {
      return typeof id === 'string' ? components.get(id) : undefined
    }
    const intent=surface.intent
    const root=components.get('root')
    if(intent?.version===2&&root&&Object.hasOwn(profiles,String(intent.type))) {
      const profile=profiles[intent.type as keyof typeof profiles]
      const fields=Array.isArray(intent.fields)?intent.fields:[]
      const main=planFields(fields as unknown as Parameters<typeof planFields>[0],profile.fields).main
      if(main.length>Math.max(4,profile.fields))suggest('long-form',root)
      if([intent.groups,intent.model,intent.table,intent.collection,intent.metrics,main.length].filter(Boolean).length>=4)
        suggest('crowded-surface',root)
      for(const group of [intent,...Array.isArray(intent.groups)?intent.groups:[]]){
        if(!group||typeof group!=='object'||!('metrics' in group)||!Array.isArray(group.metrics))continue
        const readings=group.metrics as Array<{checkId?:string,field:string,priority?:string}>
        if(readings.filter(m=>m.priority==='primary').length>3)suggest('too-many-pins',root)
        const keys=readings.map(m=>JSON.stringify([m.checkId??group.checkId??intent.checkId,m.field]))
        if(new Set(keys).size<keys.length)suggest('repeated-reading',root)
      }
    }
    function visit(c: CardComponent | undefined) {
      if (!c || visited.has(c.id) || c.visible === false) return
      visited.add(c.id)
      if (inputs.has(c.component) && !c.disabled && !pathOf(c.value)) suggest('readonly-input', c)
      if (readings.has(c.component) && repeatsUnit(c)) suggest('duplicate-unit', c)
      if (readings.has(c.component) || c.component === 'Text' || c.component === 'Table'||c.component==='Collection') {
        const bound = pathOf(c.value ?? c.values ?? c.text ?? c.rows)
        const check = bound?.match(/^\/checks\/([^/]+)\/value(?:\/|$)/u)?.[1]
        if (check && Object.hasOwn(declaration.checks, check) && !previewed.has(check)) suggest('missing-preview', c)
      }
      if (c.component === 'Card' || c.component === 'Disclosure' || c.component === 'Button') {
        const child = lookup(c.child)
        if (c.component === 'Card' && child?.component === 'Card' &&
          [c, child].every(card => card.warning === undefined && !card.colorScale && card.visible === undefined)) {
          suggest('nested-card', c)
        }
        visit(child)
      }
      if (c.component === 'Tabs' && Array.isArray(c.tabs)) {
        for (const tab of c.tabs) if (tab && typeof tab === 'object' && !Array.isArray(tab)) visit(lookup(tab.child))
      }
      // A data-driven children template has unknown count and visibility.
      if (!layouts.has(c.component) || !Array.isArray(c.children)) return
      const children = c.children.map(lookup)
      children.forEach(visit)
      if (c.component === 'List') return
      // Conditional siblings may be mutually exclusive; never count them as simultaneously visible.
      const stable = children.filter((item): item is CardComponent =>
        !!item && (item.visible === undefined || item.visible === true))
      // Point to the authored control, not a container generated by the Panel shorthand.
      const primaries = stable.filter(item => item.component === 'Button' && item.variant === 'primary')
      const receipts = stable.filter(item => item.component === 'RunReceipt' && item.empty === 'label')
      if (primaries[1]) suggest('primary-overload', primaries[1])
      if (receipts[1]) suggest('idle-receipts', receipts[1])
      const summaries = new Set(stable.filter(item => item.component === 'Status' && item.variant === 'detailed')
        .map(item => `/checks/${item.checkId}/summary`))
      for (const item of stable) {
        if (item.component === 'Text' && summaries.has(pathOf(item.text) ?? '')) suggest('repeated-summary', item)
      }
      if (c.component === 'Row' && stable.length >= 2 && stable.length === children.length &&
        stable.every(item => item.component === 'Card')) {
        suggest('row-cards', c)
      }
      if (c.component !== 'Column') return
      let metrics = 0, actions = 0
      for (const item of children) {
        if (!item || (item.visible !== undefined && item.visible !== true)) {
          metrics = actions = 0
          continue
        }
        metrics = item.component === 'Metric' ? metrics + 1 : 0
        const label = item.component === 'Button' && item.variant !== 'danger' ? lookup(item.child) : undefined
        actions = label?.component === 'Text' && typeof label.text === 'string' && label.text.length <= 12 ? actions + 1 : 0
        if (metrics >= 3) suggest('stacked-metrics', item)
        if (actions >= 3) suggest('stacked-actions', item)
      }
    }
    visit(components.get('root'))
  }
  const presentation = (Object.keys(tips) as Code[]).flatMap(code => findings.get(code) ?? [])
  const edits = [...copy.values()]
  return [...edits.filter(h => h.severity === 'reject'), ...edits.filter(h => h.severity === 'warning'), ...presentation].slice(0,5)
}

export function assertDesign(hints: readonly DesignHint[]) {
  const failures = hints.filter(h => h.severity === 'reject')
  if (failures.length) throw new AppCardError('DESIGN_REJECTED',
    failures.map(h => `[${h.code}] ${[h.surface + '/' + h.component,...h.also ?? []].join(', ')}: ${h.tip}`).join('\n'))
}
