/** React-free A2UI catalog and declaration validation shared by Host and Client. @module */

import {
  ActionSchema,
  CardApi,
  Catalog,
  CheckBoxApi,
  ChoicePickerApi,
  ColumnApi,
  DataBindingSchema,
  DividerApi,
  DynamicBooleanSchema,
  DynamicStringListSchema,
  DynamicStringSchema,
  DynamicValueSchema,
  ListApi,
  RowApi,
  TabsApi,
  TextApi,
  TextFieldApi,
  componentId,
  extractRefFields,
  type ComponentApi,
} from '@a2ui/web_core/v0_9'
import { z } from 'zod/v3'
import {previewScenariosSchema,previewSnapshot} from './preview.ts'
import {collectionSchema,validateCollection,validateSingleInput as validateModelInput} from './collection.ts'
import type { CardDeclaration, JsonValue } from './types.ts'
import {visualFields,visualNumber,visualBoolean,visualText} from './visual-schema.ts'
import {installedExtensions} from './extensions/installed.ts'
import {extensionApis} from './extensions/registry.ts'
import {dynamicPackages} from './extensions/dynamic-schema.ts'
import {uiPath,uiCall,uiBoolean,uiNumber,uiText,uiValue,uiCommon,uiFunctions,validateUiExpressions} from './ui-functions.ts'

/** Catalog identity accepted by application declarations. */
export const APP_CATALOG_ID = 'urn:dsh:app-cards:catalog:1'

const path = DataBindingSchema.strict().extend({
  path: z.string().refine(validPath, 'Invalid or unsafe data path'),
})
const text = uiText
const boolean = uiBoolean
const strings = z.union([z.array(z.string()), path,uiCall]).describe(DynamicStringListSchema.description ?? '')
const dynamic = uiValue
const action = z.union([
  z.object({
    event: z.object({
      name: z.literal('app.invoke'),
      context: z.object({ actionId: z.string().min(1), input: dynamic }).strict(),
    }).strict(),
  }).strict(),
  z.never(),
]).describe(ActionSchema.description ?? '')
const accessibility = z.object({ label: text.optional(), description: text.optional() }).strict()
const common = { accessibility: accessibility.optional(), ...uiCommon }
const modelField = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]*$/u).refine(validPath)
// Keep the exact model ID used for confirmation and invocation. Never silently
// trim or normalize IDs coming from an application.
export const modelIdSchema = z.string().min(1).max(512).refine(id =>
  id === id.trim() && !/[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u.test(id), 'Invalid model ID')
export const modelOptionsSchema = z.array(modelIdSchema).max(1024)
const modelOptions = z.union([modelOptionsSchema.min(1), path])
// A2UI's GenericBinder recognizes path-bearing unions as dynamic bindings.
// A bare object schema would resolve to the path object itself, not its value.
const observedModel = z.union([path, z.never()])
const modelSwitch = z.object({
  ...common, label: z.string().min(1).max(40).optional(),
  checkId: z.string().min(1), current: observedModel, options: modelOptions,
  serviceCheckId:z.string().min(1).optional(),
  actionId: z.string().min(1), inputKey: modelField, confirm: z.string().min(1).max(240).optional(),
}).strict()

function validateModelSwitch(doc: CardDeclaration, appId: string, control: z.infer<typeof modelSwitch>) {
  if(control.serviceCheckId&&doc.checks[control.serviceCheckId]?.appId!==appId)throw Error('Unrelated service check')
  const {checkId, actionId, inputKey, current, options} = control
  if (doc.checks[checkId]?.appId !== appId) throw Error('ModelSwitch requires a check owned by this application')
  const prefix = '/checks/' + checkId + '/value/'
  for (const binding of Array.isArray(options) ? [current] : [current, options]) {
    if (!binding.path.startsWith(prefix) || binding.path.slice(prefix.length).split('/').some(key => !key)) {
      throw Error('ModelSwitch requires fields of ' + prefix)
    }
  }
  const action = doc.actions[actionId]
  if (!action || action.appId !== appId || !action.invalidates.includes(checkId)) {
    throw Error('ModelSwitch requires a local action invalidating ' + checkId)
  }
  validateModelInput(action.input, inputKey)
}
const number = uiNumber
const base = <T extends z.ZodRawShape>(schema: z.ZodObject<T>) => {
  const { weight: _weight, accessibility: _accessibility, ...shape } = schema.shape
  return z.object(shape).extend(common).strict()
}

const apis: ComponentApi[] = [
  { name: 'Row', schema: base(RowApi.schema) },
  { name: 'Grid', schema: base(RowApi.schema).extend({columns:z.number().int().min(1).max(6).optional(),previewCount:z.number().int().min(1).max(8).optional()}) },
  { name: 'Column', schema: base(ColumnApi.schema) },
  { name: 'Card', schema: base(CardApi.schema).extend({...visualFields,warning:visualBoolean.optional(),warningText:visualText.optional()}) },
  { name: 'List', schema: base(ListApi.schema) },
  { name: 'Tabs', schema: base(TabsApi.schema).extend({
    tabs: z.array(z.object({ title: text, child: componentId() }).strict()).min(1),
  }) },
  { name: 'Disclosure', schema: z.object({ ...common, title: text, child: componentId() }).strict() },
  { name: 'Text', schema: base(TextApi.schema).extend({ text }) },
  { name: 'Icon', schema: z.object({
    ...common, name: z.enum(['info', 'check', 'warning', 'error', 'play', 'stop', 'refresh']),
  }).strict() },
  { name: 'Divider', schema: base(DividerApi.schema) },
  { name: 'Table', schema: z.object({
    ...common,
    previewCount:z.number().int().min(1).max(12).optional(),
    columns: z.array(z.object({ title: text, key: z.string().min(1) }).strict()).min(1),
    rows: z.union([z.array(z.record(z.unknown())), path]).describe(DynamicValueSchema.description ?? ''),
  }).strict() },
  { name: 'CodeBlock', schema: z.object({ ...common, text, language: z.string().optional() }).strict() },
  { name: 'Metric', schema: z.object({...common,...visualFields,label:text,value:dynamic,unit:text.optional(),hint:text.optional()}).strict() },
  { name: 'Progress', schema: z.object({...common,...visualFields,variant:z.enum(['compact','detailed']).optional(),label:text,value:number,min:visualNumber.optional(),max:visualNumber.optional(),marker:visualNumber.optional(),unit:text.optional()}).strict() },
  { name: 'Sparkline', schema: z.object({...common,label:text,values:z.union([z.array(z.number().finite()).max(512),path]),unit:text.optional()}).strict() },
  { name: 'NumberField', schema: z.object({...common,label:text,value:number,min:number.optional(),max:number.optional(),step:number.optional(),unit:text.optional()}).strict() },
  { name: 'Slider', schema: z.object({...common,label:text,value:number,min:number,max:number,step:number.optional(),unit:text.optional()}).strict() },
  { name: 'Link', schema: z.object({...common,label:text,url:text}).strict() },
  { name: 'TextField', schema: base(TextFieldApi.schema)
    .omit({ checks: true, isValid: true, validationErrors: true, validationRegexp: true })
    .extend({ label: text, value: text,checks:uiCommon.checks }) },
  { name: 'CheckBox', schema: base(CheckBoxApi.schema)
    .omit({ checks: true, isValid: true, validationErrors: true })
    .extend({ label: text, value: boolean,checks:uiCommon.checks }) },
  { name: 'ChoicePicker', schema: base(ChoicePickerApi.schema)
    .omit({ checks: true, isValid: true, validationErrors: true, filterable: true, displayStyle: true })
    .extend({
      adaptive:z.boolean().optional(),
      label: text.optional(),
      value: strings,
      options: z.array(z.object({ label: text, value: z.string() }).strict()),
      checks:uiCommon.checks,
    }) },
  { name: 'Button', schema: z.object({
    ...common,
    child: componentId(),
    variant: z.enum(['default', 'primary', 'borderless', 'danger']).optional(),
    confirm: text.optional(),
    requiresFresh: z.string().min(1).optional(),
    lifecycle: z.enum(['start','stop','restart']).optional(),
    phase:z.enum(['running','stopped','loading','failed']).optional(),
    validateForm:z.boolean().optional(),
    action,
  }).strict() },
  { name: 'Status', schema: z.object({ ...common, checkId: z.string().min(1), variant:z.enum(['compact','detailed','service']).optional() }).strict() },
  { name: 'ModelSwitch', schema: modelSwitch },
  { name: 'Collection', schema:collectionSchema },
  { name: 'ServiceActivity', schema:z.object({
    checkId:z.string().min(1),progress:observedModel.optional(),error:observedModel.optional(),
  }).strict() },
  { name: 'RunReceipt', schema: z.object({ ...common, actionId:z.string().min(1).optional(), actionIds:z.array(z.string().min(1)).min(1).max(32).optional(), empty:z.enum(['hidden','label']).optional() }).strict() },
]
apis.push(...extensionApis(installedExtensions,apis.map(a=>a.name)))

const componentEnvelope = z.object({ id: z.string().min(1), component: z.string().min(1) }).passthrough()
const surfaceSchema = z.object({
  id: z.string().min(1),
  appId: z.string().min(1),
  order: z.number().finite(),
  intent: z.record(z.unknown()).optional(),
  formInitial: z.record(z.unknown()),
  components: z.array(componentEnvelope).min(1).max(512),
}).strict()
const uiSchema = z.object({
  previewScenarios:previewScenariosSchema.optional(),
  a2uiVersion: z.literal('0.9.1'),
  catalogId: z.literal(APP_CATALOG_ID),
  surfaces: z.array(surfaceSchema).max(64),
}).strict()

/**
 * Return the schema-only APIs used by both admission and the renderer.
 * @returns catalog entries without framework imports or executable functions.
 */
export function catalogApis(): ComponentApi[] {
  return [...apis,...extensionApis(dynamicPackages(),apis.map(a=>a.name))]
}

/**
 * Create a catalog with no client function execution or global styles.
 * @returns the DSH catalog consumed by the official A2UI processor and resolver.
 */
export function createAppCatalog(): Catalog<ComponentApi> {
  return new Catalog(APP_CATALOG_ID, catalogApis(), uiFunctions)
}

/**
 * Reject unsupported UI fields, unsafe writes, unresolved references, and cycles.
 * @param declaration - declaration whose execution and JSON fields the Host parser validates.
 * @param requireReachable - only newly authored Panel surfaces reject unused components.
 * @throws when the UI cannot be rendered safely in the DSH catalog.
 */
export function validateUi(declaration: CardDeclaration, requireReachable?: ReadonlySet<string>): void {
  for(const scenario of declaration.ui.previewScenarios??[])previewSnapshot(declaration,scenario)
  const apis=catalogApis()
  const ui = uiSchema.parse(declaration.ui)
  const surfaceIds = new Set<string>()
  for (const surface of ui.surfaces) {
    if (surfaceIds.has(surface.id)) throw new Error(`Duplicate surface: ${surface.id}`)
    surfaceIds.add(surface.id)
    if (!Object.hasOwn(declaration.apps, surface.appId)) throw new Error(`Unknown app: ${surface.appId}`)
    const references = new Map<string, string[]>()
    for (const entry of surface.components) {
      if (references.has(entry.id)) throw new Error(`Duplicate component: ${entry.id}`)
      const api = apis.find(candidate => candidate.name === entry.component)
      if (!api) throw new Error(`Unknown component: ${entry.component}`)
      const { id, component, ...properties } = entry
      const parsed: unknown = api.schema.parse(properties)
      const props = z.record(z.unknown()).parse(parsed)
      validateUiExpressions(properties)
      for(const [lo,hi] of [['min','max'],['colorMin','colorMax']]){
        if(typeof props[lo]==='number'&&typeof props[hi]==='number'&&props[hi]<=props[lo])throw Error(`Component ${id} requires ${hi} > ${lo}`)
      }
      const refs: string[] = []
      for (const [key, ref] of extractRefFields(api.schema)) {
        const value: unknown = props[key]
        if(value===undefined)continue
        if (ref.kind === 'single') refs.push(z.string().parse(value))
        else if (ref.kind === 'list') {
          if (Array.isArray(value)) refs.push(...z.array(z.string()).parse(value))
          else {
            const template = z.object({ componentId: z.string(), path: z.string() }).strict().parse(value)
            if (!validPath(template.path)) throw new Error(`Invalid list path: ${template.path}`)
            refs.push(template.componentId)
          }
        } else {
          for (const item of z.array(z.record(z.unknown())).parse(value)) {
            for (const child of ref.keys) refs.push(z.string().parse(item[child]))
          }
        }
      }
      references.set(id, refs)
      if (['TextField','CheckBox','ChoicePicker','Slider','NumberField'].includes(component)) {
        const value = props['value']
        if (typeof value === 'object' && value !== null && !Array.isArray(value)&&!('call' in value)) {
          const binding = path.parse(value)
          if (!/^\/(?:form|local)(?:\/|$)/u.test(binding.path)) {
            throw new Error(`Input ${id} may write only /form or /local`)
          }
        }
      }
      if((component==='Slider'||component==='NumberField') && typeof props['min']==='number' && typeof props['max']==='number' && props['max']<=props['min']) throw new Error(`Input ${id} requires max > min`)
      if (component === 'Button') {
        if ((props['lifecycle']||props['phase']) && !props['requiresFresh']) throw Error('Lifecycle buttons require requiresFresh')
        if (props['lifecycle'] && props['phase']) throw Error('Phase and lifecycle are mutually exclusive')
        if (props['requiresFresh'] && declaration.checks[String(props['requiresFresh'])]?.appId !== surface.appId) {
          throw Error('Button requiresFresh must name a check owned by this application')
        }
        const event = action.parse(props['action']).event
        if (declaration.actions[event.context.actionId]?.appId !== surface.appId) {
          throw new Error(`Unknown action for app ${surface.appId}: ${event.context.actionId}`)
        }
      }
      if (component === 'ModelSwitch') validateModelSwitch(declaration, surface.appId, modelSwitch.parse(properties))
      if (component === 'Collection') validateCollection(declaration,surface.appId,properties)
      if (component === 'ServiceActivity') {
        const key=String(props.checkId)
        const paths=[props.progress,props.error].filter(Boolean) as {path:string}[]
        if (!paths.length || declaration.checks[key]?.appId!==surface.appId ||
          paths.some(p=>!p.path.startsWith('/checks/'+key+'/value/')))throw Error('ServiceActivity needs fields of its own check')
      }
      if (component === 'Status' && declaration.checks[String(props['checkId'])]?.appId !== surface.appId) {
        throw new Error(`Unknown check for app ${surface.appId}: ${String(props['checkId'])}`)
      }
      if (component === 'RunReceipt' && (!(!!props['actionId'] !== !!props['actionIds']) || (props['actionIds'] as string[]??[String(props['actionId'])]).some(id=>declaration.actions[id]?.appId!==surface.appId))) {
        throw new Error(`Unknown receipt action: ${String(props['actionId'])}`)
      }
    }
    if (!references.has('root')) throw new Error(`Surface ${surface.id} requires component root`)
    const visited = new Set<string>()
    const visiting = new Set<string>()
    const visit = (id: string, depth: number): void => {
      if (visiting.has(id)) throw new Error(`Cyclic component reference: ${id}`)
      if (depth > 64) throw new Error(`Component nesting exceeds 64: ${id}`)
      if (visited.has(id)) return
      const refs = references.get(id)
      if (!refs) throw new Error(`Unknown component reference: ${id}`)
      visiting.add(id)
      for (const child of refs) visit(child, depth + 1)
      visiting.delete(id)
      visited.add(id)
    }
    if (requireReachable?.has(surface.id)) {
      visit('root', 0)
      for (const id of references.keys()) if (!visited.has(id)) throw new Error(`Unreachable Panel component: ${id}`)
    } else {
      for (const id of references.keys()) visit(id, 0)
    }
  }
}

/**
 * Validate JSON produced by a binding before sending an action over Remote.
 * @param value - resolved action context from A2UI.
 * @returns JSON value, excluding non-finite numbers and executable values.
 */
export function parseUiJson(value: unknown): JsonValue {
  const json: z.ZodType<JsonValue> = z.lazy(() => z.union([
    z.null(), z.string(), z.number().finite(), z.boolean(), z.array(json), z.record(json),
  ]))
  return json.parse(value)
}

function validPath(value: string): boolean {
  return value !== '' && value.split('/').every(part =>
    !/^(?:\.{1,2}|__proto__|prototype|constructor)$/u.test(part.replace(/~1/gu, '/').replace(/~0/gu, '~'))
    && !/~(?![01])/u.test(part))
}
