/** Offline in-browser fixture. No DSH client, command runner or remote transport. */
import { createRoot } from 'react-dom/client';
import { AppCards } from '../src/client/AppCards.tsx';
import { mountStudioStyles } from '../../shared/styles.ts';
import { compileIntent } from '../src/auto-design.ts';
import { previewSnapshot } from '../src/preview.ts';
import type { CardDeclaration, JsonValue } from '../src/types.ts';

mountStudioStyles();

const intents = {
  service: {
    type: 'service', title: 'Strata', checkId: 'runtime',
    model: { current: 'model', options: 'models', action: 'switch', inputKey: 'model' },
    actions: { start: 'start', stop: 'stop' },
  },
  compare: {
    type: 'compare', title: 'GPU', checkId: 'gpu',
    groups: [0, 1].map(i => ({
      title: 'GPU ' + i,
      metrics: [
        { label: '温度', field: `gpu${i}/temp`, max: 90, unit: '°C', colorScale: 'thermal' },
        { label: '功耗', field: `gpu${i}/power`, max: 300, unit: 'W', colorScale: 'thermal', marker: `gpu${i}/limit` },
      ],
    })),
    fields: [
      { type: 'checkbox', key: 'sync', label: '同步设置两卡', initial: true },
      { type: 'slider', key: 'p0', label: 'GPU 0', sharedLabel: '两卡', initial: 200, min: 150, max: 300, step: 5, unit: 'W' },
      { type: 'slider', key: 'p1', label: 'GPU 1', initial: 200, min: 150, max: 300, step: 5, unit: 'W',
        when: { key: 'sync', equals: false }, otherwiseFrom: 'p0' },
    ],
    actions: { apply: 'apply', reset: 'reset' },
  },
  settings: {
    type: 'settings', title: '推理设置',
    fields: [
      { type: 'choice', key: 'preset', label: '预设', initial: '均衡', options: ['均衡', '低延迟', '高吞吐'] },
      { type: 'number', key: 'batch', label: '批量大小', initial: 16, min: 1, max: 128, step: 1 },
      { type: 'text', key: 'alias', label: '名称', initial: 'local', required: true },
    ],
    actions: { apply: 'save' },
  },
  monitor: {
    type: 'monitor', title: '推理状态', checkId: 'runtime',
    metrics: [
      { label: '生成速度', field: 'speed', unit: 'tok/s' },
      { label: '处理中', field: 'active' },
      { label: '排队', field: 'queued' },
      { label: '请求趋势', field: 'history', trend: true },
    ],
  },
  task: {
    type: 'task', title: '离线评测',
    fields: [{ type: 'number', key: 'samples', label: '样本数', initial: 20, min: 1, max: 100 }],
    actions: { run: 'run' },
  },
};

const check = (appId: string) => ({
  appId, label: appId, operation: 'read', input: { literal: {} },
  evaluate: { language: 'jsonata' as const, source: '{}' }, freshForMs: 10000,
});
const action = (appId: string, label: string, checkId: string, params = false) => ({
  appId, label, operation: 'mock', availability: { kind: 'always' as const },
  input: params ? { ref: '/input' } : { literal: {} }, invalidates: [checkId],
});
const base = {
  apiVersion: 'dsh.app-cards/v1', kind: 'MachineAppCards', revision: 1, machineId: 'demo',
  apps: { srv: { name: 'Strata' }, gpu: { name: 'GPU' } },
  data: {}, contexts: {}, operations: {},
  checks: { runtime: check('srv'), gpu: check('gpu') },
  actions: {
    switch: action('srv', '切换模型', 'runtime', true), start: action('srv', '启动', 'runtime'),
    stop: action('srv', '停止', 'runtime'), apply: action('gpu', '应用', 'gpu', true),
    reset: action('gpu', '恢复默认', 'gpu'),
    save: action('srv', '应用', 'runtime', true), run: action('srv', '运行', 'runtime', true),
  },
  ui: { a2uiVersion: '0.9.1', catalogId: 'urn:dsh:app-cards:catalog:1', surfaces: [] },
} as CardDeclaration;

function buildCard(kind: keyof typeof intents): CardDeclaration {
  const appId = kind === 'compare' ? 'gpu' : 'srv';
  const surface = compileIntent({ id: appId, appId, order: 1, intent: intents[kind] }, base);
  return { ...base, ui: { ...base.ui, surfaces: [surface] } };
}
const documents = {
  service: buildCard('service'), compare: buildCard('compare'), settings: buildCard('settings'),
  monitor: buildCard('monitor'), task: buildCard('task'),
};
const root = createRoot(document.querySelector('.mm-panel')!);
const calls: Array<{ actionId: string, input: JsonValue }> = [];
type Options = {
  kind?: keyof typeof intents;
  health?: 'healthy' | 'unknown' | 'unhealthy';
  summary?: string;
  stale?: boolean;
  missing?: boolean;
  model?: string;
  models?: string[];
  expiresIn?: number;
  disabled?: boolean;
  receipt?: boolean;
  draft?: boolean;
};
function render(options: Options = {}) {
  const { kind = 'service', health = 'healthy', summary = '运行中', model = 'Qwen4 UD-IQ4_NL',
    models = ['Qwen4 UD-IQ4_NL', 'Qwen3.5-9B', 'Ornith 9B'], stale = false } = options;
  const declaration = documents[kind];
  const runtime = { health, summary, stale, value: {
    health, summary, model, models, speed: 79.2, active: 3, queued: 0, history: [0, 1, 2, 2, 4, 3, 5, 4, 3],
  } };
  const gpu = { health, summary, stale, value: {
    gpu0: { power: 165, temp: 48, limit: 200 }, gpu1: { power: 192, temp: 69, limit: 200 },
  } };
  const scenario = {
    name: '运行中',
    checks: options.missing ? {} : kind === 'compare' ? { gpu } : { runtime },
    runs: options.receipt ? [{ actionId: 'switch', state: 'succeeded' as const }] : [],
  };
  const sample = previewSnapshot(declaration, scenario);
  const runtimeCheck = sample.checks.runtime;
  const snapshot = {
    ...sample,
    checks: runtimeCheck && options.expiresIn !== undefined
      ? { runtime: { ...runtimeCheck, expiresAt: Date.now() + options.expiresIn } }
      : sample.checks,
    // Emulate the published view only in this sandbox. An actual DraftPreview always disables controls.
    actions: Object.fromEntries(Object.keys(declaration.actions).map(id => [id, { enabled: !options.disabled }])),
    drafts: options.draft ? [{ id: 'inert', revision: 2, createdAt: Date.now() }] : [],
  };
  const state = { machineId: 'demo', data: snapshot, pending: false, error: null };
  const props = {
    machineId: 'demo', openKey: 1, refreshKey: 0, openCards: () => () => {},
    useAppCards: (select: (s: typeof state) => unknown) => select(state),
    invokeCard: (actionId: string, input: JsonValue) => { calls.push({ actionId, input }); },
    cancelRun: () => { throw new Error('The offline fixture cannot cancel a job'); },
    previewCard: async () => ({ ...snapshot, declaration: {
      ...declaration, ui: { ...declaration.ui, previewScenarios: [scenario] },
    } }),
    rereadCards: () => {}, refreshCards: () => render(options),
  };
  root.render(<AppCards key={kind} {...props as any} />);
}
Object.assign(window, { studioTest: { render, calls } });
render();
