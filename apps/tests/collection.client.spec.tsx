// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { collectionIntent, validateCollection } from '../src/collection.ts'
import { compileIntent } from '../src/auto-design.ts'
import { Collection } from '../src/client/Collection.tsx'
import { AppSurface } from '../src/client/renderer.tsx'
import { previewSnapshot } from '../src/preview.ts'
import type { Binding, CardDeclaration, CardSnapshot, JsonValue } from '../src/types.ts'
import { interactionFixture } from './interaction-fixture.ts'

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers() })

const props = {
  rows: {path:'/checks/list/value/docker/containers'}, checkId:'list',
  key:'id', title:'name', subtitle:'image', status:'phase', warning:'failed', limit:2,
  action:{id:'restart', label:'重启', inputKey:'container', confirm:'正在处理的请求将中断。'},
}
const spec = { id:'root', component:'Collection', ...props }
const items = [
  {id:0, name:'监控', image:'prometheus', phase:'运行中'},
  {id:1, name:'数据库', phase:'运行中'},
  {id:'svc-1', name:'推理服务', phase:'已退出', failed:true},
  {id:'svc-2', name:'文件索引', failed:true},
]

function document(input:Binding = {object:{id:{ref:'/input/container'}}}):CardDeclaration {
  const base = interactionFixture()
  return {...base,
    checks:{list:{appId:'gpu',label:'容器',operation:'inspect',freshForMs:3000,input:{literal:{}},
      evaluate:{language:'jsonata',source:'{}'}}},
    actions:{restart:{...base.actions.apply!,input,label:'重启',invalidates:['list']}},
    ui:{...base.ui,surfaces:[{...base.ui.surfaces[0]!, components:[spec]}]},
  }
}

function setup() {
  const invoke = vi.fn()
  const doc = document()
  const preview = previewSnapshot(doc, {name:'docker',checks:{list:{
    health:'unhealthy',summary:'部分异常',value:{docker:{containers:items}},
  }}})
  const live = {...preview, actions:{restart:{enabled:true}}}
  const view = (snapshot:CardSnapshot, busy=false, disabled=false) =>
    <Collection spec={spec} host={{snapshot,busy,invoke,cancel:vi.fn()}} disabled={disabled}/>
  const {rerender} = render(view(live))
  const update = (rows:JsonValue, changes:Partial<CardSnapshot>={}, busy=false, disabled=false) =>
    rerender(view({...live,checks:{list:{...live.checks.list!, value:{docker:{containers:rows}}}},...changes},busy,disabled))
  const button = (name:string) => screen.getByRole('button',{name:'重启 ' + name}) as HTMLButtonElement
  return {invoke,update,preview,button}
}

it('orders alerts stably, expands without a refresh and confirms the exact row after a reorder', () => {
  const {invoke,button,update} = setup()
  const confirm = vi.spyOn(window,'confirm').mockReturnValue(false)
  const titles = () => screen.getAllByRole('listitem').map(el => el.querySelector('bdi')?.textContent)
  expect(titles()).toEqual(['推理服务','文件索引'])
  fireEvent.click(button('推理服务'))
  expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/重启.*推理服务.*\n.*svc-1\n.*中断/))
  expect(invoke).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button',{name:'展开其余 2 项'}))
  expect(titles()).toEqual(['推理服务','文件索引','监控','数据库'])
  update([...items].reverse())
  confirm.mockReturnValue(true)
  fireEvent.click(button('监控'))
  expect(invoke).toHaveBeenCalledExactlyOnceWith('restart',{container:0})
  fireEvent.click(screen.getByRole('button',{name:'收起'}))
  expect(titles()).toEqual(['文件索引','推理服务'])
})

it('distinguishes empty and malformed observations, shows hidden alert count and bounds large lists', () => {
  const {update} = setup()
  update([])
  expect(screen.getByText('暂无条目')).toBeTruthy()
  update(null)
  expect(screen.getByText('列表不可用')).toBeTruthy()
  update(Array.from({length:100},(_,id)=>({id,name:'容器'+id,failed:id<3})))
  fireEvent.click(screen.getByRole('button',{name:/再显示 32 项.*1 项异常/}))
  expect(screen.getAllByRole('listitem')).toHaveLength(34)
})

it('withholds commands on absent, ambiguous or unsafe identities, even when the duplicate is folded', () => {
  const {invoke,button,update} = setup()
  const confirm = vi.spyOn(window,'confirm').mockReturnValue(true)
  for (const id of ['', null, ' 1', 'id\n', 'id\u202e', 2.1, 1, '1', {}, 'x'.repeat(513)]) {
    update([{id,name:'服务'},{id:2,name:'其他'},{id:1,name:'隐藏'}])
    expect(button('服务').disabled).toBe(true)
    fireEvent.click(button('服务'))
  }
  expect(confirm).not.toHaveBeenCalled()
  expect(invoke).not.toHaveBeenCalled()
})

it('blocks previews, pending actions, stale or failed checks and expiry during confirmation', () => {
  vi.useFakeTimers()
  const {invoke,button,preview,update} = setup()
  const confirm = vi.spyOn(window,'confirm').mockImplementation(() => {
    vi.setSystemTime(Date.now()+2000)
    return true
  })
  for (const change of [
    () => update(items,preview),
    () => update(items,{},true),
    () => update(items,{},false,true),
    () => update(items,{runs:[{kind:'action',state:'queued',entryId:'restart',revision:preview.revision} as CardSnapshot['runs'][number]]}),
  ]) {
    change()
    expect(button('推理服务').disabled).toBe(true)
    fireEvent.click(button('推理服务'))
  }
  expect(confirm).not.toHaveBeenCalled()
  for (const patch of [{error:'失败'}, {stale:true}, {revision:42}]) {
    update(items,{checks:{list:{...preview.checks.list!,...patch}}})
    expect(screen.queryByRole('button')).toBeNull()
  }
  update(items,{checks:{list:{...preview.checks.list!,expiresAt:Date.now()+1000}}})
  fireEvent.click(button('推理服务'))
  expect(confirm).toHaveBeenCalledOnce()
  expect(invoke).not.toHaveBeenCalled()
})

it('requires an owned observation and a matching, single-input, invalidating action', () => {
  const doc = document()
  expect(()=>validateCollection(doc,'gpu',props)).not.toThrow()
  expect(()=>validateCollection(doc,'other',props)).toThrow()
  for (const path of ['/checks/list/value/', '/checks/list/value/constructor', '/checks/other/value/docker','/data/x']) {
    expect(()=>validateCollection(doc,'gpu',{...props,rows:{path}})).toThrow()
  }
  for (const patch of [{appId:'other'}, {invalidates:[]}, {input:{literal:{}}}, {
    input:{array:[{ref:'/input/container'}, {object:{extra:{ref:'/input/hidden'}}}]},
  }]) {
    expect(()=>validateCollection({...doc,actions:{restart:{...doc.actions.restart!,...patch}}},'gpu',props)).toThrow()
  }
  const {checkId, ...intent} = props
  for (const patch of [{limit:0},{limit:9},{key:'__proto__'},{rows:'a//b'}, {title:'nested/key'},
    {action:{...props.action,inputKey:'prototype'}},{action:{...props.action,confirm:'\u202e'}}]) {
    expect(collectionIntent.safeParse({...intent,rows:'containers',...patch}).success).toBe(false)
  }
})

it('compiles an actionable Docker roster into an observed A2UI component and one shared receipt', () => {
  const base = document()
  const {checkId, ...fields} = props
  const intent = {type:'containers', title:'容器', checkId, collection:{...fields, rows:'docker/containers'}}
  const surface = compileIntent({id:'main',appId:'gpu',order:0,intent},base)
  const doc = {...base,ui:{...base.ui,surfaces:[surface]}}
  const card = surface.components.find(item=>item.component==='Collection')!
  expect(card).toMatchObject(props)
  expect(surface.components.find(item=>item.component==='RunReceipt')?.actionIds).toEqual(['restart'])
  vi.useFakeTimers()
  const preview = previewSnapshot(doc,{name:'模拟',checks:{list:{
    health:'healthy',summary:'可用',value:{docker:{containers:items}},
  }}})
  const invoke = vi.fn()
  const view = (snapshot:CardSnapshot) => <AppSurface declaration={doc} surfaceId="main"
    host={{snapshot,busy:false,cancel:vi.fn(),invoke}}/>
  const {rerender} = render(view(preview))
  const restart = () => screen.getByRole('button',{name:'重启 推理服务'}) as HTMLButtonElement
  expect(restart().disabled).toBe(true)
  const snapshot = {...preview,checks:{list:{...preview.checks.list!,expiresAt:Date.now()+1500}},
    actions:{restart:{enabled:true}}}
  rerender(view(snapshot))
  vi.spyOn(window,'confirm').mockReturnValue(true)
  fireEvent.click(restart())
  expect(invoke).toHaveBeenCalledExactlyOnceWith('restart',{container:'svc-1'})
  act(()=>vi.advanceTimersByTime(1501))
  expect(screen.queryByRole('listitem')).toBeNull()
})
