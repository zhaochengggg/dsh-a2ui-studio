import React, { useState, useEffect, useLayoutEffect, useRef, useSyncExternalStore, Component } from 'react';
import remoteDescriptor from './remote.mjs';
import { Directory, MentionButton, Networks } from './directory.jsx';
import { Button, Icon, IconButton } from '../shared/ui.tsx';
import { DirectoryController, mentions, resolvedMentions, removeMention } from './controller.mjs';
import { Connections, Purpose, Text } from './details.jsx';
import { Editor } from './editor.jsx';
import { PanelHandle, usePanelWidth } from './panel-width.jsx';

export const inject = ['remote', 'slots', 'sessions', 'conversation'];
class Boundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    return this.state.error ? (
      <div className="mm-error">计算机面板未能显示：{this.state.error.message}</div>
    ) : (
      this.props.children
    );
  }
}
export async function apply(ctx, mounted = false) {
  const dispose = mounted ? async () => {} : await ctx.remote.$mount(remoteDescriptor),
    remote = ctx.get('remote.machineMgmt');
  const api = Object.fromEntries(
    ['list', 'inspect', 'manage', 'refresh', 'networks'].map((name) => [
      name,
      async (args) => {
        const r = await remote[name](args);
        if (!r.ok) throw new Error(r.error.message);
        return r.value;
      },
    ]),
  );
  const controller = new DirectoryController(api);
  // Resolve restored drafts before the workbench is opened; no connection probes.
  const catalog = Object.fromEntries(
    (
      await Promise.all(
        [false, true].map((archived) =>
          api
            .list({ archived })
            .then((r) => r.machines)
            .catch(() => []),
        ),
      )
    )
      .flat()
      .map((m) => [m.id, m]),
  );
  let mayClose = () => true,
    opened = false;
  const listeners = new Set();
  const toggle = (v) => {
    if (!v && opened && !mayClose()) return;
    opened = v;
    for (const fn of listeners) fn();
  };
  const useOpen = () =>
    useSyncExternalStore(
      (fn) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      () => opened,
    );
  ctx.effect(() => () => {
    listeners.clear();
    controller.close();
  });
  function Footer(props) {
    const open = useOpen();
    return (
      <Button
        aria-haspopup="dialog"
        data-variant="borderless"
        className="mm-footer"
        data-wide={props.wide}
        title="计算机档案"
        aria-label="计算机档案"
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        <span className="mm-footer-glyph">
          <Icon size={props.wide ? 16 : 18} />
        </span>
        {props.wide && <span className="mm-footer-label">计算机</span>}
      </Button>
    );
  }
  function Dock(props) {
    const draft = props.useInput((s) => s.draft),
      state = useSyncExternalStore(controller.subscribe, controller.snapshot);
    const known = {
      ...catalog,
      ...Object.fromEntries(state.rows.map((m) => [m.id, m])),
      ...Object.fromEntries(Object.values(state.cache).map((d) => [d.machine.id, d.machine])),
    };
    const chips = resolvedMentions(draft, known);
    return chips.length ? (
      <div className="mm-chip-rail" data-machine-chips-dock>
        <div className="mm-chips">
          {chips.map(({ id, name }) => (
            <span className="mm-chip" key={id}>
              <Button
                data-variant="quiet"
                title={name}
                onClick={() => {
                  toggle(true);
                  window.dispatchEvent(new CustomEvent('machine-select', { detail: id }));
                }}
              >
                @ {name}
              </Button>
              <Button
                data-variant="quiet"
                aria-label={`移除计算机引用：${id}`}
                onClick={() => props.inputActions.setDraft(removeMention(draft, id))}
              >
                ×
              </Button>
            </span>
          ))}
        </div>
      </div>
    ) : null;
  }
  function Panel(props) {
    const open = useOpen(),
      [query, setQuery] = useState(''),
      [archived, setArchived] = useState(false),
      [data, setData] = useState(null),
      [mode, setMode] = useState('view'),
      [tab, setTab] = useState('notes'),
      [busy, setBusy] = useState(false),
      [error, setError] = useState(''),
      [notice, setNotice] = useState(''),
      [confirm, setConfirm] = useState(false),
      [historyQuery, setHistoryQuery] = useState('');
    const panel = useRef(),
      seq = useRef(0),
      selected = useRef(null);
    const state = useSyncExternalStore(controller.subscribe, controller.snapshot),
      [resource, setResource] = useState('machines'),
      [filter, setFilter] = useState('all'),
      [historyOffset, setHistoryOffset] = useState(0),
      [attached, setAttached] = useState([]);
    const { width, resize, narrow } = usePanelWidth();
    const modeRef = useRef(mode);
    modeRef.current = mode;
    useEffect(() => {
      if (
        selected.current &&
        state.cache[selected.current] &&
        modeRef.current === 'view' &&
        tab !== 'history'
      )
        setData(state.cache[selected.current]);
    }, [state]);
    useEffect(() => {
      const sync = () => {
        const main = Object.values(ctx.sessions.list.getSnapshot().byId).find(
          (s) => (s.retainedBy.mainView ?? 0) > 0,
        );
        if (!main) {
          setAttached([]);
          return () => {};
        }
        const input = ctx.conversation.input.for(ctx.sessions.scope(main.id));
        const update = () => setAttached(mentions(input.state.getSnapshot().draft));
        update();
        return input.state.subscribe(update);
      };
      let dispose = sync();
      const unsub = ctx.sessions.list.subscribe(() => {
        dispose?.();
        dispose = sync();
      });
      return () => {
        dispose?.();
        unsub();
      };
    }, []);
    const list = async () => {
      const r = await api.list({ archived });
      controller.set({ rows: r.machines });
      if (r.errors.length) setError(r.errors.map((x) => `${x.id}: ${x.error}`).join('\n'));
    };
    useEffect(() => {
      if (open) controller.refresh(archived, true);
      else {
        controller.close();
        seq.current++;
      }
    }, [open, archived]);
    const [pendingAction, setPendingAction] = useState(null);
    const editing = ['edit', 'create'].includes(mode);
    const guard = (action) => {
      if (busy) return;
      if (editing) setPendingAction(() => action);
      else action();
    };
    const close = () => toggle(false);
    useEffect(() => {
      mayClose = () => {
        if (busy) return false;
        if (editing) {
          setPendingAction(() => () => toggle(false));
          return false;
        }
        return true;
      };
      return () => {
        mayClose = () => true;
      };
    }, [editing, busy]);
    useEffect(() => {
      if (!open) return;
      const trigger = document.activeElement;
      panel.current?.focus({ preventScroll: true });
      return () => {
        if (
          trigger?.isConnected &&
          (document.activeElement === document.body || panel.current?.contains(document.activeElement))
        )
          trigger.focus({ preventScroll: true });
      };
    }, [open]);
    useEffect(() => {
      if (!open) return;
      const key = (e) => {
        if (e.key === 'Escape' && panel.current?.contains(e.target) && !busy) {
          e.stopPropagation();
          close();
        }
      };
      document.addEventListener('keydown', key);
      return () => document.removeEventListener('keydown', key);
    }, [open, busy, mode]);
    useEffect(() => {
      const fn = (e) =>
        guard(() => {
          setResource('machines');
          select(e.detail);
        });
      window.addEventListener('machine-select', fn);
      return () => window.removeEventListener('machine-select', fn);
    }, [mode, busy]);
    async function select(machineId, opts = {}) {
      const token = ++seq.current;
      selected.current = machineId;
      setError('');
      setNotice('');
      setMode('view');
      setConfirm(false);
      setData(controller.state.cache[machineId] ?? null);
      try {
        const d = opts.refresh
          ? await controller.probe(machineId, opts.path_id)
          : await api.inspect({ machine_id: machineId, ...opts });
        if (token === seq.current && d)
          setData(opts.refresh || opts.query || opts.offset ? d : controller.remember(d));
      } catch (e) {
        if (token === seq.current) setError(e.message);
      }
    }
    async function save(values) {
      setBusy(true);
      setError('');
      controller.close();
      try {
        const r = await api.manage({
          action: mode === 'create' ? 'create' : 'update',
          ...(mode === 'create' ? {} : { machine_id: data.machine.id, revision: data.revision }),
          ...values,
        });
        setTab('notes');
        await list();
        await select(r.id);
        setNotice('档案已保存');
      } catch (e) {
        setError(e.message);
      } finally {
        setBusy(false);
      }
    }
    async function archive() {
      setBusy(true);
      setError('');
      controller.close();
      try {
        await api.manage({
          action: data.machine.archived ? 'restore' : 'archive',
          machine_id: data.machine.id,
          revision: data.revision,
        });
        await list();
        setData(null);
        selected.current = null;
        setConfirm(false);
        setNotice(data.machine.archived ? '已恢复纳管' : '已归档，所有记录保留');
      } catch (e) {
        setError(e.message);
      } finally {
        setBusy(false);
      }
    }
    async function attach(machineId = data.machine.id) {
      try {
        const mention = `@machine:${machineId}`;
        const main = Object.values(ctx.sessions.list.getSnapshot().byId).filter(
          (s) => (s.retainedBy.mainView ?? 0) > 0,
        );
        const sid = main.length === 1 ? main[0].id : null;
        const scope = sid ? ctx.sessions.scope(sid) : null;
        if (scope) {
          const input = ctx.conversation.input.for(scope);
          const draft = input.state.getSnapshot().draft;
          input.setDraft(
            mentions(draft).includes(machineId)
              ? removeMention(draft, machineId)
              : `${draft}${draft && !/\s$/.test(draft) ? ' ' : ''}${mention} `,
          );
        } else {
          await navigator.clipboard.writeText(mention);
          setNotice('计算机引用已复制');
        }
      } catch (e) {
        setError(e.message);
      }
    }
    const detail = Boolean(data) || mode === 'create';
    useLayoutEffect(() => {
      if (!open || !narrow || resource !== 'machines') return;
      // CSS can hide the focused row before the browser transfers focus to body.
      const active = document.activeElement;
      if (active === document.body || (panel.current?.contains(active) && !active.getClientRects().length)) {
        panel.current?.querySelector(detail ? '.mm-back' : '.mm-search')?.focus({ preventScroll: true });
      }
    }, [open, narrow, detail, resource]);
    if (!open) return null;
    return (
      <div className="mm-overlay">
        <section
          className="mm-panel"
          style={{ width }}
          data-narrow={narrow}
          ref={panel}
          tabIndex={-1}
          role="dialog"
          aria-label="计算机档案"
        >
          <PanelHandle width={width} resize={resize} />
          <header className="mm-header">
            <div className="mm-heading">
              <Icon size={20} />
              <h2>计算机</h2>
              <nav className="mm-resource">
                <Button
                  data-variant="quiet"
                  aria-pressed={resource === 'machines'}
                  onClick={() => setResource('machines')}
                >
                  档案
                </Button>
                <Button
                  data-variant="quiet"
                  aria-pressed={resource === 'networks'}
                  onClick={() => guard(() => setResource('networks'))}
                >
                  网络
                </Button>
              </nav>
            </div>
            <div className="mm-row">
              <IconButton
                label="刷新全部状态"
                busy={state.loading}
                onClick={() => controller.refresh(archived)}
              />
              <IconButton label="关闭计算机档案" icon="close" disabled={busy} onClick={close} />
            </div>
          </header>
          {pendingAction && (
            <div className="mm-discard" role="alertdialog" aria-label="放弃未保存的编辑">
              <p>放弃尚未保存的编辑？</p>
              <div className="mm-actions">
                <Button onClick={() => setPendingAction(null)}>继续编辑</Button>
                <Button
                  onClick={() => {
                    const action = pendingAction;
                    mayClose = () => true;
                    setMode('view');
                    setPendingAction(null);
                    action();
                  }}
                >
                  放弃修改
                </Button>
              </div>
            </div>
          )}
          {state.errors.directory && (
            <div role="alert" className="mm-error">
              {state.errors.directory} · 保留上次结果
            </div>
          )}
          {resource === 'networks' ? (
            <Networks state={state} />
          ) : (
            <>
              <div className="mm-layout" data-detail={detail}>
                <Directory
                  {...{ state, busy, query, setQuery, filter, setFilter, archived, attached }}
                  selected={data?.machine.id}
                  onAttach={attach}
                  onCreate={() =>
                    guard(() => {
                      seq.current++;
                      selected.current = null;
                      setMode('create');
                      setData(null);
                      setError('');
                      setNotice('');
                    })
                  }
                  onArchiveView={(value) =>
                    guard(() => {
                      seq.current++;
                      setArchived(value);
                      selected.current = null;
                      setData(null);
                      setMode('view');
                      setFilter('all');
                    })
                  }
                  onSelect={(id) =>
                    guard(() => {
                      setTab('notes');
                      setHistoryQuery('');
                      setHistoryOffset(0);
                      select(id);
                    })
                  }
                />
                <main className="mm-main">
                  <Button
                    data-variant="quiet"
                    className="mm-back"
                    onClick={() =>
                      guard(() => {
                        selected.current = null;
                        seq.current++;
                        setData(null);
                        setMode('view');
                      })
                    }
                  >
                    <Icon name="back" size={14} />
                    计算机列表
                  </Button>
                  {error && (
                    <div role="alert" className="mm-error">
                      {error}
                    </div>
                  )}
                  {notice && (
                    <div role="status" className="mm-notice">
                      {notice}
                      <IconButton icon="close" label="关闭提示" onClick={() => setNotice('')} />
                    </div>
                  )}
                  {mode === 'create' || mode === 'edit' ? (
                    <Editor
                      key={mode + data?.machine.id}
                      data={mode === 'edit' ? data : null}
                      onSave={save}
                      busy={busy}
                      onCancel={() => guard(() => setMode('view'))}
                    />
                  ) : data ? (
                    <>
                      <div className="mm-detail-head">
                        <div>
                          {data.machine.archived && <span className="mm-badge">已归档</span>}
                          <h2>{data.machine.name}</h2>
                          <Purpose key={data.machine.id} value={data.machine.purpose} />
                        </div>
                        <div className="mm-row">
                          <Button disabled={busy} onClick={() => setMode('edit')}>
                            编辑
                          </Button>
                          <MentionButton
                            current
                            machine={data.machine}
                            attached={attached.includes(data.machine.id)}
                            onAttach={attach}
                          />
                        </div>
                      </div>
                      <Connections
                        key={`connections:${data.machine.id}`}
                        data={data}
                        state={state}
                        busy={busy}
                        onRefresh={(id) => select(data.machine.id, { refresh: true, path_id: id })}
                        onEdit={() => setMode('edit')}
                      />
                      {data.virtualMachine && (
                        <details className="mm-vm">
                          <summary>虚拟机信息</summary>
                          <p className="mm-muted">{data.virtualMachine.summary}</p>
                          <dl>
                            {data.virtualMachine.facts?.map((f, i) => (
                              <React.Fragment key={i}>
                                <dt>{f.label ?? f.key}</dt>
                                <dd>{String(f.value)}</dd>
                              </React.Fragment>
                            ))}
                          </dl>
                        </details>
                      )}
                      <section className="mm-apps-primary" aria-label="计算机应用">
                        {props.renderSlot?.('machine.detail.apps', {
                          machineId: data.machine.id,
                          openKey: state.openKey,
                          refreshKey: state.refreshKey,
                        })}
                      </section>
                      <div className="mm-secondary" key={`secondary:${data.machine.id}`}>
                        <details>
                          <summary>计算机说明</summary>
                          <section className="mm-notes">
                            {data.notes ? (
                              <Text value={data.notes} />
                            ) : (
                              <div className="mm-empty-small">暂无说明</div>
                            )}
                          </section>
                        </details>
                        <details
                          onToggle={(e) => {
                            if (e.currentTarget.open) {
                              setTab('history');
                              setHistoryOffset(0);
                              select(data.machine.id, { query: historyQuery, offset: 0, limit: 10 });
                            } else setTab('notes');
                          }}
                        >
                          <summary>历史记录</summary>
                          <section className="mm-history">
                            <form
                              className="mm-history-search"
                              onSubmit={(e) => {
                                e.preventDefault();
                                setHistoryOffset(0);
                                select(data.machine.id, { query: historyQuery, offset: 0, limit: 10 });
                              }}
                            >
                              <input
                                data-mgmt-field=""
                                aria-label="搜索历史"
                                placeholder="查找历史中的关键词…"
                                value={historyQuery}
                                onChange={(e) => setHistoryQuery(e.target.value)}
                              />
                              <Button type="submit" disabled={busy}>
                                搜索
                              </Button>
                            </form>
                            {data.history.map((entry, i) => (
                              <article key={i}>
                                <Text value={entry} />
                              </article>
                            ))}
                            {!data.history.length && <p className="mm-muted">没有匹配的历史记录。</p>}
                            <div className="mm-row">
                              <small className="mm-muted">共 {data.historyTotal} 条匹配记录</small>
                              {historyOffset > 0 && (
                                <Button
                                  onClick={() => {
                                    const offset = Math.max(0, historyOffset - 10);
                                    setHistoryOffset(offset);
                                    select(data.machine.id, { query: historyQuery, offset, limit: 10 });
                                  }}
                                >
                                  较新记录
                                </Button>
                              )}
                              {data.nextOffset !== null && (
                                <Button
                                  disabled={busy}
                                  onClick={() => {
                                    setHistoryOffset(data.nextOffset);
                                    select(data.machine.id, {
                                      query: historyQuery,
                                      offset: data.nextOffset,
                                      limit: 10,
                                    });
                                  }}
                                >
                                  更早记录
                                </Button>
                              )}
                            </div>
                          </section>
                        </details>
                      </div>
                      <footer className="mm-detail-footer">
                        <Button
                          data-variant="quiet"
                          className="mm-link"
                          disabled={busy}
                          onClick={() => setConfirm(!confirm)}
                        >
                          {data.machine.archived ? '恢复纳管' : '移出纳管'}
                        </Button>
                      </footer>
                      {confirm && (
                        <div className="mm-confirm">
                          <p>
                            {data.machine.archived
                              ? '恢复到计算机列表，并重新生成 SSH 配置。'
                              : '移出列表并停用生成的 SSH 配置。档案和历史保留，不影响远端计算机。'}
                          </p>
                          <div className="mm-actions">
                            <Button onClick={() => setConfirm(false)}>取消</Button>
                            <Button
                              data-variant={data.machine.archived ? 'primary' : 'danger'}
                              disabled={busy}
                              onClick={archive}
                            >
                              {data.machine.archived ? '确认恢复' : '确认归档'}
                            </Button>
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="mm-welcome">
                      <span className="mm-symbol">
                        <Icon size={32} />
                      </span>
                      <p>选择一台计算机</p>
                    </div>
                  )}
                </main>
              </div>
            </>
          )}
        </section>
      </div>
    );
  }
  ctx.slots.inject('sidebar.footer.action', () =>
    ctx.slots.register({ name: 'sidebar.footer.action', id: 'machine-mgmt', label: '计算机档案' }, (p) => (
      <Boundary>
        <Footer {...p} />
      </Boundary>
    )),
  );
  ctx.slots.inject('conversation.input.dock', () =>
    ctx.slots.register({ name: 'conversation.input.dock', id: 'machine-chips', order: 30 }, (p) => (
      <Boundary>
        <Dock {...p} />
      </Boundary>
    )),
  );
  ctx.slots.inject('shell.overlay', () =>
    ctx.slots.register(
      {
        name: 'shell.overlay',
        id: 'machine-mgmt-workbench',
        children: { 'machine.detail.apps': { kind: 'list', scope: 'root' } },
      },
      (p) => (
        <Boundary>
          <Panel {...p} />
        </Boundary>
      ),
    ),
  );
  return dispose;
}
