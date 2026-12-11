import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { buildReview } from '../src/review.ts'
import { canonicalJson, digest, executionDigest } from '../src/digest.ts'
import type { CardDeclaration, CardProposal, ExecOperation, FlowOperation, ProposalId } from '../src/types.ts'

async function proposal(): Promise<CardProposal> {
  const declaration = JSON.parse(await readFile(new URL('../examples/minimal.json', import.meta.url), 'utf8')) as CardDeclaration
  const contexts = {
    local: { kind: 'host' as const, cwd: '/tmp', argvPrefix: [], identity: 'context-identity', display: 'DSH Host /tmp' },
  }
  return {
    id: randomUUID() as ProposalId, declaration, expectedRevision: 0,
    executionDigest: executionDigest(declaration, contexts), documentDigest: digest(declaration),
    contexts, askRef: 'user ask', createdAt: 1234,
  }
}

describe('frozen execution review', () => {
  it('keeps an observation-only question short and distinguishes publication from execution', async () => {
    const candidate = await proposal()
    const review = buildReview(candidate, null)
    expect(review.title).toBe('发布应用卡片：example-host')
    expect(review.plain.split('\n')).toHaveLength(3)
    expect(review.detail).toContain('声明为观察')
    expect(review.detail).toContain('发布不会执行命令')
    expect(review.detail).not.toContain('process.stdout.write')
    expect(review.detail).not.toContain(candidate.executionDigest)
  })

  it('lists exact new write commands and only the changed command on subsequent publications', async () => {
    const candidate = await exampleWrites()
    const initial = buildReview(candidate, null)
    expect(initial.detail).toContain('nvidia-smi -i 0 -pl 200')
    expect(initial.detail).toContain('systemctl restart example.service')
    expect(initial.detail).toContain('DSH Host /tmp')
    expect(initial.detail).not.toMatch(/process\.stdout\.write|additionalProperties|\bjsonata\b/)
    const updated = { ...candidate, declaration: { ...candidate.declaration, data: { watts: '220' } } }
    const review = buildReview(updated, candidate)
    expect(review.detail).toContain('nvidia-smi -i 0 -pl 220')
    expect(review.detail).not.toContain('systemctl')
    expect(review.plain).not.toContain('```')
    expect(buildReview(candidate, candidate).detail).toContain('没有新增或改动的变更命令')
  })

  it('does not mistake unchanged command text for unchanged parameters, context or triggers', async () => {
    const candidate = await exampleWrites()
    const d = candidate.declaration
    const power = d.operations.power as ExecOperation
    const contexts = { ...candidate.contexts, local: { ...candidate.contexts.local!, identity: 'replaced-host-key' } }
    const parameterChange = { ...candidate, declaration: { ...d, operations: { ...d.operations, power: {
      ...power, inputSchema: { ...power.inputSchema, properties: { watts: { type: 'string' as const, enum: ['200', '220'] } } },
    } } } }
    const bindingChange = { ...candidate, declaration: { ...d, actions: { ...d.actions, setPower: {
      ...d.actions.setPower!, input: { literal: { watts: '220' } },
    } } } }
    expect(buildReview(parameterChange, candidate).plain).toContain('新参数范围')
    expect(buildReview(parameterChange, candidate).plain).toContain('watts："200" / "220"')
    expect(buildReview({ ...candidate, contexts }, candidate).plain).toContain('连接身份已变更')
    const trigger = buildReview(bindingChange, candidate).plain
    expect(trigger).toContain('nvidia-smi -i 0 -pl 200')
    expect(trigger).toContain('触发条件、调用路径或输入绑定已变更')
    expect(trigger).toContain('设置功耗的输入 → {"watts":"220"}')
    expect(trigger).not.toContain('systemctl')
  })

  it('surfaces indirect write changes through composite step dependencies and effect relabeling', async () => {
    const candidate = await exampleWrites()
    const d = candidate.declaration
    const say = d.operations.say as ExecOperation
    const flow: FlowOperation = {
      kind: 'flow', timeoutMs: 6000, inputSchema: { type: 'object' }, concurrency: 1,
      steps: [
        { id: 'observe', operation: 'say', after: [], runAfter: 'success', onError: 'stop', input: { literal: {} } },
        { id: 'write', operation: 'power', after: ['observe'], runAfter: 'success', onError: 'stop', input: { literal: {} } },
      ], output: { literal: {} }, outputSchema: { type: 'object' },
    }
    const prior = { ...candidate, declaration: { ...d, operations: { ...d.operations, apply: flow }, actions: { ...d.actions,
      setPower: { ...d.actions.setPower!, operation: 'apply' },
    } } }
    const next = { ...prior, declaration: { ...prior.declaration, operations: { ...prior.declaration.operations, say: { ...say, timeoutMs: 9000 } } } }
    const review = buildReview(next, prior)
    expect(review.plain).toContain('改动：设置功耗')
    expect(review.plain).toContain('nvidia-smi -i 0 -pl 200')
    expect(review.plain).not.toContain('systemctl')
    const relabeled = { ...candidate, declaration: { ...d, operations: { ...d.operations, power: { ...d.operations.power, effect: 'observe' } as ExecOperation } } }
    expect(buildReview(relabeled, candidate).plain).toContain('重新标记为观察，仍可执行')
  })

  it('keeps layout changes outside execution identity and includes all static execution data', async () => {
    const candidate = await proposal()
    const layout = { ...candidate.declaration, ui: { ...candidate.declaration.ui, surfaces: [] } }
    expect(executionDigest(layout, candidate.contexts)).toBe(candidate.executionDigest)
    expect(executionDigest({ ...layout, data: { changed: true } }, candidate.contexts)).not.toBe(candidate.executionDigest)
    expect(digest({ a: 1, b: 2 })).toBe(digest({ b: 2, a: 1 }))
    expect(() => canonicalJson({ value: undefined })).toThrow('plain JSON')
    expect(() => canonicalJson({ value: Infinity })).toThrow('plain JSON')
  })
})

async function exampleWrites(): Promise<CardProposal> {
  const candidate = await proposal()
  const d = candidate.declaration
  const base = { ...d.operations.say as ExecOperation, effect: 'change' as const }
  return { ...candidate, declaration: { ...d, data: { watts: '200' }, operations: { ...d.operations,
    power: { ...base, program: { kind: 'argv', executable: 'nvidia-smi', args: [{ literal: '-i' }, { literal: '0' }, { literal: '-pl' }, { ref: '/data/watts' }] } },
    restart: { ...base, program: { kind: 'argv', executable: 'systemctl', args: [{ literal: 'restart' }, { literal: 'example.service' }] } },
  }, actions: { ...d.actions,
    setPower: { ...d.actions.say!, label: '设置功耗', operation: 'power' },
    restart: { ...d.actions.say!, label: '重启服务', operation: 'restart' },
  } } }
}
