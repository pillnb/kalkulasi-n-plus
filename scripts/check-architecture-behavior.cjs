const fs = require('node:fs');
const assert = require('node:assert/strict');
const {characterize} = require('./lib/frontend-characterization.cjs');
const fixture = 'scripts/fixtures/architecture-behavior.json';
(async () => {
  const timeout = setTimeout(() => { console.error('Characterization did not complete'); process.exit(1); }, 30000);
  const source = process.argv[2] === '--capture' ? '.refactor-baseline/architecture-v1/Index.html' : 'Index.html';
  const actual = await characterize(fs.readFileSync(source,'utf8'));
  if (process.argv[2] === '--capture') fs.writeFileSync(fixture,JSON.stringify(actual,null,2)+'\n');
  else assert.deepEqual(actual,JSON.parse(fs.readFileSync(fixture,'utf8')));
  console.log('PASS: ' + actual.length + ' characterized historical workflow, stage export and product-sort scenarios.');
  clearTimeout(timeout);
})().catch(error=>{console.error(error);process.exitCode=1;});
