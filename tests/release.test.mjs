import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import semver from 'semver';

const readManifest=async()=>JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
const satisfies=(version, range)=>semver.satisfies(version,range,{includePrerelease:true});

test('the host and its DSH peers cover the supported 0.2, 0.3 and 0.4 release lines',async()=>{
  const pkg=await readManifest();
  const accepted=['0.2.1-alpha.1','0.2.1-rc.2','0.2.1-rc.5','0.2.2-alpha.1','0.2.2-rc.5','0.2.3-alpha.2','0.2.3','0.2.9-beta.1','0.3.0-alpha.1','0.3.0-beta.1','0.3.0','0.3.1','0.4.0-alpha.1','0.4.0-rc.1','0.4.0','0.4.1'];
  const rejected=['0.2.0','0.2.1-alpha.0','0.3.0-0','0.3.0-alpha.0','0.4.0-0','0.4.0-alpha.0','0.5.0-0','0.5.0','1.0.0'];
  assert.ok(semver.validRange(pkg.engines.dsh));
  const declarations=[['engines.dsh',pkg.engines.dsh],...Object.entries(pkg.peerDependencies).filter(([key])=>key.startsWith('@deepseek-ai/dsh-'))];
  for(const [name,range] of declarations){
    for(const version of accepted) assert.ok(satisfies(version,range),`${name} unexpectedly rejects DSH ${version}`);
    for(const version of rejected) assert.ok(!satisfies(version,range),`${name} claims unsupported DSH ${version}`);
  }
  const lock=JSON.parse(await readFile(new URL('../package-lock.json',import.meta.url),'utf8')).packages[''];
  assert.deepEqual(lock.engines,pkg.engines);
  assert.deepEqual(lock.peerDependencies,pkg.peerDependencies);
});

test('npm peer resolution also admits the actual prereleases bundled by the tested hosts',async()=>{
  const {peerDependencies: peers}=await readManifest();
  for(const [name,range] of Object.entries(peers).filter(([key])=>key.startsWith('@deepseek-ai/dsh-'))){
    for(const version of ['0.2.1-rc.2','0.2.2-rc.5','0.2.3-alpha.2','0.3.0-alpha.1','0.4.0-alpha.1','0.4.0-rc.1']){
      assert.ok(semver.satisfies(version,range),`${name} is excluded by npm at ${version}`);
    }
  }
  assert.ok(semver.satisfies('4.2.0-alpha.1',peers['@deepseek-ai/cordis']));
  assert.ok(semver.satisfies('4.2.2-alpha.3',peers['@deepseek-ai/cordis']));
  assert.ok(semver.satisfies('3.20.0-alpha.1',peers['@deepseek-ai/schemastery']));
  assert.ok(semver.satisfies('3.20.2-alpha.3',peers['@deepseek-ai/schemastery']));
});

test('market Git installs build the same entry points as the release package', async () => {
  const pkg=await readManifest();
  // pnpm prepares a Git dependency before applying the package files list.
  // A prepack-only script leaves a successful install with missing modules.
  assert.equal(pkg.scripts.prepare,'npm run build');
  for(const dir of ['lib','machines/lib','apps/lib']) assert.ok(pkg.files.includes(dir),dir);
});

test('one standalone bundle, without migration utilities or legacy packages', async () => {
  const pkg=await readManifest();
  assert.equal(pkg.name,'dsh-control-studio');
  for (const [dep, versions] of Object.entries(pkg.peerDependencies)) {
    assert.ok(pkg.devDependencies[dep], `missing test version for ${dep}`);
    assert.ok(satisfies(pkg.devDependencies[dep],versions), `test version outside peer range for ${dep}`);
  }
  assert.equal(pkg.dsh.bundle.patch,'./cordis.patch.yml');
  const patch=await readFile(new URL('../cordis.patch.yml',import.meta.url),'utf8');
  assert.match(patch,/id: machine-apps/); // Stable config identity across the package rename.
  assert.match(patch,/name: dsh-control-studio/);
  for(const path of pkg.files) assert.doesNotMatch(path,/scripts\/profile|app-cards-v2|machine-mgmt-chips|evidence|RELEASE/);
  for(const name of Object.keys({...pkg.dependencies,...pkg.peerDependencies,...pkg.devDependencies})) assert.ok(!name.startsWith('@local/'));
});
