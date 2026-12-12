// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AppCards, type AppCardsProps } from '../src/client/AppCards.tsx'
import { previewSnapshot } from '../src/preview.ts'
import type { CardSnapshot } from '../src/types.ts'
import { interactionFixture } from './interaction-fixture.ts'

afterEach(cleanup)

function card(machineId = 'demo', revision = 1) {
  const doc = interactionFixture()
  return previewSnapshot({ ...doc, machineId, revision,
    ui: { ...doc.ui, previewScenarios: [{ name: '测试场景', checks: {} }] } })
}

function setup() {
  const data = { ...card(), drafts: ['one', 'two'].map(id => ({ id, revision: 2, createdAt: 1 })) }
  const previewCard = vi.fn<AppCardsProps['previewCard']>()
  const props: AppCardsProps = {
    machineId: data.machineId, openKey: 1, refreshKey: 0,
    useAppCards: select => select({ machineId: data.machineId, data, pending: false, error: null }),
    openCards: vi.fn(() => () => {}), invokeCard: vi.fn(), cancelRun: vi.fn(),
    refreshCards: vi.fn(), rereadCards: vi.fn(), previewCard,
  }
  return { ...render(<AppCards {...props} />), props, previewCard }
}

const choose = (value: string) => fireEvent.change(screen.getByLabelText('卡片版本'), { target: { value } })
const refresh = () => screen.getByRole<HTMLButtonElement>('button', { name: '刷新应用状态' })
const region = () => screen.getByRole('region', { name: '应用与服务' })

it('never substitutes live or previous surfaces while a draft loads or fails', async () => {
  const { props, previewCard } = setup()
  const next = Promise.withResolvers<CardSnapshot>()
  previewCard.mockResolvedValueOnce(card('demo', 2)).mockReturnValueOnce(next.promise)
  expect(await screen.findByText('功耗设置')).toBeTruthy()
  choose('one')
  expect(refresh().disabled).toBe(true)
  expect(screen.queryByText('功耗设置')).toBeNull()
  fireEvent.change(await screen.findByLabelText('预览场景'), { target: { value: '0' } })
  expect(await screen.findByText('功耗设置')).toBeTruthy()
  choose('two')
  expect(screen.getByRole('status').textContent).toContain('正在读取草稿')
  expect(screen.queryByLabelText('预览场景')).toBeNull()
  expect(screen.queryByText('功耗设置')).toBeNull()
  await act(async () => next.reject(new Error('草稿已过期')))
  expect(screen.getByRole('alert').textContent).toContain('草稿已过期')
  expect(screen.queryByText('功耗设置')).toBeNull()
  expect(refresh().disabled).toBe(true)
  fireEvent.click(refresh())
  expect(props.refreshCards).not.toHaveBeenCalled()
  choose('')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(await screen.findByText('功耗设置')).toBeTruthy()
  expect(refresh().disabled).toBe(false)
  expect(props.rereadCards).toHaveBeenCalledTimes(1)
})

it('ignores superseded responses even for the same revision and retries only the selected draft', async () => {
  const { previewCard } = setup()
  const first = Promise.withResolvers<CardSnapshot>()
  previewCard.mockReturnValueOnce(first.promise).mockResolvedValueOnce(card('another', 2)).mockResolvedValueOnce(card('demo', 2))
  choose('one')
  choose('two')
  expect((await screen.findByRole('alert')).textContent).toContain('不匹配')
  await act(async () => first.resolve(card('demo', 2)))
  expect(screen.queryByLabelText('预览场景')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  expect((await screen.findByLabelText<HTMLSelectElement>('预览场景')).value).toBe('')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(previewCard.mock.calls.map(([id]) => id)).toEqual(['one', 'two', 'two'])
})

it('resets on a machine change and keeps the apps CSS boundary during loading and errors', async () => {
  const { props, previewCard, rerender } = setup()
  const first = Promise.withResolvers<CardSnapshot>()
  previewCard.mockReturnValueOnce(first.promise)
  choose('one')
  rerender(<AppCards {...props} machineId="next" />)
  expect(region().dataset.machineDetailCard).toBe('apps')
  expect(screen.getByRole('status').textContent).toContain('正在读取应用')
  expect(props.openCards).toHaveBeenLastCalledWith('next', 1, 0)
  await act(async () => first.reject(new Error('上台计算机的错误')))
  expect(screen.queryByRole('alert')).toBeNull()
  rerender(<AppCards {...props} machineId="next" useAppCards={select =>
    select({ machineId: 'next', data: null, pending: false, error: '当前读取失败' })} />)
  expect(region().dataset.machineDetailCard).toBe('apps')
  expect(screen.getByRole('alert').textContent).toBe('当前读取失败')
  fireEvent.click(screen.getByRole('button', { name: '重新读取应用' }))
  expect(props.rereadCards).toHaveBeenCalledTimes(1)
})

it('does not reopen a removed draft or duplicate a queued refresh when resuming live data', async () => {
  const { props, previewCard, rerender } = setup()
  previewCard.mockResolvedValue(card('demo', 2))
  choose('one')
  expect(await screen.findByLabelText('预览场景')).toBeTruthy()
  rerender(<AppCards {...props} refreshKey={1} />)
  expect(props.openCards).toHaveBeenCalledTimes(1)
  rerender(<AppCards {...props} refreshKey={1} useAppCards={select =>
    select({ machineId: 'demo', data: card(), pending: false, error: null })} />)
  expect(props.openCards).toHaveBeenLastCalledWith('demo', 1, 1)
  expect(props.rereadCards).not.toHaveBeenCalled()
  rerender(<AppCards {...props} refreshKey={1} />)
  expect(screen.getByLabelText<HTMLSelectElement>('卡片版本').value).toBe('')
  expect(previewCard).toHaveBeenCalledTimes(1)
})
