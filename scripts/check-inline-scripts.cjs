const assert = require('node:assert/strict');
const cp = require('node:child_process');
const fs = require('node:fs');
const vm = require('node:vm');
const espree = require('espree');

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

const code = fs.readFileSync('Code.js', 'utf8');
const codeAst = espree.parse(code, { ecmaVersion: 'latest', range: true });
const compactNode = codeAst.body.find(node =>
  node.type === 'FunctionDeclaration' && node.id && node.id.name === 'trimRenderedHtmlComments_'
);
assert.ok(compactNode, 'Rendered HTML comment optimizer missing');
const compactSource = code.slice(...compactNode.range);
const compactContext = {};
vm.createContext(compactContext);
vm.runInContext(compactSource + '\nthis.compact=trimRenderedHtmlComments_;', compactContext);
const renderedFixture =
  '<html><!-- visible comment with <tag> -->' +
  '<style>.kept { color: red; /* remove this */ }</style>' +
  '<script>const value = "<!-- keep script text -->";</script>' +
  '<body>App &amp; data</body></html>';
const compactFixture = compactContext.compact(renderedFixture);
assert.equal(compactFixture.includes('visible comment'), false);
assert.equal(compactFixture.includes('remove this'), false);
assert.equal(compactFixture.includes('<!-- keep script text -->'), true, 'Script text must not be stripped');
assert.equal(compactFixture.includes('<body>App &amp; data</body>'), true);

console.log(`${scripts.length} inline scripts pass node --check.`);
