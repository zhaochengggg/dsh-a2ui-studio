import {Button} from '../../../shared/ui.tsx'
import { useRef, useState, type ReactNode } from 'react'
import { publishApproval, publishRejection, type selectPublicationApproval } from '../review-question.ts'

type Matched = NonNullable<ReturnType<typeof selectPublicationApproval>>
type CardProps = {
  requestKey: string
  title: string
  description: string
  allowLabel: string
  canAnswer: () => boolean
  onAllow: () => Promise<void>
  onReject: () => Promise<void>
}

/** Reuse DSH's decision chrome, including its existing pending answer lifetime. */
export function PublicationApproval({ matched, renderFactorySlot }: {
  matched: Matched
  renderFactorySlot?: (name: string, props: CardProps, options: { fallback: ReactNode }) => ReactNode
}) {
  const { pending, questionId, title, detail } = matched
  const answer = (label: string) => pending.answer({ answers: [{ id: questionId, selected: [label] }] })
  const props: CardProps = {
    requestKey: pending.key, title, description: detail, allowLabel: publishApproval,
    canAnswer: () => { const state = pending.snapshot(); return !state.closed && state.channel !== 'none' },
    onAllow: () => answer(publishApproval), onReject: () => answer(publishRejection),
  }
  const fallback = <ApprovalFallback key={pending.key} {...props} />
  return <div data-app-card-publication="">{renderFactorySlot === undefined ? fallback
    : renderFactorySlot('conversation.approval.card', props, { fallback })}</div>
}

/** Some DSH web profiles omit the optional native approval-card factory. */
function ApprovalFallback({ title, description, canAnswer, onAllow, onReject }: CardProps) {
  const [waiting, setWaiting] = useState(false)
  const submitting = useRef(false)
  const [failed, setFailed] = useState(false)
  const send = async (action: () => Promise<void>) => {
    if (submitting.current || !canAnswer()) return
    submitting.current = true
    setWaiting(true)
    setFailed(false)
    try { await action() } catch { submitting.current = false; setFailed(true); setWaiting(false) }
  }
  return <section data-app-card-approval-fallback="" aria-label={title} aria-busy={waiting}>
    <strong>{title}</strong>
    <p>{description}</p>
    {failed && <span role="status">未能提交，请重试。</span>}
    <div data-app-card-approval-actions="">
      <Button type="button" disabled={waiting} onClick={() => { void send(onReject) }}>{publishRejection}</Button>
      <Button type="button" data-variant="primary" disabled={waiting} onClick={() => { void send(onAllow) }}>{publishApproval}</Button>
    </div>
  </section>
}
