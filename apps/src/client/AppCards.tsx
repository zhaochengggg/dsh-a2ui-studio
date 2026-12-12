/** Isolated machine-detail application region using injected business state. @module */

import { Component, useEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode } from 'react'
import {previewSnapshot} from '../preview.ts'
import type {CardSnapshot} from '../types.ts'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots'
import type { MachineDetailProps } from '../../../machines/contracts.ts'

import type { AppCardsController } from './controller.ts'
import { AppSurface, type RendererHost } from './renderer.tsx'
import css from './app-cards.module.css'
import {Button,IconButton} from '../../../shared/ui.tsx'

/** Read model and commands supplied by the Client plugin, not discovered by React. */
export interface AppCardsInjected {
  readonly hooks: { readonly appCards: AppCardsController }
  readonly openCards: AppCardsController['open']
  readonly invokeCard: AppCardsController['invoke']
  readonly cancelRun: AppCardsController['cancel']
  readonly rereadCards: () => void
  readonly refreshCards: () => void
  readonly previewCard: (id: string) => Promise<CardSnapshot>
}

/** Props derived from the machine-owned slot and this plugin's injection. */
export type AppCardsProps = MachineDetailProps & InjectFace<AppCardsInjected>

/**
 * Render only the selected machine, with independent failures for each surface.
 * @param props - machine owner keys and injected app commands.
 * @returns application cards, a local loading/error state, or an empty region.
 */
export function AppCards(props: AppCardsProps): ReactNode {
  const state = props.useAppCards(value => value)
  const view = state.machineId === props.machineId ? state : null
  return <section className={view?.data && !view.error ? `${css.region} ${css.column}` : css.region}
    aria-label="应用与服务" data-machine-detail-card="apps">
    <MachineCards key={props.machineId} {...props} data={view?.data ?? null} error={view?.error} pending={!!view?.pending} />
  </section>
}

/** A machine change resets the selection before any card can render or open. */
function MachineCards(props: AppCardsProps & { data: CardSnapshot | null; error?: string | null; pending: boolean }): ReactNode {
  const { data, error, pending, machineId, openKey, refreshKey, openCards, rereadCards } = props
  const [selection, setSelection] = useState('')
  const previewId = data?.drafts?.find(draft => draft.id === selection)?.id ?? ''
  const paused = useRef<{ openKey: string | number; refreshKey: string | number } | null>(null)
  useEffect(() => {
    if (selection && !previewId) setSelection('')
  }, [selection, previewId])
  useEffect(() => {
    if (previewId) {
      paused.current ??= { openKey, refreshKey }
      return
    }
    const close = openCards(machineId, openKey, refreshKey)
    // Notifications were paused. On the same open, reread without admitting new checks.
    if (paused.current?.openKey === openKey && paused.current.refreshKey === refreshKey) rereadCards()
    paused.current = null
    return close
  }, [machineId, openKey, refreshKey, openCards, rereadCards, previewId])
  if (error) return <>
    <p role="alert" className={css.error}>{error}</p>
    <Button type="button" onClick={rereadCards}>重新读取应用</Button>
  </>
  if (!data) return <p role="status">正在读取应用…</p>
  return <>
    <header className={css.toolbar}><h4>应用卡片</h4><div className={css.row}>
      {data.drafts?.length ? <select data-mgmt-field="" aria-label="卡片版本" value={previewId} onChange={e => setSelection(e.currentTarget.value)}>
        <option value="">已发布</option>
        {data.drafts.map(d => <option key={d.id} value={d.id}>草稿 v{d.revision} · {new Date(d.createdAt).toLocaleTimeString()}</option>)}
      </select> : null}
      <IconButton label="刷新应用状态" busy={!previewId && pending} disabled={!!previewId || !data.declaration} onClick={props.refreshCards}/>
    </div></header>
    {previewId ? <AppRegionBoundary key={previewId}>
      <DraftPreview id={previewId} machineId={machineId} previewCard={props.previewCard} />
    </AppRegionBoundary> : <CardSurfaces snapshot={data} busy={pending} invoke={props.invokeCard} cancel={props.cancelRun} />}
  </>
}

/** Only the selected draft owns its request, error and scenario. No live fallback. */
function DraftPreview({ id, machineId, previewCard }: Pick<AppCardsProps, 'machineId' | 'previewCard'> & { id: string }): ReactNode {
  const [result, setResult] = useState<CardSnapshot | Error | null>(null)
  const [scenarioIndex, setScenarioIndex] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    async function load() {
      try {
        const draft = await previewCard(id)
        if (draft.machineId !== machineId || draft.declaration?.machineId !== machineId || draft.revision !== draft.declaration.revision) {
          throw new Error('草稿与当前计算机或版本不匹配')
        }
        if (active) setResult(draft)
      } catch (error) {
        if (active) setResult(error instanceof Error ? error : new Error(String(error)))
      }
    }
    void load()
    return () => { active = false }
  }, [id, machineId, previewCard, attempt])
  const simulated = useMemo(() => {
    if (!result || result instanceof Error || !result.declaration) return null
    const scenario = scenarioIndex === '' ? undefined : result.declaration.ui.previewScenarios?.[Number(scenarioIndex)]
    return { ...previewSnapshot(result.declaration, scenario), extensionGeneration: result.extensionGeneration }
  }, [result, scenarioIndex])
  if (result instanceof Error) return <>
    <p role="alert" className={css.error}>无法读取草稿：{result.message}</p>
    <Button type="button" onClick={() => { setResult(null); setAttempt(n => n + 1) }}>重试</Button>
  </>
  if (!simulated) return <p role="status">正在读取草稿…</p>
  return <>
    <div className={css.notice}><strong>模拟预览 · 非真实观测，所有操作禁用</strong>
      <label className={css.field}>预览场景<select data-mgmt-field="" aria-label="预览场景" value={scenarioIndex} onChange={e => setScenarioIndex(e.currentTarget.value)}>
        <option value="">无数据 / 空闲</option>
        {simulated.declaration?.ui.previewScenarios?.map((s, i) => <option key={i} value={i}>{s.name}</option>)}
      </select></label>
    </div>
    <CardSurfaces snapshot={simulated} busy invoke={() => {}} cancel={() => {}} />
  </>
}

function CardSurfaces(host: RendererHost): ReactNode {
  const { declaration } = host.snapshot
  if (!declaration) return <p className={css.secondary}>尚未纳管应用。告诉模型要监控或调节什么，它会按 app-cards-authoring skill 为你制作卡片。</p>
  return declaration.ui.surfaces.toSorted((left, right) => left.order - right.order || left.id.localeCompare(right.id))
    .map(surface => <AppRegionBoundary key={`${declaration.revision}:${surface.id}`}>
      <div className={css.surface} data-studio-surface="">
        <AppSurface declaration={declaration} surfaceId={surface.id} host={host} />
      </div>
    </AppRegionBoundary>)
}

/** Keep malformed data or renderer errors inside one app region. */
export class AppRegionBoundary extends Component<{ readonly children: ReactNode }, { readonly error: Error | null }> {
  override state = { error: null as Error | null }

  /** @param error - render failure. @returns local error state. */
  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  /** @param error - isolated failure. @param info - React component location. */
  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[app-cards] region failed:', error, info.componentStack)
  }

  /** @returns children or a local, non-success error indicator. */
  override render(): ReactNode {
    return this.state.error
      ? <p role="alert" className={css.error}>应用暂不可用：{this.state.error.message}</p>
      : this.props.children
  }
}
