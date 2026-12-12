/** Review authored UI copy, never remote observations, instructions or execution data. */
import type { CardComponent, CardDeclaration, CardSurface, JsonValue } from './types.ts';

const suggestions = {
  'card-history': '删除卡片改版记录；不折叠、不写入计算机历史。保留真实业务趋势与操作回执。',
  'long-copy': '常驻正文过长。只留影响判断或操作的结论，删除介绍和控件说明。保留风险提示。',
  'dense-copy': '常驻说明堆积。删去低价值段落，不要拆句或整体搬进详情。',
  'long-label': '缩短标题或标签。按钮写动作和必要对象，保留风险含义。',
  'redundant-copy': '标题或控件已表达此意。删掉重复说明。',
  'history-section': '这段历史是否直接用于判断？保留业务趋势；不列制卡过程，不自动写机器档案。',
};
type CopyCode = keyof typeof suggestions;
export type CopyFinding = {
  code: CopyCode;
  severity: 'warning' | 'reject';
  surface: string;
  component: string;
  tip: string;
};

type Role = 'body' | 'label' | 'title' | 'button';
type Fragment = { id: string; role: Role; text: string; main: boolean };

// Latin letters and punctuation normally take roughly half the space of a CJK character.
function width(text: string) {
  let units = 0;
  for (const c of text) units += c.codePointAt(0)! <= 0xff ? 1 : 2;
  return Math.ceil(units / 2);
}

// Only definite card-edit metadata is refused, not product versions, time series or operational history.
const changeLog =
  /^(?:(?:本|该)?(?:应用)?(?:卡片|面板|界面|UI)(?:的)?(?:版本历史|修订历史|版本记录|历史(?:记录)?|(?:更新|变更|改版|修改|修订|迁移)(?:日志|记录|说明|历史))|(?:card|panel|ui)\s+(?:change\s*log|revision history|edit history))(?=$|[\s:：·（(—-])/iu;
const history = /^(?:历史(?:记录)?|更新日志|变更记录|版本历史|history|change\s*log)$/iu;
const risk =
  /(?:警告|注意[:：]|危险|风险|不可逆|无法恢复|不可恢复|删除|清空|丢失|中断|断开|停机|覆盖|重启|warning|caution|irreversible|delete|data loss|disrupt)/iu;
const instruction =
  /^(?:请)?(?:点击|单击|按下|拖动|勾选|使用下方|通过下方|本卡片用于|此面板用于|click (?:the|on)\b)/iu;

// Resolve only author-owned JSON pointers; never evaluate a call or look at a runtime snapshot.
type Data = CardDeclaration['data'];
function literal(value: JsonValue | undefined, data: Data) {
  if (typeof value === 'string') return value;
  if (
    !value ||
    Array.isArray(value) ||
    typeof value !== 'object' ||
    typeof value.path !== 'string' ||
    !value.path.startsWith('/data/')
  )
    return;
  let current: JsonValue | undefined = data;
  for (const raw of value.path.slice(6).split('/')) {
    const key = raw.replace(/~1/gu, '/').replace(/~0/gu, '~');
    if (!current || typeof current !== 'object' || !Object.hasOwn(current, key)) return;
    current = Array.isArray(current) ? current[Number(key)] : current[key];
  }
  return typeof current === 'string' ? current : undefined;
}

function fragments(surface: CardSurface, data: Data) {
  const nodes = new Map(surface.components.map((c) => [c.id, c]));
  const seen = new Set<string>();
  const parts = new Map<string, Fragment>();
  function visit(id: JsonValue | undefined, main = true, button = false) {
    if (typeof id !== 'string') return;
    const c = nodes.get(id);
    if (!c || c.visible === false) return;
    // The same node may appear both inside details and on the main surface.
    const visible = main && (c.visible === undefined || c.visible === true);
    const key = JSON.stringify([id, visible, button]);
    if (seen.has(key)) return;
    seen.add(key);
    function add(node: CardComponent, field: string, role: Role, raw: JsonValue | undefined) {
      const text = literal(raw, data)?.trim();
      if (!text) return;
      const k = JSON.stringify([node.id, field, role]);
      if (!parts.has(k) || visible)
        parts.set(k, { id: node.id, role, main: visible, text: text.replace(/\s+/gu, ' ') });
    }
    if (c.component === 'Text') {
      const heading = typeof c.variant === 'string' && /^h[1-5]$/u.test(c.variant);
      add(c, 'text', button ? 'button' : heading ? 'title' : 'body', c.text);
    }
    if (c.component === 'Metric') add(c, 'hint', 'body', c.hint);
    if (c.component === 'Disclosure') add(c, 'title', 'title', c.title);
    add(c, 'label', 'label', c.label);
    if (c.component === 'Tabs' && Array.isArray(c.tabs)) {
      c.tabs.forEach((tab, i) => {
        if (tab && typeof tab === 'object' && !Array.isArray(tab)) {
          add(c, 'tab' + i, 'title', tab.title);
          visit(tab.child, visible && i === 0);
        }
      });
    }
    if (['Row', 'Column', 'Grid', 'List'].includes(c.component) && Array.isArray(c.children)) {
      for (const child of c.children) visit(child, visible, button);
    }
    if (['Button', 'Disclosure', 'Card'].includes(c.component)) {
      visit(c.child, visible && c.component !== 'Disclosure', button || c.component === 'Button');
    }
  }
  visit('root');
  return parts;
}

function density(parts: Map<string, Fragment>) {
  let total = 0,
    lines = 0,
    count = 0;
  for (const p of parts.values()) {
    if (!p.main || p.role !== 'body' || risk.test(p.text)) continue;
    const size = width(p.text);
    count++;
    total += size;
    if (size > 6) lines++;
  }
  return { total, lines, count };
}

/** Compare the presentation of each field, not revision IDs or command digests. */
export function reviewCopy(
  surface: CardSurface,
  data: Data,
  prior?: CardSurface,
  priorData: Data = {},
): CopyFinding[] {
  const parts = fragments(surface, data);
  const previous = prior ? fragments(prior, priorData) : new Map<string, Fragment>();
  const findings: CopyFinding[] = [];
  const titles = new Set<string>();
  const { total, lines, count } = density(parts);
  const before = density(previous);
  const denser = (total > 90 && total > before.total) || (lines >= 7 && lines > before.lines);
  function flag(code: CopyCode, part: Fragment, refuse = false) {
    findings.push({
      code,
      surface: surface.id,
      component: part.id,
      severity: refuse ? 'reject' : 'warning',
      tip: suggestions[code],
    });
  }
  for (const [key, part] of parts) {
    const { text, role, main } = part;
    const old = previous.get(key);
    const changed = !old || old.text !== text || (main && !old.main);
    const duplicate = role === 'title' && main && titles.has(text);
    if (role === 'title' && main) titles.add(text);
    if (!changed) continue;
    const size = width(text);
    if (changeLog.test(text.replace(/^[#*\s•-]+/u, '').replace(/\*+$/u, ''))) {
      flag('card-history', part, true);
      continue;
    }
    if (history.test(text)) flag('history-section', part);
    if (duplicate || (role === 'body' && instruction.test(text) && !risk.test(text)))
      flag('redundant-copy', part);
    if (role !== 'body') {
      if (size > (role === 'button' ? 8 : 12)) flag('long-label', part);
      continue;
    }
    if (!main || risk.test(text)) continue;
    if (size > 20) flag('long-copy', part, size > 60);
    if (count > 1 && (total > 40 || lines >= 4) && (!old?.main || size > width(old.text))) {
      flag('dense-copy', part, denser);
    }
  }
  return findings;
}
