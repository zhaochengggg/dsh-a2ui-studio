/** Dynamic rows are observations, never declarations or executable UI. */
import { z } from 'zod/v3'
import type { Binding, CardDeclaration } from './types.ts'
import { safePath, uiPath } from './ui-functions.ts'

const field = z.string().max(128).regex(/^[\w-]+$/).refine(safePath)
const relative = z.string().max(180).regex(/^[\w-]+(?:\/[\w-]+)*$/).refine(safePath)
const text = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}\p{Bidi_Control}\u2028\u2029]+$/u)

export const collectionIntent = z.object({
  rows: relative,
  key: field,
  title: field,
  subtitle: field.optional(),
  status: field.optional(),
  warning: field.optional(),
  limit: z.number().int().min(1).max(8).optional(),
  action: z.object({
    id: field, inputKey: field, label: text(24), confirm: text(96).optional(),
  }).strict().optional(),
}).strict()

export const collectionSchema = collectionIntent.extend({checkId: field, rows: uiPath}).strict()

export function validateCollection(doc: CardDeclaration, appId: string, props: unknown) {
  const { checkId, rows, action } = collectionSchema.parse(props)
  const prefix = '/checks/' + checkId + '/value/'
  if (doc.checks[checkId]?.appId !== appId || !rows.path.startsWith(prefix) ||
      !relative.safeParse(rows.path.slice(prefix.length)).success) {
    throw Error('Collection rows must come from the indicated application check')
  }
  if (!action) return
  const entry = doc.actions[action.id]
  if (entry?.appId !== appId || !entry.invalidates.includes(checkId)) {
    throw Error('Collection action must belong to the application and invalidate ' + checkId)
  }
  validateSingleInput(entry.input, action.inputKey, 'Collection')
}

/** Both model pickers and row commands supply exactly one runtime field. */
export function validateSingleInput(input: Binding, key: string, control = 'ModelSwitch') {
  // Visit all references: even if one is valid, another may require an input the row cannot supply.
  let found = false
  function visit(binding: Binding): void {
    if ('literal' in binding) return
    if ('ref' in binding) {
      if (binding.ref === '/data' || binding.ref.startsWith('/data/')) return
      if (binding.ref !== '/input' && binding.ref !== '/input/' + key) {
        throw Error(control + ' supplies only /input/' + key)
      }
      found = true
    } else if ('array' in binding) binding.array.forEach(visit)
    else Object.values(binding.object).forEach(visit)
  }
  visit(input)
  if (!found) throw Error(control + ' requires an action consuming /input/' + key)
}
