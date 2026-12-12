import {test} from 'node:test';
import assert from 'node:assert/strict';
import {globSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';

const root = fileURLToPath(new URL('../',import.meta.url));
const studioFiles = ext => globSync(['machines/**/*.'+ext, 'apps/src/client/**/*.'+ext],{cwd:root});
const read = file => readFileSync(join(root,file),'utf8');

test('first-party controls opt in to shared states; never rely on a parent resetting every input',()=>{
  const files = studioFiles('{jsx,tsx}');
  assert.ok(files.length);
  for(const file of files) {
    const source = read(file);
    assert.doesNotMatch(source, /<button\b/, file+': use Button or IconButton from shared/ui.tsx');
    for(const [tag] of source.matchAll(/<(?:input|select|textarea)\b[^>]*>/g)){
      assert.match(tag, /\bdata-mgmt-field\b/, file+': opt fields into the shared control styles');
    }
  }
});
test('feature styles do not redefine button states or the host hover palette',()=>{
  const files = studioFiles('css');
  assert.ok(files.length);
  for(const file of files){
    const css = read(file);
    assert.doesNotMatch(css, /--dsw-alias-interactive-bg-/, file+': use the shared interaction tokens');
    assert.doesNotMatch(css, /\bbutton[^{},]*:(?:hover|focus-visible|active|disabled)\b/, file+': button states live in shared/ui.css');
  }
});
