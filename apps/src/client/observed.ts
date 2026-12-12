import type {CardSnapshot,CardSurface} from '../types.ts'
import {qualityOf,evidenceText} from './quality.ts'

export function readField(source:unknown,path:string[]):unknown {
  return path.reduce<unknown>((item,key)=>item&&typeof item==='object'&&Object.hasOwn(item,key)?
    (item as Record<string,unknown>)[key]:undefined,source)
}

type Field = {key:string;current:string;label:string;initial:unknown;options?:string[];min?:number;max?:number;step?:number}
function valid(field:Field,value:unknown) {
  if(typeof value!==typeof field.initial)return false
  if(typeof value==='string')return field.options ? field.options.includes(value) : value.length<=128
  if(typeof value==='boolean')return true
  if(typeof value!=='number'||!Number.isFinite(value))return false
  if(field.min!==undefined&&value<field.min||field.max!==undefined&&value>field.max)return false
  const tick=(value-(field.min??0))/(field.step??1)
  return !field.step||Math.abs(tick-Math.round(tick))<1e-7
}

/** The host owns actual values. Drafts are local; never reset an edit on poll. */
export class ObservedFields {
  readonly fields:Field[]
  readonly checkId?:string
  private baseline=new Map<string,unknown>()
  constructor(surface:CardSurface) {
    const intent=surface.intent
    this.checkId=typeof intent?.checkId==='string'?intent.checkId:undefined
    this.fields=Array.isArray(intent?.fields)?(intent.fields as unknown as Field[]).filter(f=>!!f.current):[]
    for(const f of this.fields)this.baseline.set(f.key,f.initial)
  }
  issue(snapshot?:CardSnapshot) {
    if(!this.fields.length)return
    const check=snapshot?.checks[this.checkId!]
    const quality=qualityOf([check],snapshot?.revision)
    if(quality!=='current')return evidenceText[quality]
    const bad=this.fields.find(f=>!valid(f,readField(check?.value,f.current.split('/'))))
    if(bad)return bad.label+'的当前值不可用'
  }
  sync(model:{get(path:string):unknown;set(path:string,v:unknown):unknown},snapshot:CardSnapshot) {
    if(!this.fields.length||this.issue(snapshot))return
    const check=snapshot.checks[this.checkId!]
    for(const f of this.fields) {
      const actual=readField(check?.value,f.current.split('/'))
      const path='/form/'+f.key
      const raw=model.get(path)
      const edit=f.options&&Array.isArray(raw)?raw[0]:raw
      if(edit===this.baseline.get(f.key)&&edit!==actual)model.set(path,f.options?[actual]:actual)
      this.baseline.set(f.key,actual)
    }
  }
}
