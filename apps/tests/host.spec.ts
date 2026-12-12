import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LlmRuntime, { ToolCallId, createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import SkillRegistry, { renderSkillContent } from '@deepseek-ai/dsh-skill'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import UserQuestions from '@deepseek-ai/dsh-user-questions'
import type { AskUserQuestionRequest } from '@deepseek-ai/dsh-user-questions'
import MachineManagement from '../../machines/index.mjs'
import AppCards from '../src/index.ts'
import type { Config, DesignMode } from '../src/config.ts'
import type { CardComponent, CardDeclaration, ExecOperation, MachineId, RunRecord } from '../src/types.ts'

const execute = promisify(execFile)
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  vi.unstubAllEnvs()
})

async function boot(designMode?: Config['designMode']) {
  const directory = await mkdtemp(fileURLToPath(new URL('./fixtures/.host-', import.meta.url)))
  cleanups.push(() => rm(directory, { recursive: true, force: true }))
  const catalogPath = join(directory, 'catalog')
  await mkdir(join(catalogPath, 'machines','example-host'), { recursive: true })
  await writeFile(join(catalogPath,'machines','example-host','machine.json'),JSON.stringify({version:1,id:'example-host',name:'Example Host',purpose:'Isolated test machine',aliases:[],connections:[],archived:false,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()}))
  await execute('git', ['init', '-q', catalogPath])
  await execute('git', ['-C', catalogPath, 'add', 'machines'])
  await execute('git', ['-C', catalogPath, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Test inventory'])
  vi.stubEnv('DSH_APP_CARDS_EXAMPLE_ROOT', directory)
  const configUrl = pathToFileURL(join(directory, 'cordis.yml'))
  await copyFile(new URL('./fixtures/host/cordis.yml', import.meta.url), configUrl)
  const ctx = new Context()
  cleanups.push(() => ctx.fiber.dispose())
  ctx.baseUrl = `${pathToFileURL(directory).href}/`
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-llm', LlmRuntime], ['@deepseek-ai/dsh-session', SessionStore],
    ['@deepseek-ai/dsh-session-projection', SessionProjections],
    ['@deepseek-ai/dsh-system-prompt', SystemPrompt], ['@deepseek-ai/dsh-tools', ToolRuntime],
    ['@deepseek-ai/dsh-tool-executor-native', NativeToolExecutor],
    ['@deepseek-ai/dsh-skill', SkillRegistry], ['@deepseek-ai/dsh-agent', AgentRegistry],
    ['@deepseek-ai/dsh-agent-loop', AgentLoop], ['@deepseek-ai/dsh-subprocess-local', LocalSubprocess],
    ['@deepseek-ai/dsh-user-questions', UserQuestions], ['dsh-control-studio/machines', MachineManagement],
    ['@deepseek-ai/dsh-app-cards', designMode === undefined ? AppCards : class extends AppCards {
      constructor(ctx: Context, config: Config) { super(ctx, { ...config, designMode }) }
    }],
  ])
  ctx.loader.internal = {
    version: 'v2',
    async import(specifier: string) {
      if (!modules.has(specifier)) throw new Error(`Unexpected fixture module: ${specifier}`)
      return modules.get(specifier)
    },
  // Loader tests substitute module acquisition; Node's private cache methods are not used by these entries.
  } as unknown as NonNullable<typeof ctx.loader.internal>
  await ctx.loader.create({ name: 'cordis:include', config: { path: configUrl.href } })
  await ctx.loader.await()
  const handle = await ctx.agents.create({
    sessionId: SessionId(randomUUID()), meta: { cwd: directory },
    agentOptions: { provider: 'fixture', model: 'fixture' },
  })
  const requests: AskUserQuestionRequest[] = []
  let approve = true
  ctx.on('user-questions/request', async (request) => {
    requests.push(request)
    const question = request.questions[0]
    if (question === undefined) throw new Error('Expected one review')
    return { answers: [{ id: question.id, selected: [approve ? question.options?.[0]?.label ?? '' : '不发布'] }] }
  })
  const call = async (name: string, args: unknown) => {
    const batch = await ctx.tools.execute({
      calls: [{ type: 'tool-call', id: ToolCallId(randomUUID()), name, arguments: JSON.stringify(args) }],
      agent: handle.agent, signal: new AbortController().signal,
    })
    const result = batch.results[0]?.result
    if (!result) throw new Error(`Missing tool result for ${name}`)
    if (result.isError) throw new Error(result.error.message)
    const text = result.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('')
    return JSON.parse(text) as Record<string, unknown>
  }
  const declaration = JSON.parse(await readFile(new URL('../examples/minimal.json', import.meta.url), 'utf8')) as CardDeclaration
  const candidate: CardDeclaration = { ...declaration, contexts: { local: { kind: 'host', cwd: directory } } }
  return { ctx, directory, candidate, requests, call, handle, decline: () => { approve = false } }
}

class ScriptedAdapter extends LlmAdapter {
  private at = 0
  constructor(private readonly responses: ((options: GenerateOptions) => StreamChunk[])[]) { super() }
  override resolveModel(provider: string, model: string) {
    return Promise.resolve({ provider, id: model, name: model })
  }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const response = this.responses[this.at++]
    if (response === undefined) throw new Error('Unexpected extra model request')
    for (const chunk of response(options)) yield chunk
  }
}

function toolResponse(id: string, name: string, args: object): StreamChunk[] {
  const callId = ToolCallId(id)
  return [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 0, id: callId, name, argumentsDelta: JSON.stringify(args) },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id: callId, name, arguments: JSON.stringify(args) } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ]
}

async function settled(ctx: Context, receipt: RunRecord): Promise<RunRecord> {
  await expect.poll(() => ctx.appCards.readRun(receipt.id).state).not.toMatch(/^(queued|running)$/u)
  return ctx.appCards.readRun(receipt.id)
}

describe('application cards through real Loader composition', () => {
  it('reads live mode for validation, proposals and past drafts, even when the existing grant can be reused', async () => {
    let mode: DesignMode = 'free'
    const { ctx, candidate, call, requests } = await boot({ get: () => mode })
    const propose = (doc: CardDeclaration) => call('app_cards_propose', {
      declaration_json: JSON.stringify(doc), expected_revision: doc.revision - 1, ask_ref: 'Update card layout',
    })
    const publish = (proposal: Record<string, unknown>) => call('app_cards_publish', { proposal_id: proposal.proposalId })
    const first = await propose(candidate)
    mode = 'auto'
    expect((await call('app_cards_describe', {})).mode).toBe('auto')
    await expect(publish(first)).rejects.toThrow(/自动设计/)
    expect(requests).toHaveLength(0)
    mode = 'free'
    await publish(first)
    const edited = {
      ...candidate, revision: 2,
      ui: { ...candidate.ui, surfaces: candidate.ui.surfaces.map(s => ({ ...s, order: 22 })) },
    }
    const pending = await propose(edited)
    mode = 'auto'
    const invalid = await call('app_cards_describe', {declaration_json: JSON.stringify(edited)})
    expect(invalid).toMatchObject({valid:false, error:expect.stringMatching(/自动设计/)})
    await expect(propose(edited)).rejects.toThrow(/自动设计/)
    await expect(publish(pending)).rejects.toThrow(/自动设计/)
    expect((await ctx.appCards.read(candidate.machineId)).revision).toBe(1)
    await publish(await propose({ ...candidate, revision: 2, apps: {example: {name: 'Updated app'}} }))
    expect((await ctx.appCards.read(candidate.machineId)).revision).toBe(2)
    expect(requests).toHaveLength(1)
  }, 30000)

  it('makes the packaged skill discoverable and unloads only its own contribution', async () => {
    const { ctx, handle } = await boot()
    expect(AppCards.inject).toContain('skills')
    const skills = handle.agent.ctx.get('skills')
    if (skills === undefined) throw new Error('Session has no skill registry')
    const summaries = await skills.list()
    expect(summaries).toContainEqual(expect.objectContaining({
      name: 'app-cards-authoring', source: 'bundled', provider: 'app-cards',
      invocation: { modelInvocable: true, userInvocable: true },
    }))
    const skill = await skills.get('app-cards-authoring')
    expect(skill).toBeDefined()
    if (skill === undefined) throw new Error('Packaged app-card guidance was not registered')
    expect(skill.resourceBase).toEqual({
      kind: 'directory', path: fileURLToPath(new URL('../skills/app-cards-authoring/', import.meta.url)),
    })
    expect(renderSkillContent(skill)).toContain('<skill_content name="app-cards-authoring">')
    expect(renderSkillContent(skill)).toContain('references/service-card.md')
    expect(skill.content).not.toContain('name: app-cards-authoring')
    const entry = [...ctx.loader.entries()].find(item => item.options.name === '@deepseek-ai/dsh-app-cards')
    if (entry?.fiber === undefined) throw new Error('Expected app-cards Loader fiber')
    await entry.fiber.dispose()
    expect(await ctx.skills.get('app-cards-authoring')).toBeUndefined()
    expect(ctx.tools.schemas().some(tool => tool.name.startsWith('app_cards_'))).toBe(false)
  }, 30000)

  it('exposes Panel recipes and reports the same non-authorizing hints at validation and proposal', async () => {
    const { ctx, candidate, call, requests } = await boot()
    const overview = await call('app_cards_describe', {})
    expect(overview.topics).toContain('design')
    expect(overview.components).not.toContain('Panel')
    const guide = await call('app_cards_describe', { topic: 'design' })
    expect(guide.panelFields).toEqual(expect.arrayContaining(['title', 'metrics', 'controls', 'actions', 'receipt']))
    expect(guide.examples).toEqual(expect.arrayContaining([
      expect.objectContaining({ components: expect.arrayContaining([
        expect.objectContaining({ id: 'root', component: 'Panel', metrics: expect.any(Array) }),
        expect.objectContaining({ component: 'Metric' }),
      ]) }),
      expect.objectContaining({ formInitial: expect.any(Object), components: expect.arrayContaining([
        expect.objectContaining({ id: 'root', component: 'Panel', controls: expect.any(Array), actions: expect.any(Array) }),
        expect.objectContaining({ component: 'Button' }),
      ]) }),
    ]))

    const original = JSON.stringify(candidate)
    expect(await call('app_cards_describe', { declaration_json: original })).toMatchObject({ valid: true })
    const first = await call('app_cards_propose', {
      declaration_json: original, expected_revision: 0, ask_ref: 'Publish the original v1 example',
    })
    expect(requests).toHaveLength(0)
    await call('app_cards_publish', { proposal_id: first.proposalId })
    expect(requests).toHaveLength(1)

    const surface = candidate.ui.surfaces[0]!
    const declaration_json = JSON.stringify({ ...candidate, revision: 2, ui: { ...candidate.ui, surfaces: [{
      ...surface, components: [
        { id: 'root', component: 'Panel', title: '服务状态', checkId: 'available', metrics: ['latency'], actions: ['action'] },
        { id: 'latency', component: 'Metric', label: '延迟 (ms)', value: 8, unit: 'ms' },
        ...surface.components.filter(c => c.id === 'action' || c.id === 'action-label'),
      ],
    }] } })
    const checked = await call('app_cards_describe', { declaration_json })
    expect(checked.valid).toBe(true)
    expect(checked.designHints).toContainEqual(expect.objectContaining({
      code: 'duplicate-unit', surface: surface.id, component: 'latency', tip: expect.any(String),
    }))
    const next = await call('app_cards_propose', { declaration_json, expected_revision: 1, ask_ref: 'Rearrange UI only' })
    expect(next.designHints).toEqual(checked.designHints)
    expect(first.executionDigest).toMatch(/^sha256:[a-f0-9]{64}$/u)
    expect(next.executionDigest).toBe(first.executionDigest)
    expect((await ctx.appCards.read(candidate.machineId)).revision).toBe(1)
    await call('app_cards_publish', { proposal_id: next.proposalId })
    expect(requests).toHaveLength(1)
    const snapshot = await ctx.appCards.read(candidate.machineId)
    expect(snapshot).toMatchObject({ revision: 2, runs: [], checks: {} })
    expect(snapshot.declaration).not.toHaveProperty('designHints')
    expect(snapshot.declaration?.ui.surfaces[0]?.components[0]).toMatchObject({ id: 'root', component: 'Column' })
  }, 30000)

  it('rejects card history before saving a draft but permits ordinary copy with a warning', async () => {
    const { ctx, candidate, call, requests } = await boot()
    const surface = candidate.ui.surfaces[0]!
    const withExtra = (...extra: CardComponent[]) => JSON.stringify({
      ...candidate, ui: { ...candidate.ui, surfaces: [{
        ...surface, components: [
          ...surface.components.map(c => c.id === 'root' ? { ...c, children: [...(c.children as string[]), 'extra'] } : c),
          ...extra,
        ],
      }] },
    })
    const describe = (declaration_json: string) => call('app_cards_describe', { declaration_json })
    const propose = (declaration_json: string) => call('app_cards_propose', {
      declaration_json, expected_revision: 0, ask_ref: 'Add an explanation to the card',
    })
    const initial = await ctx.appCards.read(candidate.machineId)
    const machine = await ctx.machineMgmt.inspect({ machine_id: candidate.machineId })
    const blocked = withExtra(
      { id: 'extra', component: 'Disclosure', title: '卡片变更记录', child: 'details' },
      { id: 'details', component: 'Text', text: '说明' },
    )
    const rejected = await describe(blocked)
    expect(rejected.valid).toBe(false)
    expect(rejected.designHints).toContainEqual(expect.objectContaining({ severity: 'reject', code: 'card-history' }))
    await expect(propose(blocked)).rejects.toThrow('card-history')
    expect(await ctx.appCards.read(candidate.machineId)).toEqual(initial)
    expect(requests).toHaveLength(0)

    const ordinary = withExtra({ id: 'extra', component: 'Text', text: '设备空闲时会自动降低运行频率以减少整机的待机耗电量' })
    const checked = await describe(ordinary)
    expect(checked.valid).toBe(true)
    expect(checked.designHints).toContainEqual(expect.objectContaining({ severity: 'warning' }))
    const draft = await propose(ordinary)
    expect(draft.proposalId).toEqual(expect.any(String))
    expect(await ctx.appCards.read(candidate.machineId)).toMatchObject({
      revision: 0, declaration: null, runs: [], checks: {}, drafts: [{ id: draft.proposalId, revision: 1 }],
    })
    expect(requests).toHaveLength(0)
    expect((await ctx.machineMgmt.inspect({ machine_id: candidate.machineId })).revision).toBe(machine.revision)
  }, 30000)

  it('reuses unchanged execution approval but rejects stale requests and conflicting retry identities', async () => {
    const { ctx, candidate, call, requests } = await boot()
    const machineId = candidate.machineId
    const propose = (value: CardDeclaration, expectedRevision: number) => call('app_cards_propose', {
      declaration_json: JSON.stringify(value), expected_revision: expectedRevision, ask_ref: 'Update application view',
    })
    const first = await propose(candidate, 0)
    await call('app_cards_publish', { proposal_id: first['proposalId'] })
    const second = await propose({ ...candidate, revision: 2, apps: { example: { name: 'Updated view' } } }, 1)
    await call('app_cards_publish', { proposal_id: second['proposalId'] })
    expect(requests).toHaveLength(1)
    await expect(ctx.appCards.invoke(machineId, 1, 'say', {}, randomUUID())).rejects.toMatchObject({
      code: 'app-cards/rejected', details: { code: 'REVISION_CONFLICT' },
    })
    await expect(ctx.appCards.invoke(machineId, 2, 'missing', {}, randomUUID())).rejects.toMatchObject({
      code: 'app-cards/rejected', details: { code: 'ACTION_MISSING' },
    })
    const id = randomUUID()
    const receipt = await ctx.appCards.invoke(machineId, 2, 'say', {}, id)
    await settled(ctx, receipt)
    await expect(ctx.appCards.invoke(machineId, 2, 'say', { extra: true }, id)).rejects.toMatchObject({
      code: 'app-cards/rejected', details: { code: 'REQUEST_CONFLICT' },
    })
    await expect(call('app_cards_invoke', {
      machine_id: machineId, revision: 1, action_id: 'say', input_json: '{}', request_id: randomUUID(),
    })).rejects.toThrow('stale')
  }, 30000)

  it('asks for one changed write, publishes without running it, and leaves observations out of the question', async () => {
    const { ctx, candidate, call, directory, requests } = await boot()
    const marker = join(directory, 'not-run-on-publication')
    const write: ExecOperation = { ...candidate.operations.say as ExecOperation, effect: 'change', program: {
      kind: 'argv', executable: 'node',
      args: [{ literal: '-e' }, { literal: 'require("node:fs").writeFileSync(process.argv[1], "ran")' }, { literal: marker }],
    } }
    const declaration: CardDeclaration = { ...candidate, operations: { ...candidate.operations, write }, actions: {
      ...candidate.actions, write: { ...candidate.actions.say!, label: '写入测试文件', operation: 'write' },
    } }
    const proposal = await call('app_cards_propose', { declaration_json: JSON.stringify(declaration), expected_revision: 0, ask_ref: 'Add write control' })
    expect(requests).toHaveLength(0)
    await call('app_cards_publish', { proposal_id: proposal['proposalId'] })
    expect(requests).toHaveLength(1)
    expect(requests[0]?.questions[0]?.detail).toMatch(/写入测试文件[\s\S]*writeFileSync/)
    expect(requests[0]?.questions[0]?.detail).not.toMatch(/process\.stdout|additionalProperties|执行摘要/)
    await expect(readFile(marker, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    const result = await ctx.appCards.invoke(candidate.machineId, 1, 'write', {}, randomUUID())
    expect((await settled(ctx, result)).state).toBe('succeeded')
    expect(await readFile(marker, 'utf8')).toBe('ran')
    expect(requests).toHaveLength(1)
  }, 30000)

  it('refuses a second reviewed proposal after a competing publication commits', async () => {
    const { ctx, candidate, call } = await boot()
    const proposals = await Promise.all([1, 2].map(() => call('app_cards_propose', {
      declaration_json: JSON.stringify(candidate), expected_revision: 0, ask_ref: 'Concurrent review',
    })))
    const entered = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    let reviews = 0
    const off = ctx.on('user-questions/request', async (_request, next) => {
      if (++reviews === 1) { entered.resolve(undefined); await release.promise }
      return next()
    }, { prepend: true })
    const first = call('app_cards_publish', { proposal_id: proposals[0]!['proposalId'] })
    const refused = expect(first).rejects.toThrow('changed during review')
    try {
      await entered.promise
      await call('app_cards_publish', { proposal_id: proposals[1]!['proposalId'] })
      release.resolve(undefined)
      await refused
      expect((await ctx.appCards.read(candidate.machineId)).revision).toBe(1)
    } finally {
      release.resolve(undefined)
      await refused
      off()
    }
  }, 30000)

  it('hands a reviewed prompt to a scoped agent once and accepts only its explicit result', async () => {
    const { ctx, candidate, call } = await boot()
    const report = {
      ...candidate,
      operations: {
        ...candidate.operations,
        report: {
          kind: 'agent', inputSchema: { type: 'object', properties: {}, additionalProperties: false },
          timeoutMs: 5000, prompt: 'Summarize the supplied evidence.', input: { literal: {} },
          completion: 'result', allowedOperations: [],
          outputSchema: { type: 'object', properties: { summary: { type: 'string' } }, required: ['summary'], additionalProperties: false },
        },
      },
      actions: {
        ...candidate.actions,
        report: {
          appId: 'example', label: '综合报告', operation: 'report', input: { literal: {} },
          availability: { kind: 'always' }, invalidates: [],
        },
      },
    }
    ctx.llm.registerAdapter(['fixture'], new ScriptedAdapter([
      (options) => {
        const toolNames = options.tools?.map(tool => tool.name) ?? []
        expect(toolNames).toContain('app_result')
        expect(toolNames).not.toContain('app_cards_publish')
        return toolResponse('report-result', 'app_result', { result_json: '{"summary":"No remote health claims were made."}' })
      },
    ]))
    const pending = await call('app_cards_propose', {
      declaration_json: JSON.stringify(report), expected_revision: 0, ask_ref: 'Add a report task',
    })
    await call('app_cards_publish', { proposal_id: pending['proposalId'] })
    const receipt = await ctx.appCards.invoke('example-host' as MachineId, 1, 'report', {}, randomUUID())
    await expect.poll(() => ctx.appCards.readRun(receipt.id).submission).toBeDefined()
    const submission = ctx.appCards.readRun(receipt.id).submission
    if (submission === undefined) throw new Error('Missing prepared prompt')
    const agent = ctx.agents.get(SessionId(submission.sessionId))
    if (agent === undefined) throw new Error('Prepared agent is not live')
    for (let duplicate = 0; duplicate < 2; duplicate++) {
      agent.followup(createUserMessage({ content: [{ type: 'text', text: submission.text }], source: { kind: 'user' } }))
    }
    expect(await settled(ctx, receipt)).toMatchObject({
      state: 'succeeded', result: { value: { summary: 'No remote health claims were made.' } },
    })
    expect(ctx.appCards.readRun(receipt.id).submission).toBeUndefined()
    expect((await ctx.appCards.read('example-host' as MachineId)).checks).toEqual({})
  }, 30000)

  it('runs declaration and publication tools through the assembled agent', async () => {
    const { ctx, candidate, handle, requests } = await boot()
    ctx.llm.registerAdapter(['fixture'], new ScriptedAdapter([
      () => toolResponse('propose', 'app_cards_propose', {
        declaration_json: JSON.stringify(candidate), expected_revision: 0, ask_ref: 'Show application operations',
      }),
      (options) => {
        const result = options.messages.find(message => message.role === 'tool')
        if (!result) throw new Error('Missing proposal tool result')
        const text = result.content.find(block => block.type === 'text')
        if (text?.type !== 'text') throw new Error('Missing proposal result JSON')
        const proposal = JSON.parse(text.text) as { proposalId: string }
        return toolResponse('publish', 'app_cards_publish', { proposal_id: proposal.proposalId })
      },
      () => [
        { type: 'block-start', index: 0, blockType: 'text' },
        { type: 'text-delta', index: 0, text: '已发布应用卡片；尚未执行检查。' },
        { type: 'block-end', index: 0, block: { type: 'text', text: '已发布应用卡片；尚未执行检查。' } },
        { type: 'finish', reason: { kind: 'stop' } },
      ],
    ]))
    handle.agent.followup(createUserMessage({
      content: [{ type: 'text', text: 'Show application operations.' }], source: { kind: 'user' },
    }))
    await handle.agent.whenIdle()
    const calls = handle.agent.session.ownEvents().filter(event => event.type === 'tool/call')
      .map(event => event.data)
    expect(JSON.stringify(calls)).toContain('app_cards_propose')
    expect(JSON.stringify(calls)).toContain('app_cards_publish')
    expect(handle.agent.session.ownEvents().filter(event => event.type === 'tool/result')
      .every(event => event.data.message.isError === false)).toBe(true)
    expect(requests).toHaveLength(1)
    expect((await ctx.appCards.read('example-host' as MachineId)).checks).toEqual({})
    expect(handle.agent.session.ownEvents().flatMap(event => event.type === 'assistant/message'
      ? event.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : [])
      : [])).toMatchInlineSnapshot(`
        [
          "已发布应用卡片；尚未执行检查。",
        ]
      `)
  }, 30000)

  it('publishes one reviewed declaration, executes without reapproval, and refreshes evidence only on request', async () => {
    const { ctx, candidate, requests, call } = await boot()
    const machineId = 'example-host' as MachineId
    const events: string[] = []
    ctx.on('app-cards/changed', (event) => {
      events.push(event.kind)
    })
    const proposed = await call('app_cards_propose', {
      declaration_json: JSON.stringify(candidate), expected_revision: 0, ask_ref: 'Show application operations',
    })
    expect((await ctx.appCards.read(machineId)).declaration).toBeNull()
    await expect(ctx.appCards.invoke(machineId, 1, 'say', {}, randomUUID())).rejects.toMatchObject({
      code: 'app-cards/rejected', details: { code: 'DECLARATION_MISSING' },
    })
    expect(await call('app_cards_publish', { proposal_id: proposed['proposalId'] })).toEqual({ revision: 1 })
    expect(requests).toHaveLength(1)
    expect(requests[0]?.questions[0]?.intent).toMatchObject({ kind: 'approval', approve: '授权并发布', reject: '不发布' })
    expect(requests[0]?.questions[0]?.detail).toContain('没有新增或改动的变更命令')
    expect(requests[0]?.questions[0]?.detail).not.toContain('process.stdout.write')
    expect((await ctx.appCards.read(machineId)).checks).toEqual({})
    const requestId = randomUUID()
    const receipt = await ctx.appCards.invoke(machineId, 1, 'say', {}, requestId)
    const result = await settled(ctx, receipt)
    expect(result).toMatchObject({ state: 'succeeded', result: { value: 'Application operation completed.' } })
    expect((await ctx.appCards.invoke(machineId, 1, 'say', {}, requestId)).id).toBe(receipt.id)
    expect((await ctx.appCards.read(machineId)).checks).toEqual({})
    const checks = await ctx.appCards.refresh(machineId, 1, randomUUID())
    expect(checks).toHaveLength(1)
    await settled(ctx, checks[0]!)
    await expect.poll(async () => (await ctx.appCards.read(machineId)).checks.available?.health).toBe('healthy')
    expect(requests).toHaveLength(1)
    expect(events).toContain('declaration')
    expect(events).toContain('observation')
    expect({
      published: (await ctx.appCards.read(machineId)).revision,
      action: result.state,
      actionValue: result.result?.value,
      health: (await ctx.appCards.read(machineId)).checks.available?.health,
      reviews: requests.length,
    }).toMatchInlineSnapshot(`
      {
        "action": "succeeded",
        "actionValue": "Application operation completed.",
        "health": "healthy",
        "published": 1,
        "reviews": 1,
      }
    `)
  }, 30000)

  it('publishes an auto card in an isolated host, edits one intent and reads back the switched model', async () => {
    const { ctx, candidate, call, requests } = await boot('auto')
    const guide = await call('app_cards_describe',{topic:'design'})
    expect(guide.mode).toBe('auto')
    let active = 'model-A'
    const changes:string[] = []
    const server = createServer((req,res)=>{
      if (req.method==='POST') {
        const target = req.url?.slice(1)
        if (target!=='model-B') { res.writeHead(400).end();return }
        active=target
        changes.push(active)
      }
      res.end(active)
    })
    await new Promise<void>(done=>server.listen(0,'127.0.0.1',done))
    cleanups.push(()=>new Promise<void>(done=>server.close(()=>done())))
    const address=server.address()
    if (!address||typeof address==='string') throw Error('Expected loopback server')
    const base='http://127.0.0.1:'+address.port+'/'
    const op = candidate.operations.say as ExecOperation
    const script = 'fetch(process.argv[1]+(process.argv[2]||""),{method:process.argv[2]?"POST":"GET"}).then(async r=>{if(!r.ok)process.exit(1); process.stdout.write(await r.text())})'
    const args=[{literal:'-e'},{literal:script},{literal:base}]
    const intent={type:'service',title:'测试推理',checkId:'available',
      model:{current:'model',options:'models',action:'switchModel'}}
    const doc = {...candidate,
      operations:{
        say:{...op,program:{kind:'argv',executable:process.execPath,args}},
        switchOp:{...op,effect:'change',inputSchema:{type:'object',properties:{model:{type:'string',enum:['model-A','model-B']}},required:['model'],additionalProperties:false},
          program:{kind:'argv',executable:process.execPath,args:[...args,{ref:'/input/model'}]}},
      },
      checks:{available:{...candidate.checks.available,evaluate:{language:'jsonata',
        source:'{"health":"healthy","summary":"运行中","model":value,"models":["model-A","model-B"]}'}}},
      actions:{switchModel:{...candidate.actions.say,label:'切换模型',operation:'switchOp',input:{ref:'/input'},invalidates:['available']}},
      ui:{...candidate.ui,surfaces:[{id:'svc',appId:'example',order:0,intent}]},
    }
    const publish = async (value:unknown, rev:number)=>{
      const declaration_json=JSON.stringify(value)
      expect(await call('app_cards_describe',{declaration_json})).toMatchObject({valid:true})
      const draft=await call('app_cards_propose',{declaration_json,expected_revision:rev-1,ask_ref:'Switch test model'})
      expect(changes).toEqual([])
      await call('app_cards_publish',{proposal_id:draft.proposalId})
    }
    await publish(doc,1)
    await publish({kind:'EditSurface',machineId:candidate.machineId,revision:2,surfaceId:'svc',intent:{...intent,title:'服务'}},2)
    expect(requests).toHaveLength(1)
    const read=()=>ctx.appCards.read(candidate.machineId)
    expect((await read()).declaration?.ui.surfaces[0]?.intent?.title).toBe('服务')
    await ctx.appCards.refresh(candidate.machineId,2,randomUUID())
    const observed=async()=> (await read()).checks.available?.value
    await expect.poll(observed,{timeout:8000}).toMatchObject({model:'model-A'})
    expect(changes).toEqual([])
    const switched=await ctx.appCards.invoke(candidate.machineId,2,'switchModel',{model:'model-B'},randomUUID())
    expect(await settled(ctx,switched)).toMatchObject({state:'succeeded'})
    await expect.poll(observed,{timeout:8000}).toMatchObject({model:'model-B'})
    expect(changes).toEqual(['model-B'])
  },30000)

  it('never publishes a declined candidate and refuses unknown operations or stale versions', async () => {
    const { ctx, candidate, call, decline } = await boot()
    decline()
    const proposed = await call('app_cards_propose', {
      declaration_json: JSON.stringify(candidate), expected_revision: 0, ask_ref: 'Test declined publication',
    })
    await expect(call('app_cards_publish', { proposal_id: proposed['proposalId'] })).rejects.toThrow('not approved')
    expect((await ctx.appCards.read('example-host' as MachineId)).revision).toBe(0)
    await expect(call('app_cards_propose', {
      declaration_json: JSON.stringify({ ...candidate, operations: { unknown: { kind: 'arbitrary-code' } } }),
      expected_revision: 0, ask_ref: 'Invalid declaration',
    })).rejects.toThrow()
  }, 30000)
})
