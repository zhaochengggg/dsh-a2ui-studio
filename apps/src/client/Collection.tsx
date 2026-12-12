import { useId, useState } from 'react'
import { Button } from '../../../shared/ui.tsx'
import { collectionSchema } from '../collection.ts'
import type { CardComponent } from '../types.ts'
import { evidenceText, qualityOf } from './quality.ts'
import type { RendererHost } from './renderer.tsx'
import css from './app-cards.module.css'

function own(value: unknown, key?: string): unknown {
  if (key && value && typeof value === 'object' && Object.hasOwn(value, key)) {
    return (value as Record<string, unknown>)[key]
  }
}

function display(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return typeof value === 'string' && value.trim() && !/[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u.test(value)
    ? value : undefined
}

// Keep an identifier byte-for-byte intact, including its original JSON type.
function identity(value: unknown) {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value
  if (typeof value === 'string' && value.length <= 512 && value.trim() === value && display(value)) return value
}

export function Collection({spec, host, disabled}: {
  spec: CardComponent; host: RendererHost; disabled: boolean
}) {
  const [expanded, setExpanded] = useState(0)
  const listId = useId()
  const { id, component, ...props } = spec
  const { rows, key, title, subtitle, status, warning, action, checkId, limit = 4 } = collectionSchema.parse(props)
  const { snapshot } = host
  const check = snapshot.checks[checkId]
  const quality = qualityOf([check], snapshot.revision)
  const items = rows.path.split('/').slice(4).reduce<unknown>(own, check?.value)
  if (quality !== 'current' || !Array.isArray(items) || !items.length) {
    return <span className={css.secondary} role="status">
      {evidenceText[quality] || (Array.isArray(items) ? '暂无条目' : '列表不可用')}
    </span>
  }

  // Check uniqueness across the whole collection, including collapsed items.
  const counts = new Map<string, number>()
  const alerts: number[] = [], normal: number[] = []
  items.forEach((item, index) => {
    const target = identity(own(item, key))
    if (target !== undefined) counts.set(String(target), (counts.get(String(target)) ?? 0) + 1)
    const bucket = own(item, warning) === true ? alerts : normal
    bucket.push(index)
  })
  const available = action && snapshot.actions[action.id]
  const blocked = disabled || host.busy || !available?.enabled || snapshot.runs.some(run =>
    run.revision === snapshot.revision && run.kind === 'action' && run.entryId === action?.id &&
    (run.state === 'running' || run.state === 'queued'))
  const visible = Math.min(items.length, limit + expanded)
  const remaining = items.length - visible
  const hiddenAlerts = Math.max(0, alerts.length - visible)
  const more = Math.min(remaining, 32)

  return <>
    <div className={css.collection} id={listId} role="list">
      {alerts.concat(normal).slice(0, visible).map((index, position) => {
        const item = items[index]
        const target = identity(own(item, key))
        const unique = target !== undefined && counts.get(String(target)) === 1
        const name = display(own(item, title))
        const detail = display(own(item, subtitle))
        const warned = position < alerts.length
        const state = display(own(item, status))
        const invalid = target === undefined ? '缺少有效标识' : !unique ? '标识重复' : !name ? '缺少名称' : undefined
        const reason = invalid ?? available?.reason
        const run = () => {
          if (!action || blocked || invalid || !unique || qualityOf([check], snapshot.revision) !== 'current') return
          const prompt = '确认' + action.label + '「' + name + '」？' +
            (name === String(target) ? '' : '\nID：' + target) + (action.confirm ? '\n' + action.confirm : '')
          if (window.confirm(prompt) && qualityOf([check], snapshot.revision) === 'current') {
            host.invoke(action.id, { [action.inputKey]: target })
          }
        }
        return <div role="listitem" key={unique ? 'id:' + target : 'invalid:' + index}
          className={css.collectionRow} data-warning={warned || undefined}>
          <div className={css.collectionName}>
            <bdi title={name}>{name ?? target ?? '—'}</bdi>
            {detail && <span className={css.secondary} title={detail}>{detail}</span>}
          </div>
          {(state || warned) && <span className={css.collectionStatus} title={state}>
            {warned && state && state !== '异常' ? '异常 · ' : ''}{state ?? '异常'}
          </span>}
          {action && <Button aria-label={action.label + ' ' + (name ?? target ?? '')} title={reason}
            disabled={blocked || !!invalid} onClick={run}>{action.label}</Button>}
        </div>
      })}
    </div>
    {items.length > limit && <div className={css.row}>
      {remaining > 0 && <Button data-variant="borderless" aria-controls={listId} onClick={() => setExpanded(expanded + more)}>
        {remaining === more ? '展开其余 ' + more + ' 项' : '再显示 ' + more + ' 项'}
        {hiddenAlerts > 0 ? '（' + hiddenAlerts + ' 项异常）' : ''}
      </Button>}
      {expanded > 0 && <Button data-variant="borderless" aria-controls={listId} onClick={() => setExpanded(0)}>收起</Button>}
    </div>}
  </>
}
