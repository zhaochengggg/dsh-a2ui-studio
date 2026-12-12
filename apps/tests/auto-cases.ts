/** Synthetic observations and intents. No credentials, endpoints or executable operations. */
import type { JsonValue } from '../src/types.ts'

interface Example {
  intent: { type: string; title: string; [key: string]: unknown }
  value?: Record<string, JsonValue>
  catalogue?: {model: string; models: string[]}
  summary?: string
  health?: 'healthy' | 'unknown' | 'unhealthy'
  stale?: boolean
  missing?: boolean
}

// A service with just start/stop must not magically gain a model picker.
const strata = {
  type: 'service', title: 'Strata', subtitle: 'Qwen4 UD-IQ4_NL', checkId: 'runtime',
  actions: { start: 'start', stop: 'stop' },
}
const activity = { progress: 'percent', error: 'reason' }
const inference = {
  type: 'inference', title: '推理服务', checkId: 'runtime', actions: strata.actions,
  model: { current: 'model', options: 'models', action: 'switch' },
}
const model = 'inference-lab/Model-27B-Instruct-Long-Context-Preview-v2-Q5_K_L/weights-0001-of-0003.gguf'
const models = [model, ...Array.from({ length: 24 }, (_, i) => 'checkpoint-' + (1000 + i))]
// The model catalogue may stay fresh and report the previous model while the
// independent service check changes to loading, stopped, failed or stale.
const splitInference = { ...inference, model: { ...inference.model, checkId:'catalogue' } }
const gpu = {
  type: 'compare', title: 'GPU 监控与功耗', checkId: 'runtime',
  groups: [0, 1].map(i => ({
    title: 'GPU ' + i, warning: 'cards/' + i + '/throttled',
    metrics: [
      { label: '温度', field: 'cards/' + i + '/temp', unit: '°C', max: 90, colorScale: 'thermal' },
      { label: '功耗', field: 'cards/' + i + '/power', unit: 'W', max: 300, marker: 'cards/' + i + '/limit', colorScale: 'thermal' },
      { label: '频率', field: 'cards/' + i + '/clock', unit: 'MHz', max: 1530 },
    ],
  })),
  fields: [
    { type: 'checkbox', key: 'sync', label: '同步设置两卡', initial: true },
    { type: 'slider', key: 'p0', label: 'GPU 0', sharedLabel: '两卡', min: 150, max: 300, step: 5, initial: 220, unit: 'W' },
    { type: 'slider', key: 'p1', label: 'GPU 1', min: 150, max: 300, step: 5, initial: 220, unit: 'W',
      when: { key: 'sync', equals: false }, otherwiseFrom: 'p0' },
  ],
  actions: { apply: 'apply', reset: 'reset' },
}
const collection = {
  rows: 'items', key: 'id', title: 'name', subtitle: 'info', status: 'state', warning: 'alert', limit: 3,
}
const containers = {
  type: 'containers', title: '应用容器', checkId: 'runtime',
  collection: { ...collection, action: { id: 'restartOne', label: '重启', inputKey: 'id' } },
}
const items = ['proxy', 'cache', 'metrics', 'model-registry', 'worker-7', 'database'].map((name, i) => ({
  id: 'container-' + (10 + i), name,
  info: i === 4 ? '过去 15 分钟退出 3 次' : '运行 7 天', state: i === 4 ? '异常' : '运行中', alert: i === 4,
}))
const volumeLabels = ['可用', '写入', '读取', '写延迟', '读延迟', '队列深度', '写入操作', '读取操作', '快照', '文件数', '挂载数量', '累计写入']
const volumeUnits = ['GiB', 'MiB/s', 'MiB/s', 'ms', 'ms', '', 'IOPS', 'IOPS', '', '', '', 'TiB']
const volumes = [128, 820, 684, 1.7, 0.75, 2, 317, 901, 6, 38102, 4, 31]

export const examples: Record<string, Example> = {
  'strata-stopped': { intent: strata, summary: '已停止', health: 'unknown' },
  'strata-running': { intent: strata, summary: '运行中' },
  'strata-loading': { intent: { ...strata, activity }, summary: '加载中', health: 'unknown', value: { percent: 63 } },
  'strata-failed': { intent: { ...strata, activity }, summary: '异常', health: 'unhealthy', value: { reason: '显存不足，模型加载失败' } },
  'strata-missing': { intent: strata, missing: true },
  'inference-models': { intent: splitInference, summary: '运行中', catalogue: { model, models } },
  'inference-expired': { intent: inference, summary: '运行中', value: { model, models }, stale: true },
  'inference-loading': {
    intent: { ...splitInference, activity }, summary: '加载中', health: 'unknown',
    value: { percent: 24 }, catalogue: { model, models },
  },
  'inference-stopped': { intent: inference, summary: '已停止', health: 'unknown', value: { model, models } },
  'inference-failed': {
    intent: { type: 'inference', title: '推理服务', checkId: 'runtime', activity,
      commands: [{ action: 'retry', label: '重试', phase: 'failed' }] },
    summary: '异常', health: 'unhealthy', value: { reason: '权重文件缺失' },
  },
  'gpu-throttle': {
    intent: gpu, health: 'unhealthy', summary: '一张卡降频',
    value: { cards: [
      { temp: 67, power: 226, limit: 220, clock: 1530, throttled: false },
      { temp: 88, power: 154, limit: 220, clock: 502, throttled: true },
    ] },
  },
  'resources': {
    intent: { type: 'resources', title: '主机资源', checkId: 'runtime',
      metrics: [
        { label: 'CPU', field: 'cpu', max: 100, unit: '%' },
        { label: '内存', field: 'used', max: 'total', unit: 'GiB' },
        { label: '显存', field: 'vram', max: 32, unit: 'GiB' },
      ] },
    value: { cpu: 7, used: 47, total: 128, vram: 31 },
  },
  'cluster': {
    intent: { type: 'compare', title: '集群负载', checkId: 'runtime',
      groups: Array.from({length: 6}, (_, i) => ({
        title: 'Node ' + i, warning: 'nodes/' + i + '/hot',
        metrics: [{label:'CPU', field: 'nodes/' + i + '/cpu', unit: '%', max: 100, colorScale: 'thermal'}],
      })) },
    summary: '节点过载', health: 'unhealthy',
    value: { nodes: [23, 7, 32, 19, 28, 98].map(cpu => ({ cpu, hot: cpu > 90 })) },
  },
  'storage': {
    intent: { type: 'storage', title: '模型存储池', checkId: 'runtime',
      metrics: volumeLabels.map((label, i) => ({
        label, field: 'readings/' + i, ...(volumeUnits[i] && { unit: volumeUnits[i] }),
        priority: i < 2 ? 'primary' : i === 11 ? 'detail' : 'secondary',
      })) },
    value: { readings: volumes },
  },
  'network': {
    intent: { type: 'network', title: '网络流量', checkId: 'runtime',
      metrics: [
        { label: '下行', field: 'rx', unit: 'Mbps', priority: 'primary' },
        { label: '上行', field: 'tx', unit: 'Mbps', priority: 'primary' },
        { label: '延迟', field: 'rtt', unit: 'ms', trend: true },
        { label: '丢包', field: 'loss', unit: '%' },
        { label: '接收总量', field: 'rxBytes', unit: 'GiB', priority: 'detail' },
        { label: '发送总量', field: 'txBytes', unit: 'GiB', priority: 'detail' },
      ] },
    value: { rx: 916, tx: 33, rtt: [19, 18, 22, 21, 96, 18, 19, 19, 23], loss: 0, rxBytes: 381, txBytes: 14 },
  },
  'containers': { intent: containers, value: { items }, health: 'unhealthy', summary: '一项异常' },
  'containers-expired': { intent: containers, value: { items }, stale: true },
  'queue': {
    intent: { type: 'queue', title: '下载队列', checkId: 'runtime', collection },
    value: { items: [
      { id: 'a', name: 'vision-encoder-fp16.gguf', info: '4.1 / 6.2 GiB', state: '下载中', alert: false },
      { id: 'b', name: model, info: '等待可用连接', state: '排队', alert: false },
    ] },
  },
  'settings': {
    intent: { type: 'settings', title: '推理参数', checkId: 'runtime',
      fields: [
        { type: 'auto', key: 'policy', label: '预设', current: 'policy', initial: '均衡', options: ['均衡', '低延迟', '高吞吐'] },
        { type: 'auto', key: 'concurrency', label: '并发', current: 'slots', min: 1, max: 12, step: 1, initial: 4 },
        { type: 'auto', key: 'cache', label: '缓存前缀', initial: true },
        { type: 'auto', key: 'name', label: '别名', initial: 'local' },
        { type: 'auto', key: 'context', label: '上下文', current: 'context', initial: 32768 },
        { type: 'auto', key: 'batch', label: '批量大小', current: 'batch', initial: 1024 },
        { type: 'auto', key: 'threads', label: '线程数', current: 'threads', initial: 8 },
        { type: 'auto', key: 'memory', label: '内存映射', current: 'mmap', initial: true },
      ], actions: { apply: 'apply' } },
    value: {policy:'高吞吐',slots:6,context:49152,batch:512,threads:12,mmap:false},
  },
  'settings-static': {
    intent: { type: 'settings', title:'备份策略', actions:{apply:'apply'}, fields:[
      {type:'auto',key:'days',label:'保留天数',initial:7},
      {type:'auto',key:'hour',label:'开始小时',initial:2,min:0,max:23,step:1},
      {type:'auto',key:'copies',label:'副本',initial:2},
      {type:'auto',key:'encrypt',label:'加密备份',initial:true},
      {type:'auto',key:'dedup',label:'去重',initial:true},
      {type:'auto',key:'compress',label:'启用压缩',initial:false},
      {type:'auto',key:'verify',label:'完成后验证',initial:true},
    ] },
  },
  'jobs': {
    intent: { type: 'jobs', title: '转码任务', checkId: 'runtime', actions: { cancel: 'cancel' },
      table: { rows: 'jobs', columns: [{ key: 'name', title: '文件' }, { key: 'progress', title: '进度' }, { key: 'speed', title: '速度' }] } },
    value: { jobs: [92, 81, 65, 34, 18, 12, 8].map((progress, i) =>
      ({ name: 'clip-0' + (i+1) + '.mkv', progress: progress + '%', speed: (1.9 + i / 10).toFixed(1) + '×' })) },
  },
  'task': {
    intent: { type: 'task', title: '离线评测',
      fields: [{ type: 'number', key: 'samples', label: '样本数', min: 1, max: 200, initial: 20 }],
      actions: { run: 'run', cancel: 'cancel' } },
  },
  'monitor': {
    intent: { type: 'monitor', title: '吞吐监控', checkId: 'runtime', metrics: [
      { label: '生成速度', field: 'rate', unit: 'tok/s' }, { label: '排队', field: 'queued' },
      { label: '最近一分钟', field: 'history', trend: true, unit: 'tok/s' },
    ] },
    value: { rate: 78.3, queued: 0, history: [76, 71, 67, 72, 73, 80, 79, 78.3] },
  },
  'table-corrupt': {
    intent: { type:'jobs', title:'构建队列', checkId:'runtime', actions:{cancel:'cancel'},
      metrics:[{label:'执行中',field:'active'}],
      table:{rows:'jobs',columns:[{key:'name',title:'任务'},{key:'state',title:'状态'}]} },
    value: { active:2, jobs:[{name:'build-1',state:'运行中'},null,'invalid-row'] },
  },
  'sparkline-corrupt': {
    intent: { type:'monitor', title:'请求延时', checkId:'runtime', actions:{run:'run'},
      metrics:[{label:'已处理',field:'requests'},{label:'延时',field:'samples',unit:'ms',trend:true}] },
    value: { requests:12034, samples:[16,28,null,'timeout',31] },
  },
}
