const assert = require('node:assert/strict');
const vm = require('node:vm');
const espree = require('espree');
const cp = require('node:child_process');
const { after } = require('./check-refactor.cjs');
const baseline = cp.execFileSync('git', ['show', 'b8871bf:Index.html'], {
  encoding: 'utf8', maxBuffer: 4e6
});

const names = {
  numberOrZero: ['nV4_', 'v15N_', 'numV16_', 'v17Num', 'num28', 'num29']
};
const samples = [undefined, null, '', 0, -0, false, true, '  ', '12', -2,
  'bad', NaN, Infinity, -Infinity, [], [1], {}, '&<>"\'', 'A &amp; B', 'é 日本語', Symbol('x')];
let comparisons = 0;
function outcome(fn, value) {
  try { return { value: fn(value) }; }
  catch (error) { return { error: error.name }; }
}
for (const match of baseline.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
  if (/\bsrc\s*=/.test(match[1])) continue;
  const source = match[2];
  const ast = espree.parse(source, { ecmaVersion: 'latest', range: true });
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'FunctionDeclaration') {
      const canonical = Object.keys(names).find(key => names[key].includes(node.id.name));
      if (canonical) {
        const original = vm.runInNewContext('(' + source.slice(...node.range) + ')');
        for (const value of samples) {
          assert.deepEqual(outcome(after[canonical], value), outcome(original, value), node.id.name);
          comparisons++;
        }
      }
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') visit(value);
    }
  }
  visit(ast);
}
assert.equal(comparisons, 6 * samples.length);
console.log(`${comparisons} primitive behavior comparisons passed, including thrown errors.`);
