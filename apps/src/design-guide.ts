/** The same examples drive model hints, validation tests and the browser gallery. */
import type {CardComponent} from './types.ts'
import {panelSchema} from './panel.ts'

export function automaticGuide() {
  const service = {type:'service',title:'推理服务',checkId:'runtime',
    actions:{start:'start',stop:'stop'},
    model:{current:'model',options:'models',action:'switchModel',inputKey:'model'}}
  return {
    mode:'auto',
    version:2,
    profiles:'service/inference 服务 · monitor/resources/storage 指标 · compare 多设备 · containers/network/queue 动态列表 · settings 参数 · task/jobs 任务。按实际能力组合。',
    use:'只写业务 intent，不写组件、布局或表单树。先 read。新建或改执行定义时提供完整文档，目标 surface 只写 id、appId、order、intent。其他卡片原样保留。只改一张已发布卡界面时直接用 EditSurface，不必复述全量文档。',
    edit:{kind:'EditSurface',machineId:'example-host',revision:2,surfaceId:'inference',intent:service,
      previews:[{name:'运行中',checks:{runtime:{health:'healthy',summary:'运行中',value:{model:'A',models:['A','B']}}}}]},
    rules:[
      'revision=当前+1。EditSurface 替换整张卡的 intent，保留其他卡片、检查、权限和命令；previews 可选，按场景名合并。',
      '字段写 check.value 内的相对路径，例如 cards/0/power。只能引用本应用已有检查和动作。没有真实检查或动作就省略对应功能，不能虚构。',
      '新增或重排 intent 省略 version 或写 2。service/inference 需要 checkId，按观测显示运行中、加载中、已停止、异常或未知。只有启停就只写 actions。固定配置可用短 subtitle，不冒充实测。activity:{progress:"percent",error:"reason"} 只在有实际字段时填写。',
      'metrics 标记最重要的 1–3 个 priority:"primary"，次要 secondary，低频 detail。由宿主选型、折叠和对齐。不要凑数或全标主项。',
      'fields 优先 type:"auto"，给 initial 和真实 min/max/step/options。编辑已有配置加 current 引用检查内实际值；缺值或过期禁提交。没有回读就不折叠默认值。',
      '动态列表 collection:{rows:"items",key:"id",title:"name",status:"state",warning:"alert"}；可选 action:{id:"restartOne",label:"重启",inputKey:"id"}。异常置顶，危险操作仍需确认。',
      'model 是可选的。current 为实际模型字段，options 为候选字段或字符串列表。切换动作必须读 /input/model（或 inputKey），invalidates 包含对应 checkId。服务只在运行时允许切换；只有启停能力时省略 model。',
      'actions 可选 start/stop/restart/apply/reset/run/cancel。apply、run 提交所有字段，其他传 {}。commands 可指定额外动作、字段及风险确认。回执自动生成。',
      '只留用于判断和操作的信息。不要写教程、发布记录和推测。用 declaration_json 验证，通过后再 propose。',
    ],
    examples:[
      service,
      {type:'monitor',title:'队列',checkId:'runtime',metrics:[{label:'排队',field:'queued'},{label:'速度',field:'rates',unit:'tok/s',trend:true}]},
      {type:'compare',title:'GPU',checkId:'gpu',groups:[0,1].map(i=>({title:'GPU '+i,warning:'cards/'+i+'/hot',
        metrics:[{label:'功耗',field:'cards/'+i+'/power',unit:'W',max:300,marker:'cards/'+i+'/limit',colorScale:'thermal'}]}))},
      {type:'settings',title:'并发',fields:[{type:'slider',key:'limit',label:'上限',min:1,max:32,step:1,initial:4}],actions:{apply:'apply'}},
      {type:'task',title:'日志',commands:[{action:'exportLog',label:'导出'}]},
    ],
    more:'各类型能组合字段。表格、参数联动、多检查和完整字段见 app-cards-authoring/references/automatic.md 或 topic=schema。',
  }
}
const read = (key: string) => ({path:'/checks/runtime/value/'+key})

export const monitorExample: CardComponent[] = [
  {id:'root',component:'Panel',title:'推理服务',checkId:'runtime',metrics:['speed','active','queue'],
    body:['memory'],details:['model'],detailsTitle:'运行模型'},
  {id:'speed',component:'Metric',label:'生成速度',value:read('speed'),unit:'tok/s'},
  {id:'active',component:'Metric',label:'处理中',value:read('active'),unit:'个'},
  {id:'queue',component:'Metric',label:'排队',value:read('queue'),unit:'个'},
  {id:'memory',component:'Progress',label:'显存',value:read('used'),max:read('capacity'),unit:'GiB'},
  {id:'model',component:'Text',text:read('model')},
]

export const settingsExample: CardComponent[] = [
  {id:'root',component:'Panel',title:'下载限速',checkId:'runtime',body:['current'],
    controls:['limit'],actions:['commit'],receipt:'result'},
  {id:'current',component:'Metric',label:'当前速率',value:read('rate'),unit:'MiB/s'},
  {id:'limit',component:'Slider',label:'速率上限',min:1,max:100,step:1,unit:'MiB/s',value:{path:'/form/limit'}},
  {id:'commit',component:'Button',variant:'primary',child:'commitLabel',
    action:{event:{name:'app.invoke',context:{actionId:'apply',input:{limit:{path:'/form/limit'}}}}}},
  {id:'commitLabel',component:'Text',text:'应用限速'},
  {id:'result',component:'RunReceipt',actionId:'apply'},
]

export function designGuide() {
  return {
    use:'新建用 Panel 作 root，保存时展开为 v1 组件。已有卡片局部改原树，保留其他应用。',
    copy:'默认零段说明。只留判断所需读数和常用操作；异常才给原因，风险不能省。删掉介绍、操作教程和制卡记录，不转存到详情或机器历史。',
    panelFields:Object.keys(panelSchema.shape),
    slots:[
      'title 必填；checkId 引用本应用已声明的检查，自动生成紧凑状态。没有检查就省略。',
      'metrics 放 1–6 个 Metric 的组件 id，首选 2–3 个。body 按顺序放任意组件 id；多设备对比用 Grid 内的 Card。',
      'controls 是输入组件或组合的 id，滑块按操作支持的粒度显式设 step。actions 只收 Button 组件 id，不是操作名；用一个 primary。receipt 是单个 RunReceipt 的 id。',
      'details 只放确有查询需求的组件 id，detailsTitle 可省略。每个组件都要接入树，不传空数组，不重复标题、状态和单位。',
    ],
    examples:[
      {purpose:'监视与诊断',components:monitorExample},
      {purpose:'确认当前值再设置',formInitial:{limit:30},components:settingsExample},
    ],
    validate:'示例是 surface 片段。替换真实字段、检查和动作，补 ui.previewScenarios；用 declaration_json 验证完整文档，designHints 中 warning 是提醒，reject 必须改后重验再 propose。'
  }
}
