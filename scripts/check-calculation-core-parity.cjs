const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const espree = require('espree');
const eslintScope = require('eslint-scope');
const {
  ROOT,
  loadEngineContext,
  runCurrentScenario,
  runCoreScenario
} = require('./lib/calculation-characterization-harness.cjs');

const fixtureDir = path.join(ROOT, 'scripts', 'fixtures');
const input = JSON.parse(fs.readFileSync(path.join(fixtureDir, 'calculation-characterization-input.json'), 'utf8'));
const expected = JSON.parse(fs.readFileSync(path.join(fixtureDir, 'calculation-characterization-expected-v84.json'), 'utf8'));
const coreSource = fs.readFileSync(path.join(ROOT, 'CalculationCore.js'), 'utf8');

[
  'SpreadsheetApp','DriveApp','CacheService','PropertiesService','LockService',
  'Session','google.script.run'
].forEach(name => assert.equal(coreSource.includes(name), false, `Pure core references ${name}`));

const ast = espree.parse(coreSource, { ecmaVersion:'latest', sourceType:'script', range:true });
const forbiddenIdentifiers = new Set(['document','window']);
(function visit(node) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'Identifier') {
    assert.equal(forbiddenIdentifiers.has(node.name), false, `Pure core references ${node.name}`);
  }
  Object.values(node).forEach(value => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object' && value.type) visit(value);
  });
})(ast);
const declaration = ast.body.find(node => node.type === 'FunctionDeclaration' && node.id.name === 'calculateProjectCore');
assert.ok(declaration, 'calculateProjectCore is missing');
assert.deepEqual(declaration.params.map(param => param.name), ['input','observer']);
const allowedGlobals = new Set([
  'Array','Boolean','Date','Error','JSON','Math','Number','Object','RegExp','Set',
  'String','isFinite','isNaN','parseFloat','parseInt','undefined'
]);
const unresolved = eslintScope.analyze(ast, { ecmaVersion:2022, sourceType:'script' })
  .globalScope.through.map(reference => reference.identifier.name)
  .filter(name => !allowedGlobals.has(name));
assert.deepStrictEqual([...new Set(unresolved)].sort(), [], 'Pure core has undeclared runtime dependencies');

const context = loadEngineContext();
input.scenarios.forEach((scenario, index) => {
  const frozen = expected.scenarios[index].result;
  const current = runCurrentScenario(context, scenario);
  const core = runCoreScenario(context, scenario);
  assert.deepStrictEqual(current, frozen, `Server wrapper differs from frozen baseline: ${scenario.id}`);
  assert.deepStrictEqual(core, frozen, `Pure core differs from frozen baseline: ${scenario.id}`);
  assert.deepStrictEqual(core, current, `Pure/server parity failed: ${scenario.id}`);
});

console.log(`${input.scenarios.length} scenarios have exact frozen, server-wrapper, and pure-core parity.`);
