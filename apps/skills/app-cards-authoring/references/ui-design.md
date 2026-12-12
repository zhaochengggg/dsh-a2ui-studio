# 定制卡片的交互设计

## 从任务选布局

app_cards_describe({topic:"design"}) 提供示例。Panel 只能作 surface 的 root，保存时展开成 v1 组件。旧卡仍支持自由布局，无需整页套 Card。

删掉一句话会影响判断、操作或安全吗？不会就删，不转移到“详情”。例如已有功耗条与设定线，不复述读数；排查降频时保留真实频率趋势，异常时再提示受影响的设备和原因。风险放在操作旁，结果交给回执。

| 用户要做的判断 | 第一眼 | 随手操作 | 低频信息 |
| --- | --- | --- | --- |
| 吞吐变慢了吗 | 标题与紧凑健康状态；当前吞吐、在途、排队并列 | 有明确需求才给并发草稿和应用 | 模型路径、上下文配置 |
| 哪台设备更吃紧 | 同排设备用 Grid，每台 Card 内各指标同序、同单位；危险才整卡告警 | 同步开关、各自滑块、应用与恢复 | 采样或降频细节 |
| 服务能用吗 | 业务就绪为主，进程状态为辅。没有量纲就不用 Metric | 主操作一个，危险动作明确命名、保留确认 | 日志和版本 |
| 下载要多久 | Progress 报进度，速度 / 剩余时间为辅 | 暂停、继续按实际状态切换，不放两个都不可用的按钮 | 文件路径和失败详情 |

Panel 的 metrics、body、controls、actions、details 填**组件 ID 数组**，receipt 填单个 RunReceipt ID。至少用一项，不传空数组或重复引用。title 只写应用名，checkId 指向本应用检查，不重复 Text、Status。metrics 放 1–6 个 Metric，actions 指向 Button 而非操作名。避开 panel- 前缀。表单、按钮输入和回执仍须显式绑定。

**自检**：按 designHints 的 surface、component 定位。severity 为 warning 时权衡取舍；reject 必须修正并重验，不靠拆句、改放折叠或删风险提示过审。

## 组件

- Row / Column / Grid(columns:1..6)：自由布局，Grid 按可用宽度折行，Metric 组可变为紧凑读数。
- Metric(label,value,unit?,hint?)：快照指标，缺值显示破折号。
- Sparkline(label,values,unit?)：真实采样序列，最多 512 点。运行时不伪造或累积历史，数据源需提供序列。
- Progress(label,value,max?)：进度，未知值明确提示缺少观测或有效量程。
- Status(checkId)：宿主证据的健康、时间和过期状态。
- Table(columns:[{title,key}],rows)：结构化列表。
- NumberField / Slider(label,value,min,max,step?,unit?)：数值草稿，写数值而不是字符串。
- TextField：字符串，即使 variant=number 也沿用字符串语义；需要数字用 NumberField。
- ChoicePicker：字符串数组选择，单选也为单元素数组。CheckBox 写布尔值。
- Button：variant 为 primary/default/borderless/danger，confirm 可给危险动作附加简短确认。
- Tabs / Disclosure：仅用于确有查阅需求的内容。RunReceipt(actionId) 显示动作结果，不代表健康。
- Link(label,url)：仅完整 HTTP(S)，新标签页打开；CodeBlock 为纯文本，不执行 HTML/JS。

共同 visible 支持字面量、路径和函数，Status/RunReceipt 也适用；隐藏不是授权机制。accessibility.label 给图标等提供可访问名称。组件引用必须存在，根 id 必须为 root。

## 实际形态与密度

按钮、焦点、状态色沿用宿主共用 UI；不重复顶栏刷新按钮、不覆盖全局 input/button 样式、不用文字模拟图标。

| 组件 | 实际布局与选择依据 |
| --- | --- |
| Row | 按内容宽横排并换行，不自动等宽铺满；适合按钮组、短标签。 |
| Grid | 等分可用宽度，根据当前容器自动降列；适合并列设备卡。 |
| Metric | 标签、较大读数、可选提示；不是紧凑的一行文字。 |
| Status | 默认 compact：一行状态，悬停或点击查看 summary/时间；variant:detailed 常驻展开说明与时间。未知、异常、过期仍显示状态，不再重复放 summary。 |
| telemetry.v1.Gauge / Progress | 共用布局：名称左、右侧「当前值 / 最大值 单位」、下方 6px 条；没有下方刻度或量程按钮。marker 保留条上标线，悬停可看设定值。variant 仅控制间距，min、marker、colorScale 不切换排版。缺值/过期明确提示，不显示健康颜色。Progress 默认中性色，Gauge 默认连续热色；按指标含义选择。单位用 unit，不要再写入 label。 |
| CheckBox | 勾选框紧邻文本，长标签换行留在文字列；错误另起一行。 |
| RunReceipt | 默认空闲不占位，empty:label 显示“暂无运行”。actionId 或 actionIds 二选一；多动作汇总显示最新动作及名称，恢复操作也可追溯。 |

行数随内容和宽度变化。面板样式不得跨越 data-machine-detail-card 插槽边界控制应用控件。

## 有数据的安全预览

声明 ui.previewScenarios（最多 8 项），每项为 name、checks 和可选 runs。checks 用已有 checkId，值为 {value,health,summary,stale?}；runs 用 {actionId,state,value?}。不要放密码或密钥。例：

```json
{"name":"热降频","checks":{"metrics":{"value":{"power":230},"health":"unhealthy","summary":"GPU 1 热降频"}},"runs":[{"actionId":"apply","state":"failed","value":{"message":"模拟失败"}}]}
```

metrics/apply 必须对应声明，value 结构要匹配绑定路径。propose 后在真实机器面板选草稿和“预览场景”，检查正常、异常、过期、空数据、执行结果；输入仍可试，执行和取消均禁止。模拟数据不会写入观测/回执，也不会被已发布界面当作当前事实。

真实面板检查窄屏折行、亮暗主题及控件对齐。隔离测试或手绘 HTML 不算宿主验收；无法预览时说明。

## 数据与草稿

/data 是静态数据，不是当前状态。/checks/<id>/value 为 evaluate 返回对象，保留 health、summary 并附加 UI 字段。/form 来自 surface.formInitial，是尚未提交的草稿；/local 为临时交互数据。观测更新不应重建表单。

显示“当前值”和“拟设置值”，不要在滑块 onChange 时执行变更。复杂双向初始化尚不支持时明确限制或扩展运行时，不用前端 JS 绕过绑定。

调节控件片段（仍需完整有效声明）：

```json
[
 {"id":"root","component":"Column","children":["current","target","apply","receipt"]},
 {"id":"current","component":"Metric","label":"当前并发数","value":{"path":"/checks/settings/value/concurrency"}},
 {"id":"target","component":"Slider","label":"拟设置并发数","value":{"path":"/form/concurrency"},"min":1,"max":16,"step":1},
 {"id":"apply","component":"Button","variant":"primary","child":"applyLabel","action":{"event":{"name":"app.invoke","context":{"actionId":"applySettings","input":{"path":"/form"}}}}},
 {"id":"applyLabel","component":"Text","text":"应用设置"},
 {"id":"receipt","component":"RunReceipt","actionId":"applySettings"}
]
```

formInitial 为 {"concurrency":4}，inputSchema 中为 number/integer。argv 仅接受字符串，需要数值时可用固定程序读取 JSON stdin，或用 transform/flow 显式转换，不依赖隐式转换。

## 按应用设计（不是固定模板）

- 推理服务：模型、队列、显存、吞吐、拟设置参数与生效值、按需加载卸载；不擅自 GPU 压测。
- 代理：延迟、连通、路由、节点选择；不默认打开公网管理端口。
- 下载器：任务表、速度、进度、暂停继续、限速；取消任务与删除文件分开。
- 系统服务：进程状态与业务就绪分开，必要启停、最近日志、回执。

修改时对照旧功能清单。自动刷新、键盘、焦点、折叠、标签页、拖动尺寸、@引用、入口对齐都可能是用户依赖。插件只贡献机器详情区域，不修改机器面板和聊天输入。
