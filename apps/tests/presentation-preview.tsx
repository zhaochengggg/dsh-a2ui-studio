import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { AppCards } from '../src/client/AppCards.tsx';
import { mountStudioStyles } from '../../shared/styles.ts';
import { previewSnapshot } from '../src/preview.ts';
import { interactionFixture } from './interaction-fixture.ts';
import { expandPanels } from '../src/panel.ts';
import { monitorExample, settingsExample } from '../src/design-guide.ts';
mountStudioStyles();
let d: any = interactionFixture();
d.checks.metrics = {
  appId: 'gpu',
  label: 'GPU',
  operation: 'probe',
  input: { literal: {} },
  evaluate: { language: 'jsonata', source: '{}' },
  freshForMs: 10000,
};
const f = (gpu: number, key: string) => ({ path: `/checks/metrics/value/gpus/${gpu}/${key}` });
const original = d.ui.surfaces[0].components;
d.ui.surfaces[0].components = [
  {
    id: 'root',
    component: 'Column',
    children: ['status', 'cards', 'sync', 'shared', 'separate', 'apply', 'receipt'],
  },
  { id: 'status', component: 'Status', checkId: 'metrics' },
  { id: 'cards', component: 'Grid', columns: 2, children: ['c0', 'c1'] },
  ...[0, 1].flatMap((i) => [
    { id: 'c' + i, component: 'Card', child: 'col' + i, warning: f(i, 'warning'), warningText: '热降频' },
    { id: 'col' + i, component: 'Column', children: ['title' + i, 'temp' + i, 'power' + i] },
    { id: 'title' + i, component: 'Text', text: 'GPU ' + i, variant: 'h4' },
    {
      id: 'temp' + i,
      component: 'telemetry.v1.Gauge',
      colorScale: 'thermal',
      label: '温度',
      value: f(i, 'temp'),
      max: 90,
      unit: '°C',
      variant: 'compact',
    },
    {
      id: 'power' + i,
      component: 'telemetry.v1.Gauge',
      colorScale: 'thermal',
      label: '功耗',
      value: f(i, 'power'),
      max: 300,
      marker: 200,
      unit: 'W',
      variant: 'compact',
    },
  ]),
  ...original
    .filter((c: any) => ['sync', 'shared', 'separate', 'gpu0', 'gpu1', 'apply', 'apply-label'].includes(c.id))
    .map((c: any) =>
      c.id === 'shared' ? { ...c, component: 'Slider', label: '两卡', unit: 'W', max: 300 } : c,
    ),
  { id: 'receipt', component: 'RunReceipt', actionId: 'apply' },
];
const scenario = (name: string, warning = false, stale = false) => ({
  name,
  checks: {
    metrics: {
      health: warning ? 'unhealthy' : 'healthy',
      summary: warning ? 'GPU 1 热降频' : '两卡正常',
      stale,
      value: {
        gpus: [
          { temp: 48, power: 170, warning: false },
          { temp: warning ? 86 : 50, power: 195, warning },
        ],
      },
    },
  },
  ...(warning
    ? { runs: [{ actionId: 'apply', state: 'failed', value: { message: '模拟失败，不是真实执行' } }] }
    : {}),
});
d.ui.previewScenarios = [scenario('正常'), scenario('异常', true), scenario('过期', false, true)];
const design = new URLSearchParams(location.search).get('demo');
if (design === 'compare') {
  const surface = d.ui.surfaces[0];
  surface.components = [
    {
      id: 'root',
      component: 'Panel',
      title: '双卡功耗',
      checkId: 'metrics',
      body: ['cards'],
      controls: ['sync', 'shared', 'gpu0', 'gpu1'],
      actions: ['apply'],
      receipt: 'receipt',
    },
    ...surface.components
      .filter((item: any) => item.id !== 'root' && item.id !== 'status' && item.id !== 'separate')
      .map((item: any) => {
        if (item.id === 'gpu0' || item.id === 'gpu1')
          return {
            ...item,
            component: 'Slider',
            unit: 'W',
            max: 300,
            label: item.id === 'gpu0' ? 'GPU 0' : 'GPU 1',
            visible: { call: 'not', args: { value: { path: '/form/sync' } } },
          };
        if (item.id === 'apply') return { ...item, variant: 'primary' };
        if (item.id === 'apply-label') return { ...item, text: '应用功耗上限' };
        if (item.id === 'shared') return { ...item, label: '功耗上限' };
        return item;
      }),
  ];
  d = expandPanels(d);
}
if (design === 'panel' || design === 'settings') {
  const surface = d.ui.surfaces[0];
  d.checks = { runtime: d.checks.metrics };
  surface.components = design === 'panel' ? monitorExample : settingsExample;
  surface.formInitial = design === 'panel' ? {} : { limit: 30 };
  const value = {
    speed: 79.23,
    active: 2,
    queue: 0,
    used: 28.6,
    capacity: 32,
    model: 'Qwen3.5-9B-UD-Q5_K_XL.gguf',
    rate: 13.8,
  };
  d.ui.previewScenarios = [
    { name: '正常', checks: { runtime: { health: 'healthy', summary: '正在服务', value } } },
    {
      name: '异常',
      checks: { runtime: { health: 'unhealthy', summary: '队列积压', value: { ...value, queue: 46 } } },
    },
    { name: '过期', checks: { runtime: { health: 'unknown', summary: '等待刷新', value, stale: true } } },
  ];
  d = expandPanels(d);
}
const snapshot = {
  ...previewSnapshot(d, d.ui.previewScenarios[0]),
  drafts: [{ id: 'draft', revision: 1, createdAt: Date.now() }],
};
const props: any = {
  machineId: 'demo',
  openKey: 1,
  refreshKey: 1,
  useAppCards: (f: any) => f({ machineId: 'demo', data: snapshot, pending: false, error: null }),
  openCards: () => () => {},
  previewCard: async () => snapshot,
  invokeCard: () => {
    throw Error('preview must not execute');
  },
  cancelRun: () => {
    throw Error('preview must not cancel');
  },
  rereadCards: () => {},
  refreshCards: () => {},
};
function Demo() {
  const [narrow, setNarrow] = useState(false),
    [dark, setDark] = useState(true);
  return (
    <main data-theme={dark ? 'dark' : 'light'}>
      <header>
        <h1>宿主集成预览验收</h1>
        <p>同一机器面板样式 + 同一应用组件。所有数据均为模拟。</p>
        <button onClick={() => setNarrow(!narrow)}>切换宽窄</button>{' '}
        <button onClick={() => setDark(!dark)}>切换主题</button>
      </header>
      <div
        className="mm-panel"
        style={{
          width: narrow ? 350 : 800,
          maxWidth: '100%',
          height: 'auto',
          margin: '20px auto',
          padding: 18,
        }}
      >
        <AppCards {...props} />
      </div>
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<Demo />);
