// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PublicationApproval } from '../src/client/PublicationApproval.tsx'
import { publishApproval, publishRejection, selectPublicationApproval } from '../src/review-question.ts'

afterEach(cleanup)

const id = 'app-cards:74e883e2-1c1d-4a61-8a14-c9006c11c9ab'
const detail = '新增：设置功耗\nnvidia-smi -i 0 -pl 200\n\n发布不会执行命令。'

function pending() {
  return {
    kind: 'question', key: 'pending:1',
    questions: [{ id, question: '发布应用卡片：gpu-host', detail, intent: {
      kind: 'approval', approve: publishApproval, reject: publishRejection, display: { detail: { en: detail } },
    } }],
    snapshot: vi.fn(() => ({ channel: 'waterfall', closed: false })),
    answer: vi.fn(async () => {}),
  }
}

describe('application publication decision', () => {
  it('matches only blocking publication questions rather than generic asks, removal or other approvals', () => {
    const question = pending()
    expect(selectPublicationApproval({ pendingInteraction: question })).not.toBeNull()
    for (const changes of [{ id: 'app-cards:remove:machine' }, { id: 'cua-app-access' }, { intent: undefined }, { multiSelect: true }]) {
      expect(selectPublicationApproval({ pendingInteraction: { ...question, questions: [{ ...question.questions[0], ...changes }] } })).toBeNull()
    }
  })

  it('reuses the native card, sends the exact answer once, and offers no persistent grant', async () => {
    const question = pending()
    const factory = vi.fn(() => null)
    render(<PublicationApproval matched={selectPublicationApproval({ pendingInteraction: question })!} renderFactorySlot={factory} />)
    const [slot, props] = factory.mock.calls[0] as unknown as [string, {
      description: string; canAnswer(): boolean; onAllow(): Promise<void>; onReject(): Promise<void>; onAlways?: () => void
    }]
    expect(slot).toBe('conversation.approval.card')
    expect(props.description).toBe(detail)
    expect(props.onAlways).toBeUndefined()
    expect(props.canAnswer()).toBe(true)
    await props.onAllow()
    expect(question.answer).toHaveBeenCalledExactlyOnceWith({ answers: [{ id, selected: [publishApproval] }] })
    question.snapshot.mockReturnValue({ channel: 'none', closed: true })
    expect(props.canAnswer()).toBe(false)
  })

  it('keeps both actions available without the optional native factory and reports transport failure', async () => {
    const question = pending()
    question.answer.mockRejectedValueOnce(new Error('panel disconnected'))
    render(<PublicationApproval matched={selectPublicationApproval({ pendingInteraction: question })!} />)
    expect(screen.getByText(/nvidia-smi/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: publishApproval }))
    expect(await screen.findByRole('status')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: publishRejection }))
    expect(question.answer.mock.calls[1]).toEqual([{ answers: [{ id, selected: [publishRejection] }] }])
  })
})
