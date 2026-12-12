// @vitest-environment jsdom
import {act, cleanup, fireEvent, render, screen} from '@testing-library/react'
import {afterEach, expect, it, vi} from 'vitest'
import {AppSurface} from '../src/client/renderer.tsx'
import {compileIntent} from '../src/auto-design.ts'
import {previewSnapshot} from '../src/preview.ts'
import type {CardComponent, CardDeclaration, CardSnapshot, CheckObservation} from '../src/types.ts'
import {validateUi} from '../src/ui-catalog.ts'
import {interactionFixture, path} from './interaction-fixture.ts'

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers() })

const picker: CardComponent = {
  id:'switch', component:'ModelSwitch', checkId:'runtime', current:path('/checks/runtime/value/current'),
  options:path('/checks/runtime/value/options'), actionId:'apply', inputKey:'model', confirm:'正在处理的请求将中断。',
}

function fixture(patch:Partial<CardComponent> = {}): CardDeclaration {
  const base = interactionFixture()
  const buttons = ['start','stop','restart']
  return {...base,
    checks:{runtime:{appId:'gpu', label:'状态', operation:'probe', input:{literal:{}},
      evaluate:{language:'jsonata', source:'{}'}, freshForMs:1000}},
    actions:{...Object.fromEntries(buttons.map(id => [id,{...base.actions.apply!,label:id}])),
      apply:{...base.actions.apply!,input:{object:{id:{ref:'/input/model'}}}, invalidates:['runtime']}},
    ui:{...base.ui,surfaces:[{...base.ui.surfaces[0]!,components:[
      {id:'root', component:'Column', children:['status',...buttons,'switch']},
      {id:'status', component:'Status', checkId:'runtime', variant:'service'},
      ...buttons.flatMap(id => [
        {id,component:'Button',lifecycle:id,requiresFresh:'runtime',child:id+'-label',
          action:{event:{name:'app.invoke',context:{actionId:id,input:{literal:{}}}}}},
        {id:id+'-label',component:'Text',text:id},
      ]),
      {...picker,...patch},
    ]}]},
  }
}
const models = {current:'Qwen-A',options:['Qwen-A','Qwen-B','Qwen-C','Qwen-C']}

function setup(declaration=fixture()) {
  const invoke = vi.fn()
  const snap = previewSnapshot(declaration,{name:'服务',checks:{runtime:{value:models,health:'healthy',summary:'运行中'}}})
  const initial = {...snap,actions:Object.fromEntries(Object.keys(snap.actions).map(key=>[key,{enabled:true}]))}
  const view = (snapshot:CardSnapshot,busy = false) => <AppSurface declaration={declaration} surfaceId="main"
    host={{snapshot,busy,invoke,cancel:vi.fn()}}/>
  const {rerender} = render(view(initial))
  const update = (check:Partial<CheckObservation>|null = {}, overrides:Partial<CardSnapshot>={}, busy=false) =>
    rerender(view({...initial, checks:check ? {runtime:{...initial.checks.runtime!, ...check}} : {},...overrides},busy))
  const select = () => screen.getByRole('combobox') as HTMLSelectElement
  const choose = (value='Qwen-B') => fireEvent.change(select(), {target:{value}})
  const commit = () => screen.getByRole('button',{name:'切换'}) as HTMLButtonElement
  return {update,select,choose,commit,invoke}
}

it('commits only after confirmation and waits for a fresh observation to claim a changed model', () => {
  const {update,select,choose,commit,invoke} = setup()
  const confirm = vi.spyOn(window,'confirm').mockReturnValue(false)
  expect([...select().options].map(o=>o.value)).toEqual(['','Qwen-B','Qwen-C'])
  expect(commit().disabled).toBe(true)
  choose()
  update({value:{...models,options:['Qwen-C','Qwen-B']}})
  expect(select().value).toBe('Qwen-B')
  expect(screen.getByText('Qwen-A')).toBeTruthy()
  fireEvent.click(commit())
  expect(invoke).not.toHaveBeenCalled()
  expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/Qwen-B.*\n.*中断/))
  confirm.mockReturnValue(true)
  fireEvent.click(commit())
  fireEvent.click(commit())
  expect(invoke).toHaveBeenCalledExactlyOnceWith('apply',{model:'Qwen-B'})
  expect(screen.getByText('Qwen-A')).toBeTruthy()
  update({value:{...models,current:'Qwen-B'}})
  expect(screen.getByText('Qwen-B').tagName).toBe('BDI')
  expect(commit().disabled).toBe(true)
})

it('accepts static options and rejects expired evidence while confirming', () => {
  const {update,commit,choose,invoke} = setup(fixture({options:['Qwen-A','Qwen-B']}))
  vi.useFakeTimers()
  update({expiresAt:Date.now()+1000})
  choose()
  vi.spyOn(window,'confirm').mockImplementation(() => {vi.setSystemTime(Date.now()+1200);return true})
  fireEvent.click(commit())
  expect(invoke).not.toHaveBeenCalled()
})

it('invalidates removed selections, blocks preview, pending, unavailable, stale and malformed inputs', () => {
  const {update,select,commit,choose,invoke} = setup()
  vi.spyOn(window,'confirm').mockReturnValue(true)
  choose()
  update({value:{...models,options:['Qwen-C']}})
  update()
  expect(select().value).toBe('')
  choose()
  for (const renderBlocked of [
    () => update({}, {}, true),
    () => update({}, {actions:{apply:{enabled:false,reason:'模拟预览'}}}),
    () => update({stale:true}),
    () => update({revision:0}),
    () => update({error:'offline'}),
    () => update(null),
    () => update({value:{options:models.options}}),
    () => update({value:{current:'Qwen-A',options:['Qwen-B\n伪造提示']}}),
    () => update({value:{current:'Qwen-A',options:'not an array'}}),
  ]) {
    renderBlocked()
    expect(select().disabled).toBe(true)
    expect(commit().disabled).toBe(true)
    fireEvent.click(commit())
  }
  expect(invoke).not.toHaveBeenCalled()
})

it('renders lifecycle from trusted evidence, not arbitrary check output or health alone', () => {
  const {update} = setup()
  const expectState=(label:string,actions:string[])=>{
    expect(screen.getByRole('status').textContent).toBe(label)
    expect(screen.getAllByRole('button').map(b=>b.textContent)).toEqual([...actions,'切换'])
  }
  expectState('运行中',['stop','restart'])
  update({health:'unknown',summary:'加载中'}); expectState('加载中',['stop'])
  update({health:'unknown',summary:'已停止'}); expectState('已停止',['start'])
  update({health:'unhealthy',summary:'已停止'}); expectState('异常',['start'])
  update({health:'unknown',summary:'乱写的报告'.repeat(30)}); expectState('状态未知',[])
  update({stale:true}); expectState('观测已过期',[])
  expect(screen.getByText('—').title).toBe('观测已过期')
  update({error:'error'}); expectState('观测失败',[])
  update(null); expectState('暂无观测',[])
})

it('expires status, lifecycle controls and switch without a later refresh', () => {
  vi.useFakeTimers()
  const {update,choose,commit} = setup()
  update({expiresAt:Date.now()+1000})
  choose()
  expect(commit().disabled).toBe(false)
  act(()=>vi.advanceTimersByTime(1010))
  expect(screen.getByRole('status').textContent).toBe('观测已过期')
  expect(screen.queryByText('stop')).toBeNull()
  expect(commit().disabled).toBe(true)
})

it('compiles a complete service with independent confirmation, evidence and action payloads', async () => {
  const doc = fixture()
  const surface = compileIntent({id:'main',appId:'gpu',order:0,intent:{
    type:'service',title:'Strata',checkId:'runtime',
    actions:{start:'start',stop:'stop',restart:'restart'},
    model:{current:'current',options:'options',action:'apply'},
  }},doc)
  const {commit,choose,invoke,update} = setup({...doc,ui:{...doc.ui,surfaces:[surface]}})
  const ask = vi.spyOn(window,'confirm').mockReturnValue(true)
  const stop = screen.getByRole('button',{name:'停止'})
  fireEvent.click(stop)
  await act(async()=>{await Promise.resolve()})
  expect(ask).toHaveBeenCalledWith(expect.stringContaining('中断'))
  expect(invoke).toHaveBeenLastCalledWith('stop',{})
  choose()
  fireEvent.click(commit())
  expect(ask).toHaveBeenLastCalledWith(expect.stringContaining('Qwen-B'))
  expect(invoke).toHaveBeenLastCalledWith('apply',{model:'Qwen-B'})
  update({health:'unhealthy',summary:'已停止'})
  fireEvent.click(screen.getByRole('button',{name:'启动'}))
  await act(async()=>{await Promise.resolve()})
  expect(invoke).toHaveBeenLastCalledWith('start',{})
  expect(invoke).toHaveBeenCalledTimes(3)
})

it.each([{current:path('/form/value')},{options:path('/checks/other/value/model')},{checkId:'missing'},
  {options:['abc\nxyz']},{inputKey:'__proto__'},{inputKey:'constructor'},{actionId:'missing'},{actionId:'stop'}])(
  'rejects unsafe, unbound and unverified switch definitions %j',patch=>expect(()=>validateUi(fixture(patch))).toThrow())

it('requires a matching observation for lifecycle buttons and switch invalidation', () => {
  const d = fixture()
  expect(()=>validateUi({...d,checks:{runtime:{...d.checks.runtime!,appId:'other'}}})).toThrow()
  expect(()=>validateUi({...d,actions:{...d.actions,apply:{...d.actions.apply!,invalidates:[]}}})).toThrow()
  const button = d.ui.surfaces[0]!.components.find(c=>c.id==='start') as Record<string,unknown>
  delete button.requiresFresh
  expect(()=>validateUi(d)).toThrow(/requiresFresh/)
})

it('checks every input path of the switch action, including nested siblings of a valid reference', () => {
  const d = fixture()
  const validate = (input: CardDeclaration['actions'][string]['input']) =>
    validateUi({...d,data:{gpu:0},actions:{...d.actions,apply:{...d.actions.apply!,input}}})
  expect(()=>validate({object:{model:{ref:'/input/model'},gpu:{ref:'/input/gpu'}}})).toThrow(/supplies only/)
  expect(()=>validate({array:[{ref:'/input'},{object:{other:{ref:'/input/model/name'}}}]})).toThrow(/supplies only/)
  expect(()=>validate({object:{gpu:{ref:'/data/gpu'},other:{literal:1}}})).toThrow(/consuming/)
  expect(()=>validate({object:{model:{ref:'/input/model'},gpu:{ref:'/data/gpu'},other:{literal:1}}})).not.toThrow()
  expect(()=>validate({ref:'/input'})).not.toThrow()
})
