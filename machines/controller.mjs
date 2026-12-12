const own = (map, key) => Object.hasOwn(map, key) ? map[key] : undefined;
const message = error => error?.message || String(error);
const errorKey = id => id === 'directory' || id === 'networks' ? `machine:${id}` : id;

/** Browser-only ephemeral observations. No second durable source of truth. */
export class DirectoryController {
  constructor(api) {
    this.api = api;
    this.listeners = new Set();
    this.generation = 0;
    this.requests = new Map();
    this.state = {
      rows: [], cache: {}, pending: {}, errors: {}, pathErrors: {}, loading: false,
      networks: null, networkLoading: false, openKey: 0, refreshKey: 0,
    };
  }
  subscribe = fn => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  snapshot = () => this.state;
  set(patch) {
    this.state = {...this.state, ...patch};
    for (const fn of this.listeners) fn();
  }
  close() {
    this.generation++;
    this.requests.clear();
    this.set({loading: false, networkLoading: false, pending: {}});
  }
  async refresh(archived = false, opening = false) {
    const generation = ++this.generation;
    const current = () => generation === this.generation;
    this.requests.clear();
    // A list read cannot clear the results of failed probes. Only a new probe can.
    const errors = {...this.state.errors};
    delete errors.directory;
    delete errors.networks;
    this.set({
      loading: true, errors, pending: {}, networks: null, networkLoading: !!this.api.networks,
      openKey: this.state.openKey + (opening ? 1 : 0), refreshKey: this.state.refreshKey + 1,
    });
    const network = this.#readNetworks(current);
    try {
      const result = await this.api.list({archived});
      if (!current()) return;
      const listErrors = Object.fromEntries(result.errors.map(e => [errorKey(e.id), e.error]));
      this.set({rows: result.machines, errors: {...this.state.errors, ...listErrors}});
      const queue = [...result.machines];
      await Promise.all(Array.from({length: 3}, async () => {
        while (queue.length && current()) {
          const {id} = queue.shift();
          if (!this.requests.has(id)) await this.#load(id, {inspectFirst: true, archived});
        }
      }));
    } catch (e) {
      if (current()) this.set({errors: {...this.state.errors, directory: message(e)}});
    } finally {
      await network;
      if (current()) this.set({loading: false});
    }
  }
  async #readNetworks(current) {
    if (!this.api.networks) return;
    try {
      const networks = await this.api.networks({});
      if (current()) this.set({networks, networkLoading: false});
    } catch (e) {
      if (current()) this.set({errors: {...this.state.errors, networks: message(e)}, networkLoading: false});
    }
  }
  /** Manual and automatic refreshes share one pending/error owner per machine. */
  probe(id, pathId) {
    return this.#load(id, {pathId});
  }
  async #load(id, {inspectFirst, archived, pathId}) {
    const token = Symbol();
    this.requests.set(id, token);
    const current = () => this.requests.get(id) === token;
    this.set({pending: {...this.state.pending, [id]: true}});
    try {
      if (inspectFirst) {
        const cached = await this.api.inspect({machine_id: id});
        if (!current()) return;
        this.remember(cached);
        if (archived) return;
      }
      const fresh = await this.api.refresh({machine_id: id, ...(pathId ? {path_id: pathId} : {})});
      if (current()) return this.remember(fresh, {refreshed: true, pathId});
    } catch (e) {
      if (!current()) return;
      if (pathId) {
        const pathErrors = {...this.state.pathErrors};
        pathErrors[id] = {...own(pathErrors, id), [pathId]: message(e)};
        this.set({pathErrors});
      } else {
        this.set({errors: {...this.state.errors, [errorKey(id)]: message(e)}});
      }
    } finally {
      if (current()) {
        this.requests.delete(id);
        this.set({pending: {...this.state.pending, [id]: false}});
      }
    }
  }
  remember(data, {refreshed = false, pathId} = {}) {
    const id = data.machine.id;
    const previous = own(this.state.cache, id);
    if (!refreshed && previous?.revision && previous.revision === data.revision) {
      // An inspect can finish after a probe. Keep newer evidence only on the same revision.
      const newer = (before, after) => before?.observedAt > (after?.observedAt ?? '') ? before : after;
      const paths = new Map(previous.connections?.map(c => [c.id, c.observation]));
      data = {...data,
        connections: data.connections?.map(c => ({...c, observation: newer(paths.get(c.id), c.observation)})),
        virtualMachine: newer(previous.virtualMachine, data.virtualMachine),
      };
    }
    const errors = {...this.state.errors};
    const pathErrors = {...this.state.pathErrors};
    const changed = previous && previous.revision !== data.revision;
    if (refreshed || changed || data.machine.archived) {
      delete errors[errorKey(id)];
      if (!changed && !data.machine.archived && pathId && own(pathErrors,id)) {
        pathErrors[id] = {...pathErrors[id]};
        delete pathErrors[id][pathId];
      } else {
        delete pathErrors[id];
      }
    }
    this.set({cache: {...this.state.cache, [id]: data}, errors, pathErrors});
    return data;
  }
}

/** Derive filter membership, the dot and its accessible description together. */
export function directoryRows(state, query = '', filter = 'all') {
  const needle = query.trim().toLowerCase();
  const rows = [];
  for (const row of state.rows) {
    const data = own(state.cache, row.id);
    if (needle && ![row.name, row.id, row.purpose, row.host, ...(row.aliases ?? []),
      ...(data?.connections ?? []).map(c => c.host)].some(value => value?.toLowerCase().includes(needle))) continue;
    const error = refreshError(state, row.id);
    const status = machineStatus(data, error);
    if (filter !== 'all' && filter !== status) continue;
    const pending = !!own(state.pending, row.id);
    rows.push({...row, status, pending, tooltip: machineTooltip(data, pending, error)});
  }
  return rows;
}

// Transport failures invalidate the display, not the last SSH observation.
// A failure refreshing one path must not mark a sibling connection offline.
function refreshError(state, id, pathId) {
  const paths = own(state.pathErrors, id) ?? {};
  return own(state.errors, errorKey(id)) ||
    (pathId ? own(paths, pathId) : Object.values(paths).join('\n'));
}

export function connectionView(state, id, connection) {
  const pending = !!own(state.pending, id);
  const error = refreshError(state, id, connection.id);
  const tooltip = error
    ? machineTooltip({connections:[connection]}, pending, error)
    : probeTooltip(connection.observation, pending);
  return {pending, tooltip, status: error ? 'attention' : connectionStatus(connection.observation)};
}

export function machineStatus(data, error) {
  const statuses = data?.connections?.map(c => connectionStatus(c.observation)) ?? [];
  const vm = data?.virtualMachine?.reachability;
  if (error || statuses.includes('attention') || vm === 'unreachable') return 'attention';
  if (statuses.includes('reachable') || vm === 'reachable') return 'reachable';
  return 'unknown';
}
export function connectionStatus(observation){return !observation?'unknown':observation.status==='reachable'?'reachable':'attention';}
export function probeTooltip(observation,pending=false){
  const label=!observation?'尚未检测':observation.status==='reachable'?'连接成功':observation.status==='execution_failed'?'SSH 已连接，执行检查失败':'连接失败';
  return [pending?'正在检测':label,pending?`上次结果：${label}`:'',observation?.message,
    observation?.observedAt?`检测时间：${new Date(observation.observedAt).toLocaleString()}`:'',
    observation?.lastSuccessAt?`上次成功：${new Date(observation.lastSuccessAt).toLocaleString()}`:''].filter(Boolean).join('\n');
}
export function machineTooltip(data,pending=false,error=''){
  const vm = data?.virtualMachine?.reachability;
  const paths = (data?.connections ?? []).map(c =>
    `${c.host}:${c.port}\n${probeTooltip(c.observation)}`);
  if (vm) paths.push(`虚拟机：${vm === 'reachable' ? '可达' : vm === 'unreachable' ? '不可达' : '状态未知'}`);
  if (!error && !paths.length) return pending ? '正在检测' : '尚未检测';
  return [
    pending ? '正在检测' : '',
    error ? `刷新失败：${error}` : '',
    (error || pending) && paths.length ? '上次记录：' : '',
    ...paths,
  ].filter(Boolean).join('\n\n');
}
export function connectionLabel(c,index){return c.label&&c.label!==c.id?c.label:`SSH${index?` · 连接 ${index+1}`:''}`;}
export function mentions(draft){return [...draft.matchAll(/(?:^|\s)@machine:([a-z0-9][a-z0-9_-]{0,63})(?=\s|$)/g)].map(m=>m[1]);}
/** Incomplete/unknown IDs are plain draft text, never an attached machine. */
export function resolvedMentions(draft,catalog){return [...new Set(mentions(draft))].filter(id=>Object.hasOwn(catalog,id)).map(id=>({id,name:catalog[id].name}));}
export function removeMention(draft,id){return draft.replace(new RegExp(`(^|\\s)@machine:${id}(?=\\s|$)`,'g'),'$1').replace(/ +$/,'');}
