const assert = require('node:assert/strict');
const cp = require('node:child_process');
const fs = require('node:fs');

const html = fs.readFileSync('Index.html', 'utf8');
const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
  .filter(match => !/\bsrc\s*=/.test(match[1]));

scripts.forEach((match, index) => {
  const result = cp.spawnSync(process.execPath, ['--check'], {
    input: match[2],
    encoding: 'utf8'
  });
  assert.equal(result.status, 0, `Inline script ${index + 1}: ${result.stderr}`);
});

console.log(`${scripts.length} inline scripts pass node --check.`);
