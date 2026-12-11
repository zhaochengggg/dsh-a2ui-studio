import type { AskUserQuestionAnswer, AskUserQuestionItem } from '@deepseek-ai/dsh-user-questions/types'

export const publishApproval = '授权并发布'
export const publishRejection = '不发布'

/** Only our frozen-publication questions use this composer contribution. */
export interface PendingReviewQuestion {
  readonly kind: 'question'
  readonly key: string
  readonly questions: readonly AskUserQuestionItem[]
  snapshot(): { readonly channel: string; readonly closed: boolean }
  answer(value: AskUserQuestionAnswer): Promise<void>
}

export function selectPublicationApproval({ pendingInteraction }: { pendingInteraction?: unknown }) {
  const pending = pendingInteraction as Partial<PendingReviewQuestion> | undefined
  if (pending?.kind !== 'question' || pending.questions?.length !== 1 || typeof pending.key !== 'string' ||
      typeof pending.snapshot !== 'function' || typeof pending.answer !== 'function') return null
  const item = pending.questions[0]!
  const intent = item.intent
  if (!/^app-cards:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(item.id) ||
      intent?.kind !== 'approval' || intent.approve !== publishApproval || intent.reject !== publishRejection ||
      intent.always !== undefined || item.multiSelect === true || typeof intent.display?.detail?.en !== 'string') return null
  return { pending: pending as PendingReviewQuestion, questionId: item.id, title: item.question, detail: intent.display.detail.en }
}
