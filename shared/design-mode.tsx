import { useId, useState } from 'react'
import { Button, Icon } from './ui.tsx'
import type { DesignMode } from '../apps/src/config.ts'

// Native plugins.row.config contract. The plugin manager owns the subscription,
// transport, profile, and revision; the card panel doesn't need a settings service.
interface ConfigPageForm {
  state: {
    status: 'loading' | 'ready' | 'unavailable'
    writable: boolean
    revision?: number
    value?: { designMode?: DesignMode }
  }
  mutate(ops: {op: 'set'; path: string[]; value: DesignMode}[], revision: number): Promise<boolean>
}

type FormState = ConfigPageForm['state']
const modes = [
  {value:'auto', name:'自动设计', description:'插件根据应用功能排版'},
  {value:'free', name:'自由设计', description:'Agent 自由编排组件'},
] as const

export function ComputerSettingsIcon({size}: {size:number}) {
  return <Icon size={size} />
}

export function ComputerSettings({useStudioSettings, mutate}: {
  useStudioSettings: (select:(state:FormState)=>FormState)=>FormState
  mutate: ConfigPageForm['mutate']
}) {
  const state = useStudioSettings(s=>s)
  return <section data-mgmt-computer-settings="">
    <h2>计算机</h2>
    <DesignModeSettings view="section" form={{state,mutate}}/>
  </section>
}

export function DesignModeSettings({view, form}: {view: 'summary' | 'page' | 'section'; form?: ConfigPageForm}) {
  const label = useId()
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  if (view === 'summary') return '卡片生成模式'
  const state = form?.state
  const mode = state?.value?.designMode
  const enabled = state?.status === 'ready' && state.writable && state.revision != null && !pending
  async function change(next: DesignMode) {
    if (!form || !enabled || state?.revision == null || next === mode) return
    setFailed(false)
    setPending(true)
    try {
      const saved = await form.mutate([{op: 'set', path: ['designMode'], value: next}], state.revision)
      setFailed(!saved)
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
    }
  }
  const section = view==='section'
  return <div data-mgmt-design-mode={view}>
    <div>
      <strong id={label}>卡片生成模式</strong>
      {failed ? <span role="alert">未保存，请重试</span> : section && enabled ? null :
        <span role="status">{state?.status === 'loading' ? '正在读取…'
          : !mode ? '当前环境不支持在线设置'
          : pending ? '正在保存…'
          : !state?.writable ? '当前设置只读'
          : mode === 'auto' ? '插件按用途排版，已有卡片保持不变。' : '由 Agent 自由编排组件，已有卡片保持不变。'}</span>}
    </div>
    {mode && <div role="group" aria-labelledby={label} aria-busy={pending}>
      {modes.map(item=><Button key={item.value} data-variant="quiet" disabled={!enabled}
        aria-label={item.name} aria-pressed={mode===item.value} onClick={()=>change(item.value)}>
        {item.name}
        {section && <><span>{item.description}</span>{mode===item.value && <Icon name="check"/>}</>}
      </Button>)}
    </div>}
  </div>
}
