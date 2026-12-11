/** A concise, server-generated view of the exact proposal already being authorized. */
import { resolveBinding } from './declaration.ts'
import { canonicalJson } from './digest.ts'
import type { Binding, CardDeclaration, CardProposal, ExecOperation, JsonValue, Operation, ResolvedContext } from './types.ts'

type Revision = Pick<CardProposal, 'declaration' | 'contexts'>

const same = (a: unknown, b: unknown): boolean => a === b ||
  (a !== undefined && b !== undefined && canonicalJson(a) === canonicalJson(b))

function dataValue(ref: string, declaration: CardDeclaration): JsonValue | undefined {
  try { return resolveBinding({ ref }, { input: null, data: declaration.data }) }
  catch { return undefined }
}

function dataBindingsChanged(value: unknown, previous: CardDeclaration, next: CardDeclaration): boolean {
  if (value === null || typeof value !== 'object') return false
  if (Object.hasOwn(value, 'literal') && Object.keys(value).length === 1) return false
  if ('ref' in value && typeof value.ref === 'string' && Object.keys(value).length === 1 &&
      (value.ref === '/data' || value.ref.startsWith('/data/'))) {
    return !same(dataValue(value.ref, previous), dataValue(value.ref, next))
  }
  return Object.values(value).some(item => dataBindingsChanged(item, previous, next))
}

function dependencies(operation: Operation): readonly string[] {
  if (operation.kind === 'flow') return operation.steps.map(step => step.operation)
  return operation.kind === 'agent' ? operation.allowedOperations : []
}

function reachable(start: Iterable<string>, edges: (id: string) => Iterable<string>): Set<string> {
  const seen = new Set<string>()
  const queue = [...start]
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]!
    if (seen.has(id)) continue
    seen.add(id)
    for (const child of edges(id)) if (!seen.has(child)) queue.push(child)
  }
  return seen
}

function sketch(revision: Revision, prior: Revision | null) {
  const d = revision.declaration
  const old = prior?.declaration
  const operationIds = new Set([...Object.keys(old?.operations ?? {}), ...Object.keys(d.operations)])
  const parents = new Map<string, Set<string>>()
  const currentParents = new Map<string, Set<string>>()
  const children = new Map<string, Set<string>>()
  for (const id of operationIds) {
    for (const op of [d.operations[id], old?.operations[id]]) {
      if (op === undefined) continue
      for (const child of dependencies(op)) {
        if (!children.has(id)) children.set(id, new Set())
        if (!parents.has(child)) parents.set(child, new Set())
        children.get(id)!.add(child)
        parents.get(child)!.add(id)
        if (op === d.operations[id]) {
          if (!currentParents.has(child)) currentParents.set(child, new Set())
          currentParents.get(child)!.add(id)
        }
      }
    }
  }
  const changed = (before: unknown, after: unknown) => !same(before, after) ||
    (old !== undefined && dataBindingsChanged(after, old, d))
  const changedEntries = new Set<string>()
  function collect(current: CardDeclaration['actions'] | CardDeclaration['checks'],
    previous: CardDeclaration['actions'] | CardDeclaration['checks'],) {
    for (const id of new Set([...Object.keys(previous), ...Object.keys(current)])) {
      const after = current[id], before = previous[id]
      const { label: _old, ...oldExecution } = before ?? {}
      const { label: _new, ...newExecution } = after ?? {}
      if (!changed(oldExecution, newExecution)) continue
      if (before !== undefined) changedEntries.add(before.operation)
      if (after !== undefined) changedEntries.add(after.operation)
    }
  }
  collect(d.actions, old?.actions ?? {})
  collect(d.checks, old?.checks ?? {})
  const changedOperations = new Set([...operationIds].filter(id => {
    const after = d.operations[id], before = old?.operations[id]
    return changed(before, after) || (after?.kind === 'exec' && before?.kind === 'exec' &&
      !same(prior?.contexts[before.context], revision.contexts[after.context]))
  }))
  // A change upstream can alter a write's arguments or conditions even when the write itself is byte-identical.
  const composites = reachable(changedOperations, id => parents.get(id) ?? [])
  const affected = reachable([...composites, ...changedEntries], id => children.get(id) ?? [])
  const entryAffected = reachable(changedEntries, id => children.get(id) ?? [])
  const actions = Object.entries(d.actions)
  const routesFor = (id: string) => {
    const ancestors = reachable([id], name => currentParents.get(name) ?? [])
    return actions.filter(([, action]) => ancestors.has(action.operation))
  }
  return { operationIds, changedOperations, affected, routesFor, entryAffected, changed }
}

const visible = (value: string): string => value.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/gu,
  c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
const line = (value: string): string => visible(value.replace(/[\r\n\t]+/gu, ' '))
const markdown = (value: string): string => value.replace(/[\\`*_{}\[\]()<>#~|!&]/gu, '\\$&')
const quote = (value: string): string => /^[a-zA-Z0-9_/.:+,%=@-]+$/u.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`

function shortBinding(binding: Binding, d: CardDeclaration, shell = false): string {
  const display = (value: JsonValue): string => typeof value === 'string' && shell ? quote(value) : canonicalJson(value)
  if ('literal' in binding) return display(binding.literal)
  if ('ref' in binding) {
    const value = binding.ref.startsWith('/data/') ? dataValue(binding.ref, d) : undefined
    return value === undefined ? `<${binding.ref}>` : display(value)
  }
  if ('array' in binding) return `[${binding.array.map(item => shortBinding(item, d)).join(', ')}]`
  return `{${Object.entries(binding.object).map(([key, item]) => `${JSON.stringify(key)}: ${shortBinding(item, d)}`).join(', ')}}`
}

function command(operation: ExecOperation, d: CardDeclaration): string {
  const program = operation.program
  const args = program.args.map(binding => shortBinding(binding, d, true))
  return visible(program.kind === 'argv' ? [quote(program.executable), ...args].join(' ')
    : `${[quote(program.interpreter), '(脚本)', ...args].join(' ')}\n${program.source.replaceAll('\r\n', '\n')}`)
}

function parameters(operation: ExecOperation): string[] {
  return Object.entries(operation.inputSchema.properties ?? {}).map(([name, schema]) => {
    const choices = schema.enum ?? (schema.const === undefined ? undefined : [schema.const])
    const type = schema.type ?? (schema.oneOf ? '多种类型' : 'JSON')
    const shape = choices === undefined ? type : choices.length <= 8 ? choices.map(v => JSON.stringify(v)).join(' / ') : `${choices.length} 个允许值`
    return `${line(name)}：${line(shape)}`
  })
}

function fence(value: string): string {
  let length = 3
  for (const match of value.matchAll(/`+/gu)) length = Math.max(length, match[0].length + 1)
  const ticks = '`'.repeat(length)
  return `${ticks}\n${value}\n${ticks}`
}

/** Describes deltas without changing the digest, the answer channel or the grant itself. */
export function buildReview(proposal: CardProposal, prior: Revision | null) {
  const d = proposal.declaration
  const old = prior?.declaration
  const { operationIds, changedOperations, affected, routesFor, entryAffected, changed } = sketch(proposal, prior)
  const items: { label: string; context: string; command: string; notes: string[] }[] = []
  const removed: string[] = []
  let observations = 0
  for (const id of operationIds) {
    const after = d.operations[id], before = old?.operations[id]
    const wasWrite = before?.kind === 'exec' && before.effect === 'change'
    if (after?.kind !== 'exec') {
      if (wasWrite) removed.push(id)
      continue
    }
    if (!affected.has(id)) continue
    if (after.effect !== 'change' && !wasWrite) {
      if (changedOperations.has(id) || entryAffected.has(id)) observations++
      continue
    }
    const routes = routesFor(id)
    const context = proposal.contexts[after.context]
    const previousContext = before?.kind === 'exec' ? prior?.contexts[before.context] : undefined
    const location = (target: ResolvedContext | undefined) => target === undefined ? '执行目标未知' :
      line(target.display === target.cwd || target.display.endsWith(` ${target.cwd}`) ? target.display : `${target.display}（${target.cwd}）`)
    const notes: string[] = []
    if (previousContext && !same(previousContext, context)) {
      notes.push(location(previousContext) === location(context) ? '连接身份已变更' : `原执行目标：${location(previousContext)}`)
    }
    if (wasWrite && after.effect !== 'change') notes.push('这条命令被重新标记为观察，仍可执行')
    if (after.env && Object.keys(after.env).length) {
      notes.push(`环境：${Object.entries(after.env).map(([key, binding]) => line(`${key}=${shortBinding(binding, d, true)}`)).join(' ')}`)
    } else if (before?.kind === 'exec' && before.env && Object.keys(before.env).length) notes.push('移除显式环境变量')
    if (after.stdin) notes.push(`标准输入（${after.stdin.encoding}）：${line(shortBinding(after.stdin.value, d))}`)
    else if (before?.kind === 'exec' && before.stdin) notes.push('移除标准输入')
    if (!changedOperations.has(id) || (before !== undefined && entryAffected.has(id))) notes.push('触发条件、调用路径或输入绑定已变更')
    for (const [key, entry] of routes) {
      const priorAction = old?.actions[key]
      if (priorAction !== undefined && changed(priorAction.input, entry.input)) {
        notes.push(`${line(entry.label)}的输入 → ${line(shortBinding(entry.input, d))}`)
      }
      if (entry.availability.kind === 'check' && !same(priorAction?.availability, entry.availability)) {
        notes.push(`${line(entry.label)}取决于检查 ${line(entry.availability.checkId)}`)
      }
    }
    const params = parameters(after)
    const schemaChanged = before?.kind === 'exec' && !same(before.inputSchema, after.inputSchema)
    if (params.length) notes.push(`${schemaChanged ? '新参数范围' : '参数'}：${params.join('；')}`)
    else if (schemaChanged) notes.push(`参数约束已变更：${after.inputSchema.additionalProperties === false ? '不接收额外字段' : '允许额外字段'}`)
    const action = routes.length ? line([...new Set(routes.map(([, route]) => route.label))].join('、')) : id
    items.push({ label: `${before === undefined ? '新增' : '改动'}：${action}`, context: location(context), command: command(after, d), notes })
  }
  const tail = [
    ...(items.length === 0 ? ['没有新增或改动的变更命令。'] : []),
    ...(removed.length ? [`移除 ${removed.length} 条变更命令：${removed.join('、')}。`] : []),
    ...(observations ? [`另有 ${observations} 条声明为观察的命令新增或改动。`] : []),
    '发布不会执行命令；批准后，仅在卡片声明的触发条件下运行。',
  ]
  return {
    title: `发布应用卡片：${line(d.machineId)}`,
    detail: [...items.map(item => [`**${markdown(item.label)}** · ${markdown(item.context)}`, fence(item.command),
      ...(item.notes.length ? [markdown(item.notes.join('；'))] : [])].join('\n\n')), ...tail.map(markdown)].join('\n\n'),
    plain: [...items.map(item => [`${item.label} · ${item.context}`, item.command, ...item.notes].join('\n')), tail.join('\n')].join('\n\n'),
  }
}
