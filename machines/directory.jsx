import React from 'react';
import { Button, Icon } from '../shared/ui.tsx';
import { directoryRows } from './controller.mjs';

export function StatusDot({ status, pending, tooltip }) {
  return (
    <span
      role="img"
      className={'mm-dot ' + status + (pending ? ' pending' : '')}
      aria-label={tooltip}
      title={tooltip}
    />
  );
}

export function MentionButton({ machine, attached, onAttach, current = false }) {
  const label = current ? '引用当前计算机' : '引用到对话';
  return (
    <Button
      className="mm-mention"
      aria-label={label + '：' + machine.name}
      aria-pressed={attached}
      title={attached ? '取消引用' : '引用到对话'}
      onClick={() => onAttach(machine.id)}
    >
      ＠
    </Button>
  );
}

function Options({ className, label, options, selected, onChange }) {
  return (
    <div role="group" aria-label={label} className={className}>
      {options.map(([key, text]) => (
        <Button
          key={String(key)}
          data-variant="quiet"
          aria-pressed={selected === key}
          onClick={() => onChange(key)}
        >
          {text}
        </Button>
      ))}
    </div>
  );
}

export function Directory({
  state,
  busy,
  query,
  setQuery,
  filter,
  setFilter,
  archived,
  onArchiveView,
  attached,
  onCreate,
  onSelect,
  onAttach,
  selected,
}) {
  const rows = directoryRows(state, query, filter);
  const empty =
    state.loading && !state.rows.length
      ? '正在读取计算机…'
      : state.errors.directory && !state.rows.length
        ? '计算机列表不可用'
        : query || filter !== 'all'
          ? '没有匹配的计算机'
          : archived
            ? '没有归档的计算机'
            : '还没有添加计算机';
  return (
    <aside className="mm-sidebar">
      <Button className="mm-add" disabled={busy} onClick={onCreate}>
        <Icon name="plus" />
        添加计算机
      </Button>
      <input
        data-mgmt-field=""
        className="mm-search"
        aria-label="搜索计算机"
        placeholder="搜索名称、地址或别名…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <Options
        className="mm-filters"
        label="纳管状态"
        selected={archived}
        onChange={onArchiveView}
        options={[
          [false, '已纳管'],
          [true, '已归档'],
        ]}
      />
      <Options
        className="mm-status-filters"
        label="连接状态"
        selected={filter}
        onChange={setFilter}
        options={[
          ['all', '全部'],
          ['reachable', '可达'],
          ['attention', '异常'],
          ['unknown', '未检测'],
        ]}
      />
      <div className="mm-list">
        {rows.map((m) => (
          <div className="mm-list-row" key={m.id} data-selected={selected === m.id}>
            <Button
              className="mm-item"
              data-variant="borderless"
              aria-current={selected === m.id ? 'true' : undefined}
              onClick={() => onSelect(m.id)}
            >
              <StatusDot status={m.status} tooltip={m.tooltip} pending={m.pending} />
              <span className="mm-item-text">
                <strong>{m.name}</strong>
                <small>{m.host || m.purpose || '尚未配置 SSH'}</small>
              </span>
            </Button>
            <MentionButton machine={m} attached={attached.includes(m.id)} onAttach={onAttach} />
          </div>
        ))}
        {!rows.length && <div className="mm-empty-small">{empty}</div>}
      </div>
      <div className="mm-sidebar-foot">
        {state.rows.length} 台计算机{state.loading ? ' · 正在刷新…' : ''}
      </div>
    </aside>
  );
}

const networkLabels = {
  bridge: '网桥',
  forwardMode: '转发方式',
  addresses: '地址',
  dhcpRanges: 'DHCP 范围',
  dhcpEnabled: 'DHCP',
  persistent: '持久化',
  autostart: '自动启动',
  connections: '连接数',
};

function networkValue(name, value) {
  if (name === 'addresses')
    return value?.map((v) => v.address + '/' + v.prefix + ' · ' + v.network).join('； ') || '未配置';
  if (name === 'dhcpRanges') return value?.map((v) => v.start + ' – ' + v.end).join('； ') || '未配置';
  return typeof value === 'boolean' ? (value ? '是' : '否') : String(value ?? '—');
}

export function Networks({ state }) {
  const { networkLoading, networks, errors } = state;
  return (
    <div className="mm-networks">
      <h2>虚拟网络</h2>
      <p className="mm-muted">本机 libvirt · 只读状态</p>
      {errors.networks && (
        <p role="alert" className="mm-error">
          {errors.networks}
        </p>
      )}
      {networkLoading && <p role="status">正在读取网络…</p>}
      {networks && !networks.networks?.length && !networks.diagnostics?.length && (
        <p className="mm-muted">没有虚拟网络</p>
      )}
      {networks?.networks?.map(({ name, active, diagnostics, ...facts }) => (
        <article className="mm-connection" key={name}>
          <div className="mm-row">
            <strong>{name}</strong>
            <span className="mm-badge">{active ? '运行中' : '已停止'}</span>
          </div>
          <dl>
            {Object.entries(facts).map(([k, v]) => (
              <React.Fragment key={k}>
                <dt>{networkLabels[k] || k}</dt>
                <dd>{networkValue(k, v)}</dd>
              </React.Fragment>
            ))}
          </dl>
        </article>
      ))}
      {networks?.diagnostics?.map((d, i) => (
        <p className="mm-muted" key={i}>
          {d.message}
        </p>
      ))}
    </div>
  );
}
