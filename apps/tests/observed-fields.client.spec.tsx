// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { compileIntent } from '../src/auto-design.ts'
import { AppSurface } from '../src/client/renderer.tsx'
import { previewSnapshot } from '../src/preview.ts'
import type { CardDeclaration, CheckObservation } from '../src/types.ts'
import { interactionFixture } from './interaction-fixture.ts'

afterEach(() => { cleanup(); vi.useRealTimers() })

const reading = (limit: number | string, preset = 'balanced') => ({value:{config:{limit, preset}}})
type Observation = Partial<CheckObservation> | null

function setup(initial: Observation = reading(42)) {
  const base = interactionFixture()
  const context: CardDeclaration = {...base,
    checks:{runtime:{appId:'gpu', label:'配置', operation:'read', input:{literal:{}},
      evaluate:{language:'jsonata', source:'{}'}, freshForMs:30000}},
    actions:{apply:{...base.actions.apply!, input:{ref:'/input'}, invalidates:['runtime']}},
  }
  const surface = compileIntent({id:'main', appId:'gpu', order:0, intent:{
    version:2, type:'settings', title:'推理设置', checkId:'runtime',
    fields:[
      {key:'limit', label:'Limit', type:'auto', initial:10, current:'config/limit', min:1, max:100, step:1},
      {key:'preset', label:'Preset', type:'choice', initial:'fast', current:'config/preset',
        options:['fast', 'balanced', 'quiet']},
    ], actions:{apply:'apply'},
  }}, context)
  const declaration = {...context, ui:{...context.ui, surfaces:[surface]}}
  const invoke = vi.fn()
  let sequence = 0
  const view = (next: Observation) => {
    const preview = previewSnapshot(declaration, {name:'配置', checks:{
      runtime:{health:'healthy', summary:'运行中', ...reading(42)},
    }})
    sequence++
    const snapshot = {...preview, sequence, actions:{apply:{enabled:true}}, checks:next === null ? {} : {
      runtime:{...preview.checks.runtime!, observedAt:Date.now()+sequence, ...next},
    }}
    return <AppSurface declaration={declaration} surfaceId="main"
      host={{snapshot, busy:false, invoke, cancel:vi.fn()}} />
  }
  const {rerender} = render(view(initial))
  return {
    invoke, surface, refresh:(next: Observation) => rerender(view(next)),
    slider:() => screen.getByRole('slider', {name:'Limit'}) as HTMLInputElement,
    preset:(name:string) => screen.getByRole('radio', {name}) as HTMLInputElement,
    apply:() => screen.getByRole('button', {name:'应用'}) as HTMLButtonElement,
  }
}

it('hydrates nested observations, submits a scalar choice, and never writes into declaration defaults', async () => {
  const {slider, preset, refresh, apply, surface, invoke} = setup()
  expect(slider().value).toBe('42')
  expect(preset('balanced').checked).toBe(true)
  refresh(reading(51, 'quiet'))
  expect(slider().value).toBe('51')
  expect(preset('quiet').checked).toBe(true)
  expect(invoke).not.toHaveBeenCalled()
  fireEvent.click(apply())
  await act(async () => { await Promise.resolve() })
  expect(invoke).toHaveBeenCalledExactlyOnceWith('apply', {limit:51, preset:'quiet'})
  expect(surface.formInitial).toEqual({limit:10, preset:['fast']})
})

it('protects only edited fields until a matching fresh value is read back', () => {
  const {slider, preset, refresh, invoke} = setup()
  fireEvent.change(slider(), {target:{value:'72'}})
  refresh(reading(48, 'quiet'))
  expect(slider().value).toBe('72')
  expect(preset('quiet').checked).toBe(true)
  fireEvent.click(preset('fast'))
  refresh({...reading(72, 'fast'), stale:true})
  refresh(reading(53, 'balanced'))
  expect(slider().value).toBe('72')
  expect(preset('fast').checked).toBe(true)
  refresh(reading(72, 'balanced'))
  refresh(reading(60, 'balanced'))
  expect(slider().value).toBe('60')
  expect(preset('fast').checked).toBe(true)
  refresh(reading(61, 'fast'))
  refresh(reading(62, 'quiet'))
  expect(preset('quiet').checked).toBe(true)
  expect(invoke).not.toHaveBeenCalled()
})

it('blocks default submission when no initial observation is available, then recovers', () => {
  const {refresh, apply, slider, invoke} = setup(null)
  expect(apply().disabled).toBe(true)
  fireEvent.click(apply())
  refresh(reading(25))
  expect(slider().value).toBe('25')
  expect(apply().disabled).toBe(false)
  expect(invoke).not.toHaveBeenCalled()
})

it.each<[string, Observation]>([
  ['missing field', {value:{config:{preset:'fast'}}}],
  ['wrong type', reading('45')],
  ['off step', reading(4.5)],
  ['out of bounds', reading(101)],
  ['unknown choice', reading(15,'missing')],
  ['expired', {...reading(18), expiresAt:0}],
  ['old revision', {...reading(19), revision:0}],
  ['failed check', {...reading(20), error:'offline'}],
  ['stale check', {...reading(21), stale:true}],
  ['removed check', null],
])('refuses to submit an old draft on %s and resumes when trustworthy', async (_, invalid) => {
  const {refresh, slider, apply, invoke} = setup()
  fireEvent.change(slider(), {target:{value:'73'}})
  refresh(invalid)
  expect(apply().disabled).toBe(true)
  fireEvent.click(apply())
  await act(async () => { await Promise.resolve() })
  expect(invoke).not.toHaveBeenCalled()
  refresh(reading(59))
  expect(slider().value).toBe('73')
  expect(apply().disabled).toBe(false)
})

it('blocks apply when a check expires even without a host update', () => {
  vi.useFakeTimers()
  const {apply, invoke} = setup({...reading(40), expiresAt:Date.now()+500})
  expect(apply().disabled).toBe(false)
  act(() => { vi.advanceTimersByTime(510) })
  expect(apply().disabled).toBe(true)
  fireEvent.click(apply())
  expect(invoke).not.toHaveBeenCalled()
})
