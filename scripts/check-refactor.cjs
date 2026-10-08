// Local development check; no build step or runtime dependency in Apps Script.
const fs = require('node:fs');
const vm = require('node:vm');
const cp = require('node:child_process');
const assert = require('node:assert/strict');

function loadFrontend(html) {
  const context = {
    console,
    document: {
      readyState: 'loading', addEventListener() {},
      getElementById() { return null; }, querySelector() { return null; },
      querySelectorAll() { return []; }
    },
    setTimeout() {}, setInterval() {}, clearTimeout() {}, clearInterval() {},
    addEventListener() {}
  };
  context.window = context;
  vm.createContext(context);
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (!/\bsrc\s*=/.test(match[1])) vm.runInContext(match[2], context);
  }
  return context;
}

const baselineRef = process.env.REFACTOR_BASELINE || '38ce81c';
const baseline = cp.execFileSync('git', ['show', `${baselineRef}:Index.html`], { encoding: 'utf8', maxBuffer: 4e6 });
const current = fs.readFileSync('Index.html', 'utf8');
assert.equal(current.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, ''),
  baseline.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, ''), 'HTML/CSS changed');
let scripts = 0;
for (const match of current.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
  if (/\bsrc\s*=/.test(match[1])) continue;
  const result = cp.spawnSync(process.execPath, ['--check'], { input: match[2], encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  scripts++;
}
cp.execFileSync(process.execPath, ['--check', 'Code.js']);
cp.execFileSync(process.execPath, ['--check', 'CalculationCore.js']);
const before = loadFrontend(baseline), after = loadFrontend(current);
for (const name of Object.keys(before)) {
  if (typeof before[name] === 'function') {
    assert.equal(typeof after[name], 'function', 'Lost frontend global: ' + name);
  }
}
console.log(`Backend and ${scripts} inline scripts parse; frontend globals and HTML/CSS preserved.`);
module.exports = { before, after, loadFrontend, baseline, current };
