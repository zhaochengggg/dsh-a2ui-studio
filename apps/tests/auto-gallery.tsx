/** In-memory browser adapter for the scenario suite. No DSH client or executor. */
import { createRoot } from 'react-dom/client'
import { mountStudioStyles } from '../../shared/styles.ts'
import { compileIntent } from '../src/auto-design.ts'
import { AppCards, type AppCardsProps } from '../src/client/AppCards.tsx'
import { previewSnapshot } from '../src/preview.ts'
import type { CardAction, CardDeclaration, JsonValue } from '../src/types.ts'
import { examples } from './auto-cases.ts'

mountStudioStyles()
const root = createRoot(document.querySelector('.mm-panel')!)
const calls: Array<{ actionId: string; input: JsonValue }> = []
const actions: Record<string, CardAction> = {}
for (const [id, label] of Object.entries({
  start: '启动', stop: '停止', switch: '切换模型', apply: '应用', reset: '恢复默认',
  restartOne: '重启容器', run: '运行', cancel: '取消任务', retry: '重试',
})) {
  actions[id] = {
    appId: 'demo', label, operation: 'mock', availability: { kind: 'always' },
    input: ['switch','restartOne','run','apply'].includes(id) ? { ref: '/input' } : { literal: {} },
    invalidates: id==='switch' ? ['runtime','catalogue'] : ['runtime'],
  }
}
const base: CardDeclaration = {
  apiVersion: 'dsh.app-cards/v1', kind: 'MachineAppCards', revision: 1,
  machineId: 'offline' as CardDeclaration['machineId'], apps: { demo: { name: 'Demo' } },
  data: {}, contexts: {}, operations: {}, actions,
  checks: { runtime: {
    appId: 'demo', label: '状态', operation: 'mock', input: { literal: {} },
    evaluate: { language: 'jsonata', source: '{}' }, freshForMs: 30000,
  }, catalogue: {
    appId:'demo', label:'模型目录', operation:'mock', input:{literal:{}},
    evaluate:{language:'jsonata', source:'{}'}, freshForMs:300000,
  } },
  ui: { a2uiVersion: '0.9.1', catalogId: 'urn:dsh:app-cards:catalog:1', surfaces: [] },
}

// Keep the declaration reference stable on data refresh so an edited form
// follows the same path as AppCardsController's polling update.
const documents = new Map<string, CardDeclaration>()
function render(name: string, observations?: Record<string,JsonValue>, status: {
  summary?: string; stale?: boolean; health?: 'healthy' | 'unhealthy' | 'unknown'
} = {}) {
  const example = examples[name]
  if (!example) throw new Error('Unknown gallery case: ' + name)
  const { intent, health = 'healthy', summary = '正常', value = {}, stale = false, missing } = example
  let declaration = documents.get(name)
  if (!declaration) {
    const surface = compileIntent({ id: 'example', appId: 'demo', order: 1, intent: { version: 2, ...intent } }, base)
    declaration = { ...base, ui: { ...base.ui, surfaces: [surface] } }
    documents.set(name, declaration)
  }
  const sample = previewSnapshot(declaration, {
    name, checks: missing ? {} : {
      runtime: { health, summary, stale, ...status, value: observations ?? value },
      ...(example.catalogue && { catalogue:{ health:'healthy' as const, summary:'运行中', value:example.catalogue } }),
    },
  })
  const state = {
    machineId: base.machineId, pending: false, error: null,
    data: { ...sample, actions: Object.fromEntries(Object.keys(actions).map(id => [id, { enabled: true }])) },
  }
  const props = {
    machineId: base.machineId, openKey: 1, refreshKey: 0, openCards: () => () => {},
    useAppCards: (select: (value: typeof state) => unknown) => select(state),
    invokeCard: (actionId: string, input: JsonValue) => {
      calls.push({ actionId, input })
      const receipt=document.querySelector('#simulation')
      if(receipt)receipt.textContent='模拟操作 · '+actions[actionId]!.label+'  '+(Object.keys(input as object).length?JSON.stringify(input):'')
    },
    rereadCards: () => {}, refreshCards: () => render(name),
    cancelRun: () => { throw new Error('No jobs exist in the mock host') },
    previewCard: async () => sample,
  } as AppCardsProps
  root.render(<AppCards key={name} {...props} />)
}

const cases = Object.entries(examples).map(([name, {intent}]) => ({name, title: intent.title, type: intent.type}))
Object.assign(window, { gallery: { cases, render, calls } })
