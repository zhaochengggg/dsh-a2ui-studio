import {AppCardError} from './errors.ts'

/** A deterministic budget, not a second prompt. Equal-ranked data keeps the
 * author's order. Never remove an operation or an off-screen reading. */
export const profiles = {
  service:    { points: 4, fields: 2, rows: 3, lifecycle: true },
  inference:  { points: 5, fields: 2, rows: 3, lifecycle: true },
  monitor:    { points: 7, fields: 2, rows: 4, lifecycle: false },
  resources:  { points: 8, fields: 2, rows: 4, lifecycle: false },
  compare:    { points: 3, fields: 3, rows: 3, lifecycle: false },
  settings:   { points: 3, fields: 5, rows: 3, lifecycle: false },
  task:       { points: 4, fields: 4, rows: 3, lifecycle: false },
  containers: { points: 3, fields: 2, rows: 5, lifecycle: false },
  network:    { points: 4, fields: 3, rows: 4, lifecycle: false },
  queue:      { points: 3, fields: 2, rows: 4, lifecycle: false },
  storage:    { points: 6, fields: 2, rows: 4, lifecycle: false },
  jobs:       { points: 4, fields: 3, rows: 4, lifecycle: false },
} as const

export type Priority = 'primary' | 'secondary' | 'detail'
interface Measure {
  priority?: Priority
  max?: number | string
  marker?: number | string
  colorScale?: string
  trend?: boolean
}
const cost = (m:Measure) => m.trend ? 3 : m.max!==undefined ? 2 : 1
const rank = (m:Measure) => m.priority==='primary' ? 5 : m.priority==='secondary' ? 0
  : m.marker!==undefined ? 3 : m.colorScale ? 2 : 1

export function planMetrics<T extends Measure>(items: T[], budget: number, cap=5) {
  const main:T[]=[], detail:T[]=[]
  // Prefer actionable readings (e.g. measured power vs limit) over decoration.
  // A trend costs more vertical space than a bar; a row of values costs less.
  const sorted = [...items].sort((a,b)=>rank(b)-rank(a))
  for (const item of sorted) {
    if (item.priority!=='detail' && main.length<cap && budget>=cost(item)) {
      budget-=cost(item)
      main.push(item)
    } else detail.push(item)
  }
  // Keep comparable measurements in the same order across neighbouring groups.
  return {main:items.filter(m=>main.includes(m)),detail:items.filter(m=>detail.includes(m))}
}

/** A submit also writes folded fields. Static defaults need review in the open;
 * only observed controls can be demoted. Keep a linked set together. */
export function planFields<T extends {key:string,current?:string,when?:{key:string},otherwiseFrom?:string,required?:boolean,priority?:Priority}>(
  fields:T[], limit:number,
) {
  const linked=new Set(fields.flatMap(f=>f.when?[f.when.key, f.key, f.otherwiseFrom]:[]))
  const pinned=fields.filter(f=>!f.current||linked.has(f.key)||f.required)
  const candidates=fields.filter(f=>!pinned.includes(f)&&f.priority!=='detail')
    .sort((a,b)=>rank(b)-rank(a))
  const visible = new Set([...pinned,...candidates.slice(0,Math.max(0,limit-pinned.length))])
  return {main:fields.filter(f=>visible.has(f)),detail:fields.filter(f=>!visible.has(f))}
}

interface Domain {
  key:string
  type:'checkbox'|'number'|'slider'|'choice'|'text'
  min?:number
  max?:number
  step?:number
  unit?:string
  options?:readonly string[]
  required?:boolean
}

/** Hidden fields skip normal validation. Every usable value of otherwiseFrom
 * must already be legal for the destination; never round or clamp a command. */
export function assertLinkedDomain(source:Domain, target:Domain):void {
  const reject = (reason:string):never => {
    throw new AppCardError('DECLARATION_INVALID',
      'intent: incompatible otherwiseFrom '+source.key+' → '+target.key+': '+reason)
  }
  if(source.type!==target.type)reject('type')
  if(target.type==='choice' && (!source.options?.length || source.options.some(v=>!target.options?.includes(v)))) {
    reject('options')
  }
  if(target.type==='text' && target.required && !source.required)reject('required')
  if(target.type!=='slider' && target.type!=='number')return
  if(source.unit && target.unit && source.unit!==target.unit)reject('unit')
  if((target.min!==undefined && (source.min===undefined || source.min<target.min)) ||
     (target.max!==undefined && (source.max===undefined || source.max>target.max)))reject('range')
  if(target.step!==undefined) {
    const aligned=(n:number)=>Number.isFinite(n) && Math.abs(n-Math.round(n))<1e-7
    // Both the distance between ticks and the starting point must align.
    if(!source.step || !aligned(source.step/target.step) || source.step<target.step ||
        !aligned(((source.min??0)-(target.min??0))/target.step))reject('step')
  }
}
