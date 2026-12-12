import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseDeclaration } from '../src/declaration.ts'
import { automaticGuide } from '../src/design-guide.ts'
import { designHints } from '../src/design-hints.ts'
import { assertDesignMode } from '../src/design-policy.ts'
import { executionDigest } from '../src/digest.ts'
import { expandEdit } from '../src/edit-surface.ts'
import type { CardDeclaration, CardSnapshot } from '../src/types.ts'
import { validateUi } from '../src/ui-catalog.ts'

const fixture:CardDeclaration = JSON.parse(readFileSync(new URL('../examples/minimal.json',import.meta.url),'utf8'))
const gpu = fixture.ui.surfaces[0]!
const check = {...fixture.checks.available!,appId:'srv'}
const action = {...fixture.actions.say!,appId:'srv',invalidates:['runtime']}
const actions = {
  ...fixture.actions,
  start:{...action,label:'启动'},stop:{...action,label:'停止'},
  switchModel:{...action,label:'切换模型',input:{ref:'/input'}},
  apply:{...action,label:'应用',input:{ref:'/input'}},
  exportLog:{...action,label:'导出'},
}
const base = {...fixture,apps:{...fixture.apps,srv:{name:'S'}},actions,
  checks:{...fixture.checks,runtime:check,gpu:check}}
const service = automaticGuide().edit.intent
const compile = (intent:unknown,extra={}) => parseDeclaration({...base,
  ui:{...base.ui,surfaces:[gpu,{id:'svc',appId:'srv',order:1,intent,...extra}]}})

describe('generated surfaces',()=>{
  it('keeps persisted v1 output flat; only new designs fold secondary data',()=>{
    const intent={type:'monitor',title:'状态',checkId:'runtime',
      metrics:Array.from({length:9},(_,i)=>({label:'读数'+i,field:'v'+i,max:100}))}
    const old=compile({...intent,version:1})
    expect(parseDeclaration(JSON.parse(JSON.stringify(old)))).toEqual(old)
    const flat=old.ui.surfaces[1]!.components
    expect(flat.filter(c=>c.component==='Progress')).toHaveLength(9)
    expect(flat.some(c=>c.component==='Disclosure')).toBe(false)
    const modern=compile(intent)
    expect(modern.ui.surfaces[1]!.components.filter(c=>c.component==='Progress')).toHaveLength(9)
    expect(modern.ui.surfaces[1]!.components.some(c=>c.component==='Disclosure')).toBe(true)
    expect(executionDigest(old,{})).toEqual(executionDigest(modern,{}))
  })
  it('surfaces repeated readings, excess primary indicators and long static settings',()=>{
    const doc=compile({type:'monitor',title:'资源',checkId:'runtime',actions:{apply:'apply'},
      metrics:Array.from({length:5},(_,i)=>({label:'指标'+i,field:'same',priority:'primary'})),
      fields:Array.from({length:6},(_,i)=>({key:'k'+i,type:'auto',initial:true,label:'参数'+i}))})
    expect(designHints(doc).map(h=>h.code)).toEqual(expect.arrayContaining(['too-many-pins','long-form','repeated-reading']))
  })
  it('round trips every recipe in the tool guide without re-authorizing or rewriting other surfaces',()=>{
    for (const intent of automaticGuide().examples) {
      const doc=compile(intent)
      validateUi(doc)
      expect(parseDeclaration(JSON.parse(JSON.stringify(doc)))).toEqual(doc)
      expect(doc.ui.surfaces[1]!.intent).toMatchObject({...intent,version:2})
      expect(doc.ui.surfaces[0]).toEqual(gpu)
      expect(executionDigest(doc,{})).toBe(executionDigest(base,{}))
      expect(()=>assertDesignMode('auto',doc,fixture)).not.toThrow()
    }
  })
  it('rejects raw overrides, unrelated checks, missing inputs and swapped lifecycle actions',()=>{
    expect(()=>compile(service,{components:gpu.components})).toThrow(/mismatch/)
    expect(()=>compile(service,{formInitial:{secret:1}})).toThrow(/mismatch/)
    expect(()=>compile({...service,checkId:'available'})).toThrow(/unrelated/)
    expect(()=>compile({...service,actions:{start:'stop'}})).toThrow(/role/)
    expect(()=>compile({...service,commands:[{action:'say',label:'跨应用'}]})).toThrow(/unrelated/)
    const doc=compile(service)
    expect(()=>parseDeclaration({...doc,actions:{...doc.actions,start:{...action,input:{object:{k:{ref:'/input/extra'}}}}}})).toThrow('/input/extra')
    expect(()=>compile({...service,model:undefined,body:[]})).toThrow()
    expect(()=>compile({...service,body:[]})).toThrow()
  })
  it('does not allow losing a sibling surface or stripping confirmation by reusing an action',()=>{
    const doc=compile(service)
    const lost={...doc,ui:{...doc.ui,surfaces:doc.ui.surfaces.slice(1)}}
    expect(()=>assertDesignMode('auto',lost,doc)).toThrow(/example/)
    expect(()=>assertDesignMode('free',lost,doc)).not.toThrow()
    const gated=compile({type:'task',title:'服务',commands:[{action:'apply',label:'应用',confirm:'确认？'}]})
    const noConfirm=compile({type:'task',title:'服务',actions:{apply:'apply'}})
    expect(()=>assertDesignMode('auto',noConfirm,gated)).toThrow(/确认/)
  })
  it('expands one exact revision, preserving all other apps and sample data',async()=>{
    const before=compile(service)
    const sample={name:'运行中',checks:{available:{health:'healthy',summary:'ok',value:7}}}
    const prior={...before,ui:{...before.ui,previewScenarios:[sample]}}
    const read=async()=>({declaration:prior} as unknown as CardSnapshot)
    const edit={...automaticGuide().edit,surfaceId:'svc',intent:{...service,title:'新名称'}}
    const doc=parseDeclaration(await expandEdit(edit,read))
    expect(doc.ui.surfaces[1]?.intent?.title).toBe('新名称')
    expect(doc.ui.surfaces[0]).toEqual(gpu)
    expect(doc.ui.previewScenarios![0]!.checks.available).toEqual(sample.checks.available)
    expect(doc.ui.previewScenarios![0]!.checks.runtime).toBeDefined()
    expect(executionDigest(doc,{})).toBe(executionDigest(before,{}))
    await expect(expandEdit({...edit,previews:[sample]},read)).rejects.toThrow(/edited application/)
    await expect(expandEdit({...edit,revision:3},read)).rejects.toThrow(/current revision/)
    await expect(expandEdit({...edit,operations:{}},read)).rejects.toThrow()
  })
})
