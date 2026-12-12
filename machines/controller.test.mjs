import {test} from 'node:test';import assert from 'node:assert/strict';
import {DirectoryController,connectionView,directoryRows,machineStatus,connectionLabel,mentions,resolvedMentions,removeMention} from './controller.mjs';
test('only complete registered references become stable named chips',()=>{const catalog={'dsh-m4-vm':{name:'测试虚拟机'},hello:{name:'主机'}};assert.deepEqual(resolvedMentions('@machine:dsh-m4-vm ',catalog),[{id:'dsh-m4-vm',name:'测试虚拟机'}]);for(let n=1;n<'dsh-m4-vm'.length;n++)assert.deepEqual(resolvedMentions('@machine:'+'dsh-m4-vm'.slice(0,n),catalog),[]);assert.deepEqual(resolvedMentions('@machine:ghost',catalog),[]);assert.deepEqual(resolvedMentions('@machine:hello @machine:hello',catalog),[{id:'hello',name:'主机'}]);assert.deepEqual(resolvedMentions('@machine:hello @machine:dsh-m4-v',catalog),[{id:'hello',name:'主机'}]);});
const data=id=>({machine:{id},connections:[]});
test('open refreshes every machine once; concurrency is bounded',async()=>{let running=0,max=0,count=0;const c=new DirectoryController({list:async()=>({machines:Array.from({length:7},(_,i)=>({id:String(i)})),errors:[]}),inspect:async({machine_id})=>data(machine_id),refresh:async({machine_id})=>{running++;max=Math.max(max,running);count++;await new Promise(r=>setTimeout(r,5));running--;return data(machine_id);}});await c.refresh(false,true);assert.equal(count,7);assert.equal(max,3);assert.equal(c.state.openKey,1);assert.equal(c.state.loading,false);assert.equal(Object.keys(c.state.cache).length,7);});
test('failed refresh preserves cached facts and other successful machines',async()=>{const c=new DirectoryController({list:async()=>({machines:[{id:'a'},{id:'b'}],errors:[]}),inspect:async({machine_id})=>data(machine_id),refresh:async({machine_id})=>{if(machine_id==='a')throw Error('offline');return {...data(machine_id),fresh:true};}});await c.refresh();assert.equal(c.state.cache.a.machine.id,'a');assert.equal(c.state.errors.a,'offline');assert.equal(c.state.cache.b.fresh,true);});
test('close invalidates late replies',async()=>{let resolve;const c=new DirectoryController({list:()=>new Promise(r=>resolve=r)});const pending=c.refresh();c.close();resolve({machines:[{id:'late'}],errors:[]});await pending;assert.deepEqual(c.state.rows,[]);assert.equal(c.state.loading,false);});
test('archived entries never probe',async()=>{const c=new DirectoryController({list:async()=>({machines:[{id:'a'}],errors:[]}),inspect:async()=>data('a'),refresh:()=>{throw Error('must not call');}});await c.refresh(true);assert.equal(c.state.cache.a.machine.id,'a');});
test('connection labels never leak auto-generated IDs',()=>{assert.equal(connectionLabel({id:'inspect',label:'inspect'},0),'SSH');assert.equal(connectionLabel({id:'inspect',label:'内网'},0),'内网');});
test('mentions synchronize from actual draft and remove exact identifiers only',()=>{const draft='hi @machine:hello\n@machine:hello-2 end';assert.deepEqual(mentions(draft),['hello','hello-2']);assert.equal(removeMention(draft,'hello'),'hi \n@machine:hello-2 end');assert.deepEqual(mentions(''),[]);});
test('status prioritizes failing paths and VM reachability',()=>{assert.equal(machineStatus({connections:[{observation:{status:'reachable'}},{observation:{status:'unreachable'}}]}),'attention');assert.equal(machineStatus({virtualMachine:{reachability:'reachable'}}),'reachable');});
test('late previous generation cannot overwrite newer directory',async()=>{let resolve;let calls=0;const c=new DirectoryController({list:()=>++calls===1?new Promise(r=>resolve=r):Promise.resolve({machines:[{id:'new'}],errors:[]}),inspect:async({machine_id})=>data(machine_id),refresh:async({machine_id})=>data(machine_id)});const first=c.refresh();await c.refresh();resolve({machines:[{id:'old'}],errors:[]});await first;assert.deepEqual(c.state.rows,[{id:'new'}]);assert.equal(c.state.cache.old,undefined);});
test('list failure retains visible directory and loaded data',async()=>{const c=new DirectoryController({list:async()=>{throw Error('offline');}});c.set({rows:[{id:'a'}],cache:{a:data('a')}});await c.refresh();assert.equal(c.state.rows[0].id,'a');assert.equal(c.state.cache.a.machine.id,'a');assert.equal(c.state.errors.directory,'offline');});

const connected = (status = 'reachable', observedAt = '2026-01-01T00:00:00Z') => ({
  ...data('a'), revision: 'r1',
  connections: [{id: 'ssh', host: 'internal.test', port: 22, observation: {status, observedAt}}],
});

test('filter membership, dot and hover are the same projection, including failed refreshes', () => {
  const c = new DirectoryController({});
  c.set({
    rows: [{id: 'a', name: 'Office', aliases: ['GPU']}, {id: 'vm'}, {id: 'constructor'}],
    cache: {a: connected(), vm: {virtualMachine: {reachability: 'reachable'}}},
    errors: {a: 'connection lost'}, pending: {a: true},
  });
  c.remember(connected());
  const [row] = directoryRows(c.state, ' gPu ', 'attention');
  assert.equal(row.status, 'attention');
  assert.equal(row.pending, true);
  assert.match(row.tooltip, /正在检测/);
  assert.match(row.tooltip, /刷新失败：connection lost/);
  assert.match(row.tooltip, /上次记录/);
  assert.deepEqual(directoryRows(c.state, 'internal.test'), [row]);
  assert.deepEqual(directoryRows(c.state, '', 'reachable').map(m => m.id), ['vm']);
  assert.match(directoryRows(c.state, 'vm')[0].tooltip, /虚拟机：可达/);
  assert.deepEqual(directoryRows(c.state, '', 'unknown').map(m => m.id), ['constructor']);
  c.remember(connected(), {refreshed: true});
  assert.equal(directoryRows(c.state, 'Office', 'reachable')[0].status, 'reachable');
  assert.equal(c.state.errors.a, undefined);
});

test('a late inspection cannot replace newer observations or carry them to a changed path', () => {
  const c = new DirectoryController({});
  const fresh = connected('reachable', '2026-01-01T01:00:00Z');
  c.remember(fresh, {refreshed: true});
  const result = c.remember({...connected('unreachable'), notes: 'updated'});
  assert.equal(result.notes, 'updated');
  assert.equal(result.connections[0].observation.status, 'reachable');
  assert.equal(c.state.cache.a, result);
  const edited = c.remember({...connected('unreachable'), revision: 'r2'});
  assert.equal(edited.connections[0].observation.status, 'unreachable');
});

test('a newer manual refresh owns pending status, cache and errors over an older batch probe', async () => {
  const batch = Promise.withResolvers(), started = Promise.withResolvers(), manual = Promise.withResolvers();
  const c = new DirectoryController({
    list: async () => ({machines: [{id: 'a'}], errors: []}),
    inspect: async () => connected(),
    refresh: ({path_id}) => {
      if (path_id === 'ssh') return manual.promise;
      started.resolve();
      return batch.promise;
    },
  });
  const opening = c.refresh();
  await started.promise;
  const explicit = c.probe('a', 'ssh');
  batch.reject(new Error('late error'));
  await opening;
  assert.equal(c.state.pending.a, true);
  assert.equal(c.state.errors.a, undefined);
  manual.resolve(connected('unreachable'));
  assert.equal(await explicit, c.state.cache.a);
  assert.equal(c.state.pending.a, false);
  assert.equal(directoryRows(c.state)[0].status, 'attention');
});

test('failed probe remains red through inspection and retries, then clears on success', async () => {
  let fail = true;
  const retry = Promise.withResolvers();
  const c = new DirectoryController({
    list: async () => ({machines: [{id: 'a'}], errors: []}),
    inspect: async () => connected(),
    refresh: async () => { if (fail) throw new Error('timeout'); return retry.promise; },
  });
  await c.refresh();
  fail = false;
  const refreshing = c.refresh();
  assert.equal(directoryRows(c.state)[0].status, 'attention');
  retry.resolve(connected());
  await refreshing;
  assert.equal(directoryRows(c.state)[0].status, 'reachable');
  const late = Promise.withResolvers();
  c.api.refresh = () => late.promise;
  const manual = c.probe('a');
  c.close();
  late.resolve(connected('unreachable'));
  assert.equal(await manual, undefined);
  assert.equal(directoryRows(c.state)[0].status, 'reachable');
});

test('network loading/error is independent of the list and ignores superseded requests', async () => {
  const old = Promise.withResolvers();
  const c = new DirectoryController({
    list: async () => { throw new Error('list failed'); },
    networks: () => old.promise,
  });
  const first = c.refresh();
  assert.equal(c.state.networkLoading, true);
  c.api.networks = async () => { throw new Error('network failed'); };
  await c.refresh();
  old.resolve({networks: [{name: 'stale'}]});
  await first;
  assert.equal(c.state.networkLoading, false);
  assert.equal(c.state.errors.networks, 'network failed');
  assert.equal(c.state.errors.directory, 'list failed');
  assert.equal(c.state.networks, null);
  c.api.networks = async () => ({networks: []});
  await c.refresh();
  assert.equal(c.state.networkLoading, false);
  assert.equal(c.state.errors.networks, undefined);
  assert.deepEqual(c.state.networks.networks, []);
});

test('detail and directory distinguish stale evidence, failed paths and profile changes',async()=>{
  let fail = true;
  const controller = new DirectoryController({refresh:async()=>{if(fail)throw Error('RPC offline');return record;}});
  const record = connected();
  const primary = record.connections[0], backup = {...primary, id:'backup'};
  record.connections.push(backup);
  controller.set({rows:[record.machine]});
  controller.remember(record);
  await controller.probe('a','backup');
  assert.equal(directoryRows(controller.state)[0].status,'attention');
  const view = path=>connectionView(controller.state,'a',path);
  assert.equal(view(primary).status,'reachable');
  assert.equal(view(backup).status,'attention');
  assert.match(view(backup).tooltip,/RPC offline[\s\S]*上次记录[\s\S]*连接成功/);
  fail=false;
  await controller.probe('a','ssh');
  assert.equal(view(backup).status,'attention');
  await controller.probe('a','backup');
  assert.equal(view(backup).status,'reachable');
  fail=true;
  await controller.probe('a');
  assert.equal(view(primary).status,'attention');
  controller.remember({...record,revision:'edited',connections:[]});
  assert.equal(directoryRows(controller.state)[0].status,'unknown');
});
