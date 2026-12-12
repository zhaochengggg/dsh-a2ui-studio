import React, { useState } from 'react';
import { Button, IconButton } from '../shared/ui.tsx';
import { connectionView } from './controller.mjs';
import { StatusDot } from './directory.jsx';

function Inline({ value }) {
  return value
    .split(/(`[^`]+`|\*\*[^*]+\*\*)/g)
    .map((s, i) =>
      s.startsWith('`') ? (
        <code key={i}>{s.slice(1, -1)}</code>
      ) : s.startsWith('**') ? (
        <strong key={i}>{s.slice(2, -2)}</strong>
      ) : (
        s
      ),
    );
}
export function Purpose({ value }) {
  const [expanded, setExpanded] = useState(false);
  return value ? (
    <div className="mm-purpose">
      <p className={expanded || value.length <= 85 ? '' : 'clamped'}>{value}</p>
      {value.length > 85 && (
        <Button data-variant="quiet" className="mm-link" onClick={() => setExpanded(!expanded)}>
          {expanded ? '收起' : '展开用途'}
        </Button>
      )}
    </div>
  ) : null;
}
export function Connections({ data, state, busy, onRefresh, onEdit }) {
  const pending = Boolean(state.pending[data.machine.id]);
  const view = (c) => connectionView(state, data.machine.id, c);
  const [expanded, setExpanded] = useState(false);
  const primary =
    data.connections.find((c) => c.id === data.machine.defaultConnection) || data.connections[0];
  const others = data.connections.filter((c) => c !== primary);
  const failures = others.filter((c) => view(c).status === 'attention');
  const endpoint = (c) => (
    <div className="mm-endpoint" key={c.id}>
      <div className="mm-endpoint-line">
        <StatusDot {...view(c)} />
        <div className="mm-endpoint-identity">
          <span className="mm-address">
            {c.user}@{c.host}
            <span>:{c.port}</span>
          </span>
          {c.id === data.machine.defaultConnection && others.length > 0 && (
            <span className="mm-badge">默认</span>
          )}
        </div>
        <IconButton
          label={`刷新连接：${c.host}:${c.port}`}
          busy={pending}
          disabled={busy || data.machine.archived}
          onClick={() => onRefresh(c.id)}
        />
      </div>
      <details className="mm-endpoint-details">
        <summary>连接详情</summary>
        <code>{c.command.map((x) => (/\s/.test(x) ? JSON.stringify(x) : x)).join(' ')}</code>
        <dl>
          <dt>密钥</dt>
          <dd>{c.identityFile || 'SSH Agent'}</dd>
          <dt>指纹</dt>
          <dd>{c.fingerprint || '未登记'}</dd>
        </dl>
      </details>
    </div>
  );
  return (
    <section className="mm-connections" aria-label="连接">
      {primary ? (
        endpoint(primary)
      ) : (
        <div className="mm-empty-small">
          未配置连接{' '}
          <Button data-variant="quiet" className="mm-link" onClick={onEdit}>
            添加
          </Button>
        </div>
      )}
      {others.length > 0 && (
        <>
          <Button
            data-variant="quiet"
            className="mm-more-connections"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            <span>{expanded ? '收起其他连接' : `另有 ${others.length} 条连接`}</span>
            {!expanded && failures.length > 0 && (
              <span
                className="mm-dot attention"
                role="img"
                aria-label="其他连接有异常"
                title={failures.map((c) => `${c.user}@${c.host}:${c.port}：${view(c).tooltip}`).join('\n')}
              />
            )}
            <span aria-hidden="true">{expanded ? '▴' : '▾'}</span>
          </Button>
          <div hidden={!expanded} className="mm-other-connections">
            {others.map(endpoint)}
          </div>
        </>
      )}
    </section>
  );
}
export function Text({ value }) {
  const blocks = [];
  let code = null;
  for (const [i, line] of (value ?? '').split('\n').entries()) {
    if (line.startsWith('```')) {
      if (code !== null) {
        blocks.push(
          <pre key={i}>
            <code>{code.join('\n')}</code>
          </pre>,
        );
        code = null;
      } else code = [];
      continue;
    }
    if (code !== null) {
      code.push(line);
      continue;
    }
    blocks.push(
      /^#{1,3} /.test(line) ? (
        <h3 key={i}>{line.replace(/^#{1,3} /, '')}</h3>
      ) : (
        <div className={/^[-*] /.test(line) ? 'mm-note-item' : undefined} key={i}>
          <Inline value={line.replace(/^[-*] /, '') || '\u00a0'} />
        </div>
      ),
    );
  }
  if (code !== null)
    blocks.push(
      <pre key="last">
        <code>{code.join('\n')}</code>
      </pre>,
    );
  return <div className="mm-prose">{blocks}</div>;
}
