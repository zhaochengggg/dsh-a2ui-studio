/** Install the real tarball using the host's unmodified CLI in a fresh DSH_HOME. */
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const [bin,archive]=process.argv.slice(2).map(path=>resolve(path));
if(!bin||!archive) throw new Error('Usage: node tests/dsh-runtime-smoke.mjs <dsh/lib/bin.js> <local.tgz>');
const root=await mkdtemp(join(tmpdir(),'dsh-control-studio-smoke-'));
const home=join(root,'home');
// Keep the disposable browser fixture out of first-run sign-in without
// inheriting a developer's real credential. No model requests are made.
const env={...process.env,DSH_HOME:home,CI:'true',DEEPSEEK_API_KEY:'sk-test-placeholder'};
const safe=s=>String(s).replace(/([?&]token=)[^\s"'&]+/giu,'$1[redacted]');
const cwd=root;
const run=(args,timeout=180000)=>{
  const result=spawnSync(process.execPath,[bin,...args],{env,cwd,encoding:'utf8',timeout,windowsHide:true,maxBuffer:8*1024*1024});
  if(result.error||result.status!==0) throw new Error(`${args.slice(0,3).join(' ')} failed: ${safe(result.error??`${result.stdout}\n${result.stderr}`).slice(-4800)}`);
  return result.stdout;
};
let server, logs='';
try {
  const runtime=JSON.parse(await readFile(join(dirname(bin),'..','package.json'),'utf8')).version;
  console.log(`Testing DSH ${runtime} (${process.platform}, Node ${process.version})`);
  run(['plugin','--profile','web','add','-w',archive,'--allow-build=esbuild',`--registry=${process.env.DSH_SMOKE_REGISTRY??'https://registry.npmjs.org'}`]);
  assert.match(run(['--profile','web','--dump-config'],45000),/machine-apps/);

  const allocator=createServer();
  allocator.listen(0,'127.0.0.1');
  await once(allocator,'listening');
  const port=allocator.address().port;
  await new Promise((ok,fail)=>allocator.close(error=>error?fail(error):ok()));
  const base=`http://127.0.0.1:${port}`;
  server=spawn(process.execPath,[bin,'--profile','web','--host','127.0.0.1','--port',String(port),'--no-open'],{env,cwd,windowsHide:true,stdio:['ignore','pipe','pipe']});
  server.stdout.on('data',data=>{logs=(logs+data.toString()).slice(-256000)});
  server.stderr.on('data',data=>{logs=(logs+data.toString()).slice(-256000)});
  const fetchLocal=(path,init)=>fetch(base+path,{...init,signal:AbortSignal.timeout(4000)});
  const expires=Date.now()+45000;
  let cookie='',html;
  while(Date.now()<expires&&server.exitCode===null){
    try {
      const token=logs.match(/[?&]token=([A-Za-z0-9_-]+)/)?.[1];
      if(token&&!cookie){
        const login=await fetchLocal(`/?token=${token}`,{redirect:'manual'});
        cookie=login.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
      }
      const page=await fetchLocal('/',{headers:cookie?{cookie}:{}});
      if(page.ok){html=await page.text();break;}
    } catch { /* Waiting for the child to finish booting. */ }
    await delay(175);
  }
  assert.match(html??'',/dsh-control-studio/,'Web UI did not advertise the installed Client plugin');
  const catalog='/app-card-extensions/catalog.json';
  // DSH can serve the HTML shell before the plugin registers its routes.
  // Check admission only after the authenticated endpoint is actually live.
  const readCatalog=()=>fetchLocal(catalog,{headers:cookie?{cookie}:{}});
  let catalogResponse=await readCatalog();
  while(Date.now()<expires && server.exitCode===null &&
        (catalogResponse.status===404 || (catalogResponse.ok && catalogResponse.headers.get('content-type')?.startsWith('text/html')))){
    await catalogResponse.body?.cancel();
    await delay(175);
    catalogResponse=await readCatalog();
  }
  assert.equal(catalogResponse.status,200,'Application extensions must load');
  assert.match((await catalogResponse.json()).generation,/^[a-f0-9]{64}$/);
  if(cookie)assert.ok([401,403].includes((await fetchLocal(catalog)).status),'Anonymous catalog access must be denied');
  const call=async(method,args)=>{
    const r=await fetchLocal(`/api/${method}`,{method:'POST',headers:{'content-type':'application/json',origin:base,...cookie?{cookie}:{}},
      body:JSON.stringify({type:'client-request',rpcId:randomUUID(),method,payload:{args}})});
    assert.equal(r.status,200,`${method}: HTTP ${r.status}`);
    const {result}=await r.json();
    assert.equal(result?.ok,true,`${method}: ${safe(result?.error?.message??JSON.stringify(result?.error))}`);
    return result.value;
  };
  // This writes only to the disposable fixture home, with no SSH paths or model calls.
  await call('machineMgmt/manage',{args:{action:'create',machine_id:'compat-test',machine:{name:'Compatibility fixture',connections:[]}}});
  const listing=await call('machineMgmt/list',{args:{}});
  assert.ok(listing.machines.some(machine=>machine.id==='compat-test'));
  const cards=await call('appCards/read',{machineId:'compat-test'});
  assert.equal(cards.declaration,null);
  console.log('PASS: normal installation, enabled bundle, loaded web client, machine registration and application-card API');
  // Required on representative Linux CI hosts; optional for local CLI-only runs.
  if(process.env.DSH_SMOKE_PLAYWRIGHT){
    // A fresh Linux profile may have no default workspace. Without one the
    // composer mounts read-only, even after the first-run notice is gone.
    await call('workspace/create',{request:{path:root}});
    await call('machineMgmt/manage',{args:{action:'create',machine_id:'compat-long',machine:{name:'Long computer name '.repeat(5).trim(),connections:[]}}});
    const {verifyHostUi}=await import('./host-ui.mjs');
    const {chromium}=createRequire(import.meta.url)(process.env.DSH_SMOKE_PLAYWRIGHT);
    const browser=await chromium.launch({headless:true,executablePath:process.env.DSH_SMOKE_BROWSER});
    try {
      for(const colorScheme of ['light','dark']){
        const context=await browser.newContext({colorScheme,reducedMotion:'reduce',viewport:{width:1280,height:840}});
        if(cookie)await context.addCookies(cookie.split('; ').map(entry=>{
          const i=entry.indexOf('=');return {name:entry.slice(0,i),value:entry.slice(i+1),url:base};
        }));
        const page=await context.newPage();
        page.setDefaultTimeout(12000);
        await page.goto(base,{waitUntil:'domcontentloaded',timeout:15000});
        await verifyHostUi(page);
        console.log(`PASS: composer mentions, native sidebar parity and computer panel (${colorScheme} preference)`);
        await context.close();
      }
    } finally {await browser.close();}
  }
} catch(error) {
  console.error(safe(error),safe(logs).slice(-5000));
  process.exitCode=1;
} finally {
  if(server&&server.exitCode===null&&server.signalCode===null){
    const ended=once(server,'exit');
    server.kill();
    await Promise.race([ended,delay(2000)]);
    if(server.exitCode===null&&server.signalCode===null)server.kill('SIGKILL');
  }
  await rm(root,{recursive:true,force:true,maxRetries:4,retryDelay:200});
}
