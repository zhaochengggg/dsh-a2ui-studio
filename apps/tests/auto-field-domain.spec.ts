import {describe, expect, it} from 'vitest'
import {assertLinkedDomain, planFields} from '../src/auto-layout.ts'
import {compileIntent} from '../src/auto-design.ts'
import {AppCardError} from '../src/errors.ts'
import {interactionFixture} from './interaction-fixture.ts'

describe('automatic form budget', () => {
  it('never folds a static default, even on a zero-budget panel or with explicit detail priority', () => {
    const visible = [{key:'cache'}, {key:'threads',priority:'detail' as const}]
    const observed = {key:'policy',current:'profile',priority:'primary' as const}
    expect(planFields([visible[0]!, observed, visible[1]!],0)).toEqual({main:visible,detail:[observed]})
  })

  it('keeps linked controls and required fields visible and folds observed fields by priority only', () => {
    const linked = [
      {key:'sync',current:'sync'},
      {key:'p0',current:'gpu/0/limit'},
      {key:'p1',current:'gpu/1/limit',when:{key:'sync'},otherwiseFrom:'p0'},
    ]
    const required = {key:'target',required:true,current:'target',priority:'detail' as const}
    const primary = {key:'model',current:'model',priority:'primary' as const}
    const secondary = {key:'queue',current:'queue',priority:'secondary' as const}
    const detail = {key:'batch',current:'batch',priority:'detail' as const}
    const fields = [secondary, ...linked, required, primary, detail]
    expect(planFields(fields,2)).toEqual({main:[...linked,required],detail:[secondary,primary,detail]})
    expect(planFields(fields,5)).toEqual({main:[...linked,required,primary],detail:[secondary,detail]})
    expect(planFields(fields,7)).toEqual({main:fields.slice(0,-1),detail:[detail]})
  })
})

describe('linked input domains', () => {
  const gpu = {key:'p0',type:'slider' as const,unit:'W',min:150,max:300,step:5}
  const second = {...gpu,key:'p1'}

  it('enforces the new rule at compilation but can still read the previous generation', () => {
    const compile = (version:number) => compileIntent({id:'main',appId:'gpu',order:0,
      intent:{version,type:'settings',title:'功耗',fields:[
        {key:'sync',type:'checkbox',initial:true,label:'同步设置两卡'},
        {...gpu,label:'GPU 0',initial:200},
        {...second,max:220,label:'GPU 1',initial:200,when:{key:'sync',equals:false},otherwiseFrom:'p0'},
      ],actions:{apply:'apply'}}},interactionFixture())
    expect(()=>compile(2)).toThrow('otherwiseFrom p0 → p1: range')
    expect(compile(1).intent?.version).toBe(1)
  })

  it.each([
    [{min:145},'range'], [{max:310},'range'], [{min:undefined},'range'], [{max:undefined},'range'],
    [{step:undefined},'step'], [{step:2.5},'step'], [{min:151,step:10},'step'], [{unit:'mW'},'unit'],
  ] as const)('prevents out-of-domain writes from the shared slider %j', (patch, reason) => {
    const link = () => assertLinkedDomain({...gpu,...patch},second)
    expect(link).toThrow(AppCardError)
    expect(link).toThrow('otherwiseFrom p0 → p1: '+reason)
  })

  it('permits narrower aligned ranges, fractional steps and unconstrained targets', () => {
    expect(()=>assertLinkedDomain({...gpu,min:160,max:250,step:10},second)).not.toThrow()
    expect(()=>assertLinkedDomain({key:'a',type:'number',min:0.3,step:0.3},
      {key:'b',type:'number',min:0.1,step:0.1})).not.toThrow()
    expect(()=>assertLinkedDomain({key:'a',type:'number'},{key:'b',type:'number'})).not.toThrow()
  })

  it('only copies permitted options or text satisfying the hidden required constraint', () => {
    const source = {key:'primary',type:'choice' as const,options:['fp16','q8']}
    const target = {...source,key:'secondary',options:['q8','fp16','q4']}
    expect(()=>assertLinkedDomain(source,target)).not.toThrow()
    expect(()=>assertLinkedDomain(target,source)).toThrow('options')
    expect(()=>assertLinkedDomain({key:'a',type:'text'},{key:'b',type:'text',required:true})).toThrow('required')
    expect(()=>assertLinkedDomain({key:'a',type:'text',required:true},{key:'b',type:'text'})).not.toThrow()
  })
})
