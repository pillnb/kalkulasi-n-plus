const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  ROOT,
  loadEngineContext,
  runCurrentScenario
} = require('./lib/calculation-characterization-harness.cjs');

const fixtureDir = path.join(ROOT, 'scripts', 'fixtures');
const input = JSON.parse(fs.readFileSync(path.join(fixtureDir, 'calculation-characterization-input.json'), 'utf8'));
const expected = JSON.parse(fs.readFileSync(path.join(fixtureDir, 'calculation-characterization-expected-v84.json'), 'utf8'));
assert.equal(input.version, expected.version);
assert.equal(input.scenarios.length, expected.scenarios.length);

const context = loadEngineContext();
input.scenarios.forEach((scenario, index) => {
  assert.equal(scenario.id, expected.scenarios[index].id);
  assert.deepStrictEqual(
    runCurrentScenario(context, scenario),
    expected.scenarios[index].result,
    `Current calculation characterization changed: ${scenario.id}`
  );
});

const coverage = new Set(input.scenarios.flatMap(item => item.coverage));
[
  'normal calculation','identical repeated Target Qty','blank Target Qty',
  'inconsistent repeated Target Qty','numeric Target OGM','blank Target OGM',
  'zero Target OGM','Range Sales HIGH boundary','Range Sales MIDDLE boundary',
  'Range Sales LOW boundary','missing SPD','NASIONAL','TITIP','promo TTM',
  'promo RPM','promo HAP','promo PHPIN','promo JSM','lower rule','upper warning',
  'category rule','buyer warning','tag rule','rule conflict','missing product master',
  'missing store master'
].forEach(label => assert.ok(coverage.has(label), `Missing fixture coverage: ${label}`));

console.log(`${input.scenarios.length} frozen calculation characterization scenarios pass.`);
