// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ComputerSettings, DesignModeSettings } from '../shared/design-mode.tsx'

afterEach(cleanup)
const state = {status: 'ready' as const, value: {designMode: 'auto' as const}, writable: true, revision: 9}

it('uses the supplied host form in Settings, with no separate preferences or launcher', async () => {
  const mutate = vi.fn().mockResolvedValue(true)
  const view = (mode:'free'|'auto',revision:number,writable=true) => <ComputerSettings
    useStudioSettings={select=>select({...state,value:{designMode:mode},revision,writable})} mutate={mutate}/>
  const {rerender}=render(view('auto',9))
  expect(screen.getByRole('heading',{name:'计算机'})).toBeTruthy()
  expect(screen.queryByText('打开计算机面板')).toBeNull()
  const free=screen.getByRole('button',{name:'自由设计',pressed:false})
  fireEvent.click(free)
  expect(mutate).toHaveBeenCalledWith([{op:'set',path:['designMode'],value:'free'}],9)
  expect(await screen.findByText('正在保存…')).toBeTruthy()
  await vi.waitFor(()=>expect(free.hasAttribute('disabled')).toBe(false))
  rerender(view('free',10))
  expect(free.getAttribute('aria-pressed')).toBe('true')
  rerender(view('auto',11,false))
  expect(free.getAttribute('aria-pressed')).toBe('false')
  expect(free.hasAttribute('disabled')).toBe(true)
  expect(mutate).toHaveBeenCalledTimes(1)
})

it('switches the current plugin row through the host form, showing only the accepted state', async () => {
  const mutate = vi.fn().mockResolvedValue(true)
  const {rerender} = render(<DesignModeSettings view="page" form={{state, mutate}}/>)
  expect(screen.getByRole('group', {name: '卡片生成模式'})).toBeTruthy()
  const auto = screen.getByRole('button', { name: '自动设计', pressed: true })
  const free = screen.getByRole('button', { name: '自由设计', pressed: false })
  fireEvent.click(auto)
  expect(mutate).not.toHaveBeenCalled()
  fireEvent.click(free)
  expect(free.hasAttribute('disabled')).toBe(true)
  expect(free.getAttribute('aria-pressed')).toBe('false')
  expect(mutate).toHaveBeenCalledWith([{op:'set', path:['designMode'], value:'free'}],9)
  rerender(<DesignModeSettings view="page" form={{state:{...state,revision:10,value:{designMode:'free'}},mutate}}/>)
  expect(await screen.findByText(/Agent/)).toBeTruthy()
  expect(free.getAttribute('aria-pressed')).toBe('true')
  mutate.mockResolvedValueOnce(false)
  fireEvent.click(auto)
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(free.getAttribute('aria-pressed')).toBe('true')
  expect(mutate).toHaveBeenLastCalledWith([{op:'set', path:['designMode'], value:'auto'}],10)
})

it('does not offer writes for a read-only, missing or summary form', () => {
  const mutate = vi.fn()
  const {rerender} = render(<DesignModeSettings view="page" form={{state:{...state,writable:false},mutate}}/>)
  for (const b of screen.getAllByRole('button')) expect(b.hasAttribute('disabled')).toBe(true)
  rerender(<DesignModeSettings view="page"/>)
  expect(screen.queryByRole('button')).toBeNull()
  rerender(<DesignModeSettings view="summary"/>)
  expect(screen.queryByRole('button')).toBeNull()
  expect(mutate).not.toHaveBeenCalled()
})
