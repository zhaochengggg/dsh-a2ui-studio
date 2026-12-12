/** Compile a bounded, app-local design intent. No command, code, component tree
 * or arbitrary expression is accepted here. Only existing actions can be used. */
import { z } from 'zod/v3'
import { AppCardError } from './errors.ts'
import {planMetrics, planFields, profiles,assertLinkedDomain} from './auto-layout.ts'
import {selectField} from './field-selection.ts'
import {collectionIntent} from './collection.ts'
import type { Binding, CardComponent, CardDeclaration, CardSurface, JsonValue } from './types.ts'

const id = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]*$/).refine(s => !['constructor','prototype'].includes(s))
const short = (limit: number) => z.string().trim().min(1).max(limit).regex(/^[^\x00-\x1f\x7f]+$/)
const label = short(24)
const number = z.number().finite()
const field = z.string().max(180).regex(/^[\w-]+(?:\/[\w-]+)*$/)
  .refine(s => s.split('/').every(k => !['__proto__','constructor','prototype'].includes(k)))
const limit = z.union([number, field])
const priority = z.enum(['primary','secondary','detail']).optional()
const reading = z.object({
  label, field, unit: short(12).optional(), checkId: id.optional(), priority,
  min: limit.optional(), max: limit.optional(), marker: limit.optional(),
  colorScale: z.enum(['thermal','reverse-thermal']).optional(),
  colorMin: limit.optional(), colorMax: limit.optional(), trend: z.boolean().optional(),
}).strict()
const form = {
  key: id, label, sharedLabel: label.optional(), priority, current: field.optional(),
  when: z.object({ key: id, equals: z.boolean() }).strict().optional(),
  otherwiseFrom: id.optional(),
}
const numeric = { ...form, initial: number, unit: short(12).optional(), step: number.positive().optional() }
const options = z.array(z.string().min(1).max(256).refine(v=>v===v.trim())).min(1).max(256)
  .refine(a => new Set(a).size === a.length,'Duplicate options')
const control = z.discriminatedUnion('type', [
  z.object({ ...numeric, type: z.literal('number'), min: number.optional(), max: number.optional() }).strict(),
  z.object({ ...numeric, type: z.literal('slider'), min: number, max: number, step: number.positive() }).strict(),
  z.object({ ...form, type: z.literal('checkbox'), initial: z.boolean() }).strict(),
  z.object({ ...form, type: z.literal('text'), initial: z.string().max(128), required: z.boolean().optional() }).strict(),
  z.object({ ...form, type: z.literal('choice'), initial: short(64), options: z.array(short(64)).min(2).max(256) }).strict(),
  z.object({ ...form, type:z.literal('auto'), initial:z.union([number,z.boolean(),z.string().max(128)]),
    options:z.array(short(64)).min(2).max(256).optional(), unit:short(12).optional(),
    min:number.optional(),max:number.optional(),step:number.positive().optional(),required:z.boolean().optional(),
  }).strict(),
])
const actionNames = {
  start: '启动', stop: '停止', restart: '重启', apply: '应用', reset: '恢复默认', run: '运行', cancel: '取消任务',
} as const
export const intentSchema = z.object({
  version: z.union([z.literal(1),z.literal(2)]).default(2),
  type: z.enum(['service','monitor','compare','settings','task','inference','network','containers','queue','storage','resources','jobs']),
  title: short(40), subtitle: short(56).optional(), checkId: id.optional(),
  activity:z.object({progress:field.optional(),error:field.optional()}).strict().optional(),
  collection:collectionIntent.optional(),
  model: z.object({
    current: field, options: z.union([field,options]), action: id,
    inputKey: id.optional(), confirm: short(96).optional(), checkId: id.optional(),
  }).strict().optional(),
  metrics: z.array(reading).min(1).max(12).optional(),
  groups: z.array(z.object({
    title: label, checkId: id.optional(), warning: field.optional(),
    metrics: z.array(reading).min(1).max(10),
  }).strict()).min(2).max(8).optional(),
  fields: z.array(control).min(1).max(12).optional(),
  actions: z.object({
    start: id, stop: id, restart: id, apply: id, reset: id, run: id, cancel: id,
  }).partial().strict().optional(),
  commands: z.array(z.object({
    action: id, label, danger: z.boolean().optional(), confirm: short(96).optional(),
    fields: z.array(id).min(1).max(12).optional(), phase:z.enum(['failed','loading','running','stopped']).optional(),
  }).strict()).min(1).max(4).optional(),
  table: z.object({
    rows: field, columns: z.array(z.object({key: id, title: label}).strict()).min(1).max(8),
  }).strict().optional(),
}).strict()

type Intent = z.infer<typeof intentSchema>
type RawField = z.infer<typeof control>
type Field = Exclude<RawField,{type:'auto'}>
type Source = Pick<CardSurface,'id'|'appId'|'order'> & { intent: unknown }
type Context = Pick<CardDeclaration,'checks'|'actions'>
const fail = (message: string): never => { throw new AppCardError('DECLARATION_INVALID', 'intent: ' + message) }
function resolveControl(f:RawField):Field {
  if(f.type!=='auto')return f
  const parsed=control.safeParse({...f,type:selectField(f)})
  if(!parsed.success||parsed.data.type==='auto')return fail('Field options do not match initial value: '+f.key)
  return parsed.data
}
const formPath = (f: Field) => ({path: '/form/' + f.key + (f.type === 'choice' ? '/0' : '')})
const condition = (when: NonNullable<Field['when']>) =>
  ({call:'equals', args:{a:{path:'/form/'+when.key}, b:when.equals}})

function validateInputs(binding:Binding, keys:string[], action:string) {
  if ('ref' in binding && binding.ref.startsWith('/input/') && !keys.includes(binding.ref.slice(7))) {
    fail(action+' requires '+binding.ref+'; bind a corresponding field')
  }
  if ('array' in binding) for (const item of binding.array) validateInputs(item,keys,action)
  if ('object' in binding) for (const item of Object.values(binding.object)) validateInputs(item,keys,action)
}

function fieldProps(f: Field): Record<string, JsonValue> & {component:string} {
  const value = {path:'/form/'+f.key}
  const base = { label:f.label, value, ...(f.when ? {visible:condition(f.when)} : {}) }
  switch(f.type) {
    case 'checkbox': return { ...base, component:'CheckBox' }
    case 'choice':
      if (!f.options.includes(f.initial) || new Set(f.options).size !== f.options.length) fail('Invalid choices: '+f.key)
      return { ...base, component:'ChoicePicker', options:f.options.map(v => ({label:v,value:v})) }
    case 'text':
      return { ...base, component:'TextField', ...(f.required ?
        {checks:[{condition:{call:'required',args:{value}},message:'请填写'+f.label}]} : {}) }
    default: {
      const {min,max,step,unit,initial} = f
      if ((min !== undefined && initial < min) || (max !== undefined && initial > max)
        || (min !== undefined && max !== undefined && min >= max)) fail('Invalid range: '+f.key)
      const ticks = (initial-(min ?? 0))/(step ?? 1)
      if (step && Math.abs(ticks-Math.round(ticks)) > 1e-7) fail('Initial value is off step: '+f.key)
      return { ...base, component:f.type==='slider'?'Slider':'NumberField',
        ...(min !== undefined ? {min} : {}), ...(max !== undefined ? {max} : {}),
        ...(step ? {step} : {}), ...(unit ? {unit} : {}) }
    }
  }
}

/** A recipe owns the whole surface but never owns the machine's other cards. */
export function compileIntent(source: Source, declaration: Context): CardSurface {
  const {id,appId,order} = source
  const intent = intentSchema.parse(source.intent)
  const {type,checkId,model,actions={},commands=[],activity,collection} = intent
  const modern = intent.version===2
  const profile = profiles[type]
  const fields=(intent.fields??[]).map(resolveControl)
  if(!modern && (activity || collection || !['service','monitor','compare','settings','task'].includes(type)
    || intent.fields?.some(f=>f.type==='auto'||f.current||f.priority||(f.type==='choice'&&f.options.length>12))
    || commands.some(c=>c.phase) || intent.metrics?.some(m=>m.priority)
    || intent.groups?.some(g=>g.metrics.some(m=>m.priority))))fail('New features require version 2')
  const components: CardComponent[] = []
  const formInitial: Record<string,JsonValue> = {}
  const used = new Set<string>()
  const add = (component:string, props:Record<string,JsonValue>) => {
    const key = 'auto-'+components.length
    components.push({id:key,component,...props})
    return key
  }
  const check = (key?:string):string => {
    if (!key || declaration.checks[key]?.appId !== appId) return fail('Missing or unrelated checkId: '+(key??id))
    return key
  }
  const bind = (path:string, key=checkId) => ({path:'/checks/'+check(key)+'/value/'+path})
  const use = (action:string) => {
    if (declaration.actions[action]?.appId !== appId || used.has(action)) fail('Unknown, unrelated or duplicate action: '+action)
    used.add(action)
    return action
  }
  if (profile.lifecycle && !checkId) fail('Service requires checkId')
  if (activity && (!profile.lifecycle || !(activity.error||activity.progress))) fail('Activity requires service progress or error')
  if (commands.some(c=>c.phase)&&!profile.lifecycle) fail('Phase commands need a service check')
  if (type==='compare' && !intent.groups) fail('Comparison needs groups')
  if (type==='settings' && !fields.length && !model) fail('Settings need fields or model')
  if (collection) check(checkId)
  const inputs = new Map(fields.map(f=>[f.key,f]))
  if (inputs.size !== fields.length) fail('Duplicate field key')
  const controls = fields.map(f=>{
    if (f.when) {
      const gate = inputs.get(f.when.key)
      const fallback = f.otherwiseFrom && inputs.get(f.otherwiseFrom)
      if (!gate || gate.type!=='checkbox' || gate.when || !fallback || fallback.type!==f.type || fallback.when) {
        fail('Conditional field needs a stable checkbox and matching otherwiseFrom: '+f.key)
      }
      if(modern)assertLinkedDomain(fallback!,f)
    } else if (f.otherwiseFrom) fail('otherwiseFrom requires when')
    formInitial[f.key] = f.type==='choice' ? [f.initial] : f.initial
    const {component,...props} = fieldProps(f)
    if (f.current) check(checkId)
    if (modern && f.type==='choice') props.adaptive=true
    const dependents = fields.filter(item=>item.otherwiseFrom===f.key)
    if (f.sharedLabel && !dependents.length) fail('sharedLabel requires a linked field')
    if (dependents.length) {
      const conditions = dependents.map(item=>condition(item.when!))
      props.label = {call:'choose',args:{
        condition:conditions.length===1?conditions[0]! : {call:'or',args:{values:conditions}},
        then:f.label,else:f.sharedLabel??'同步值',
      }}
    }
    return add(component,props)
  })
  const submitted = new Set<string>()
  function payload(keys:string[]):JsonValue {
    if (!keys.length) return {}
    if (new Set(keys).size!==keys.length) fail('Duplicate field in command')
    const values = keys.map(key=>{
      const f = inputs.get(key)
      if (!f) return fail('No such field: '+key)
      submitted.add(key)
      if (!f.when) return formPath(f)
      return {call:'choose',args:{condition:condition(f.when),then:formPath(f),else:formPath(inputs.get(f.otherwiseFrom!)!)}}
    })
    return {call:'object',args:{keys,values}}
  }
  const button = (action:string, label:string, keys:string[], options:Record<string,JsonValue>) => {
    use(action)
    const spec = declaration.actions[action]!
    validateInputs(spec.input,keys,action)
    return add('Button',{child:add('Text',{text:label}),validateForm:keys.length>0,...options,
      action:{event:{name:'app.invoke',context:{actionId:action,input:payload(keys)}}}})
  }
  const main = [add('Text',{text:intent.title,variant:'h3'})]
  const details=(title:string,children:string[]) => add('Disclosure',{title,child:add('Column',{children})})
  const tools:string[] = []
  const buttons:string[] = []
  if (checkId) tools.push(add('Status',{checkId:check(checkId),variant:profile.lifecycle?'service':'compact'}))
  for (const key of Object.keys(actionNames) as (keyof typeof actionNames)[]) {
    const action = actions[key]
    if (!action) continue
    const label = actionNames[key]
    // An unambiguous, already named lifecycle action cannot be relabelled
    // as e.g. a harmless start or apply button.
    const name=declaration.actions[action]?.label.trim().toLowerCase()
    for (const role of ['start','stop','restart','cancel','reset'] as const) {
      if ((name===role || name===actionNames[role]) && key!==role) fail('Wrong action role for '+action+': expected '+role)
    }
    if (key==='start'||key==='stop'||key==='restart') {
      if (!profile.lifecycle) fail('Lifecycle controls require service type')
      tools.push(button(action,label,[],{requiresFresh:check(checkId),lifecycle:key,
        ...(key==='start'?{variant:'primary'}:{variant:'danger',confirm:label+'可能中断正在处理的请求，确认'+label+'？'})}))
      continue
    }
    const submit = key==='apply'||key==='run'
    const primary = key==='apply'||(key==='run'&&!actions.apply)
    buttons.push(button(action,label,submit?[...inputs.keys()]:[],{
      variant:primary?'primary':key==='cancel'?'danger':'default',
      ...(!submit?{confirm:'确认'+label+'？'}:{}),
    }))
  }
  for (const cmd of commands) buttons.push(button(cmd.action,cmd.label,cmd.fields??[],{
    variant:cmd.danger?'danger':'default',confirm:cmd.confirm??'确认'+cmd.label+'？',
    ...(cmd.phase?{requiresFresh:check(checkId),phase:cmd.phase}:{}),
  }))
  for (const key of inputs.keys()) if (!submitted.has(key)) fail('Field has no submit action: '+key)
  if (tools.length) main.push(add('Row',{children:tools,align:'center',justify:'end'}))
  const children = [main.length===1 ? main[0]! : add('Row',{children:main,align:'center',justify:'spaceBetween'})]
  if (intent.subtitle) children.push(add('Text',{text:intent.subtitle,variant:'caption'}))
  if (activity) children.push(add('ServiceActivity',{checkId:check(checkId),
    ...(activity.error?{error:bind(activity.error)}:{}),...(activity.progress?{progress:bind(activity.progress)}:{})}))
  if (model) {
    const key = check(model.checkId??checkId)
    children.push(add('ModelSwitch',{checkId:key,current:bind(model.current,key),
      ...(modern&&profile.lifecycle?{serviceCheckId:check(checkId)}:{}),
      options:typeof model.options==='string'?bind(model.options,key):model.options,
      actionId:use(model.action),inputKey:model.inputKey??'model',...(model.confirm?{confirm:model.confirm}:{})}))
  }
  function readings(items: NonNullable<Intent['metrics']>, defaultCheck?:string, compact=false) {
    const metrics:string[] = []
    const rows:string[] = []
    for (const m of items) {
      const key = m.checkId??defaultCheck
      const value = bind(m.field,key)
      const props:Record<string,JsonValue> = {label:m.label,...(m.unit?{unit:m.unit}:{})}
      if (m.trend) {
        if (m.max!==undefined||m.min!==undefined||m.marker!==undefined||m.colorScale||m.colorMin!==undefined||m.colorMax!==undefined)
          fail('Trend only accepts an array reading')
        rows.push(add('Sparkline',{...props,values:value}))
        continue
      }
      if ((m.marker!==undefined||m.min!==undefined)&&m.max===undefined) fail('A gauge needs max')
      if ((m.colorMin!==undefined||m.colorMax!==undefined)&&!m.colorScale) fail('Color bounds need colorScale')
      if (m.colorScale) props.colorScale=m.colorScale
      for (const k of ['min','max','marker','colorMin','colorMax'] as const) {
        const v=m[k]
        if (v!==undefined) props[k]=typeof v==='number'?v:bind(v,key)
      }
      if (m.max!==undefined) rows.push(add('Progress',{...props,value}))
      else metrics.push(add('Metric',{...props,value}))
    }
    if (metrics.length) {
      const columns = compact||metrics.length===4?2:3
      rows.unshift(add('Grid',{columns:Math.min(metrics.length,columns),children:metrics}))
    }
    return rows
  }
  function arrange(items: NonNullable<Intent['metrics']>, key?:string, compact=false) {
    if(!modern)return readings(items,key,compact)
    const budget=compact ? 8 : (intent.groups||collection) ? 3 : profile.points
    const {main,detail}=planMetrics(items,budget,compact?5:(intent.groups||collection)?3:5)
    const rows=readings(main,key,compact)
    if(detail.length)rows.push(details('更多指标 · '+detail.length,readings(detail,key,compact)))
    return rows
  }
  if (intent.metrics) children.push(...arrange(intent.metrics,checkId))
  if (intent.groups) {
    const cards = intent.groups.map(g=>{
      const key=g.checkId??checkId
      const content=[add('Text',{text:g.title,variant:'h5'}),...arrange(g.metrics,key,true)]
      return add('Card',{child:add('Column',{children:content}),...(g.warning?{warning:bind(g.warning,key)}:{})})
    })
    children.push(add('Grid',{columns:2,children:cards,...(modern&&cards.length>2?{previewCount:2}:{})}))
  }
  if(collection) {
    if(collection.action)use(collection.action.id)
    children.push(add('Collection',{...collection,checkId:check(checkId),rows:bind(collection.rows),
      limit:collection.limit??profile.rows}))
  }
  if (intent.table) children.push(add('Table',{rows:bind(intent.table.rows),columns:intent.table.columns,
    ...(modern?{previewCount:profile.rows}:{})}))
  if (modern && fields.length) {
    const {main,detail}=planFields(fields,profile.fields)
    const ids=fields.map((f,i)=>[f,controls[i]!] as const)
    const byField=new Map(ids)
    controls.splice(0,controls.length,...main.map(f=>byField.get(f)!))
    if(detail.length)controls.push(details('更多设置 · '+detail.length,detail.map(f=>byField.get(f)!)))
  }
  if (modern && commands.length>2) {
    const extra=buttons.splice(buttons.length-commands.length,commands.length)
    const shown=extra.filter((_,i)=>i===0||commands[i]!.phase)
    const rest=extra.filter(id=>!shown.includes(id))
    buttons.push(...shown)
    if(rest.length)controls.push(details('更多操作 · '+rest.length,[add('Row',{children:rest})]))
  }
  if (buttons.length) controls.push(add('Row',{children:buttons,justify:'end'}))
  if (controls.length) {
    const group = add('Column',{children:controls})
    children.push(fields.length && (intent.groups||intent.metrics) ? add('Card',{child:group}) : group)
  }
  if (used.size) children.push(add('RunReceipt',{actionIds:[...used]}))
  if ((type==='task'||type==='jobs')&&!used.size) fail('Task needs an action')
  if (!used.size&&!checkId&&!intent.metrics&&!intent.groups) fail('Empty card')
  components.unshift({id:'root',component:'Column',children})
  return {id,appId,order,intent,formInitial,components}
}
