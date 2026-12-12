# 自动设计

先 read。只改一张已发布卡时，下面的对象直接序列化成 declaration_json 给 describe 和 propose。revision 是当前 + 1。intent 替换整张卡的意图，保留仍有用的内容。previews 可省略；按名称合并本应用的模拟数据，其他应用原样保留。

~~~json
{
  "kind":"EditSurface","machineId":"example-host","revision":2,"surfaceId":"inference",
  "intent":{
    "type":"service","title":"推理服务","checkId":"runtime",
    "actions":{"start":"start","stop":"stop"},
    "model":{"current":"model","options":"models","action":"switchModel"}
  },
  "previews":[{"name":"运行中","checks":{"runtime":{"health":"healthy","summary":"运行中","value":{"model":"A","models":["A","B"]}}}}]
}
~~~

新增应用或需要新操作时用完整文档，目标 surface 写 {id,appId,order,intent}，不填 components、formInitial，其他卡片照抄。工具发布流程与授权不变。不能自动切换到自由模式。

## 数据和操作

- 新卡或重排用 version:2（默认），不要改动其他卡的 version。按任务选 type：service / inference 看启停，monitor / resources / storage 看指标，compare 对比，containers / network / queue 看动态列表，settings 调参，task / jobs 执行。类型给出展示预算，各类字段可组合。title 用短名称。subtitle 只写必要的固定配置，不能冒充实测状态。不填教程、历史、版本或分析段落。
- 先选出当前最值得看的 1–3 个指标（priority: "primary"）。次要用 "secondary"，仅排障才用的用 "detail"。不需要的信息删除，不整体塞进折叠。宿主根据条形、读数和趋势所占空间自动挑选；告警组即使在首屏之外也会出现。
- 服务只按真实能力声明。只有启停时不要填 model。service / inference 的切换器只在运行时可用。可选 activity: {"progress":"percent","error":"reason"} 分别用 0–100 的实测进度和简短故障原因，正常时不占位置。commands[].phase 可限定 running / failed / stopped / loading，例如仅故障时出现重试。仍要设置操作自身的可用条件。
- 表单优先 type: "auto"。initial 为布尔生成勾选、数值根据范围与精度选滑块或数字、字符串配 options 生成选择控件，长列表可搜索。编辑已有参数时给 current，例如 {"type":"auto","key":"limit","label":"并发","initial":4,"current":"config/limit","min":1,"max":32,"step":1}。current 从本应用 checkId 的 value 回填；刷新保留未提交修改，缺失、过期或超范围时禁止提交。没有回读的默认值不能假装是实测值。参数过多应按操作分组。
- 同类资源增减用 collection，例如 {"rows":"items","key":"id","title":"name","subtitle":"info","status":"state","warning":"alert","limit":4,"action":{"id":"restartOne","inputKey":"id","label":"重启"}}。行标识必须唯一，非空字符串或安全整数；warning 绑定布尔。行操作可省略，若有则只传一个标识，必须失效本检查，服务端验证资源归属及允许值，不拼接命令。表格仍用 table。
- checkId 指本应用检查。字段写相对其 value 的路径，如 cards/0/temp，不加 /checks 前缀。service 需要检查，summary 用运行中、加载中、已停止、状态未知；health=unhealthy 表示异常，不把单纯停止当成故障。未观测、过期及检查错误由宿主处理。
- model 可选。current 是实测当前模型字段，options 是选项字段（字符串数组）或确认过的固定 ID 数组；可指定独立 checkId。action 引用本应用的切换操作，inputKey 默认 model，绑定 /input/model 或 /input，invalidates 必须包括该检查。后端也须验证允许的模型 ID（例如 inputSchema enum 或管理 API），不能将用户输入拼接为命令。必要时 confirm 补一句真实影响。没有切换操作时不声明 model。切换完成后看实测回读。
- actions 只填有真实支持的项。start、stop、restart 根据服务状态出现；reset、cancel 和启停均不带参数。apply、run 提交全部表单字段。其他操作用 commands:[{action,label,fields?,danger?,confirm?}]，fields 为要提交的键名列表，默认不提交参数。

## 常用组合

- metrics:[{field,label,unit?}]。填 max 得到进度条，min、max、marker 支持数值或相对路径。功耗 max 用物理上限，设定值用 marker。colorScale 可用 thermal 或 reverse-thermal，colorMin、colorMax 单独指定色域。trend:true 仅用于实际数值序列。表格用 table:{rows:"jobs",columns:[{key:"id",title:"任务"}]}。
- compare 至少两组 groups:[{title,metrics,warning?,checkId?},…]。warning 绑定布尔字段。单项指标也可指定 checkId。
- fields 逐项提供 key、label、type、initial。checkbox 为布尔、number 为数字、slider 需 min/max/step，均可标 unit；text 可 required，choice 给 options 字符串数组和一个字符串初值。initial 是输入草稿，不是实测值。关联开关时，隐藏字段的实际提交值明确来自另一个字段。例如：

~~~json
[
  {"type":"checkbox","key":"sync","label":"同步设置两卡","initial":true},
  {"type":"slider","key":"p0","label":"GPU 0","sharedLabel":"两卡","initial":200,"min":150,"max":300,"step":5,"unit":"W"},
  {"type":"slider","key":"p1","label":"GPU 1","initial":200,"min":150,"max":300,"step":5,"unit":"W","when":{"key":"sync","equals":false},"otherwiseFrom":"p0"}
]
~~~

使用应用真实范围，不能照抄示例限值。没有合适表达时指出具体缺少什么，让用户决定是否使用自由设计。
