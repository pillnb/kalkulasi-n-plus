const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('Index.html', 'utf8').replace(/\r\n/g, '\n');
assert.doesNotMatch(html, /<script\b[^>]*\bsrc=["'][^"']*xlsx/i,
  'SheetJS must not be fetched as a blocking page-load script');
assert.doesNotMatch(html, /window\.addEventListener\("load",\s*function\s*\(\)\s*\{\s*try\s*\{\s*refreshMasterDataStatus\(false\)/,
  'Master status should not add an Apps Script request to every initial page load');
assert.match(html, /nav-tab\[data-view="prep"\][\s\S]*?refreshMasterDataStatus\(false\)/,
  'Master status should load when Data Preparation is opened');
assert.match(html, /masterDataStatusLoadingV1_[\s\S]*?masterDataStatusLoadedV1_/,
  'Master status requests should be deduplicated after load and while in flight');
assert.match(html, /function onEnterPage\(\)\s*\{\s*if\(!built\)\{initPage\(\);return;\}/,
  'Email page initialization should happen on first entry');
assert.match(html, /function boot\(\)\s*\{\s*var tab=document\.querySelector\('\.nav-tab\[data-view="sendemail"\]'\);[\s\S]*?\n\s*\}/,
  'Email page should register deferred entry handling');
const emailBoot = html.match(/function boot\(\)\s*\{\s*var tab=document\.querySelector\('\.nav-tab\[data-view="sendemail"\]'\);[\s\S]*?\n\s*\}/);
assert.ok(emailBoot);
assert.doesNotMatch(emailBoot[0], /initPage\(\)/,
  'Email page should not initialize or fetch its template at startup');

const declarationStart = html.indexOf('window.ensureXlsxLoadedV1_ = window.ensureXlsxLoadedV1_ || (function () {');
assert.notEqual(declarationStart, -1, 'Lazy SheetJS loader is missing');
const declarationEnd = html.indexOf('})();', declarationStart);
assert.notEqual(declarationEnd, -1, 'Lazy SheetJS loader is incomplete');
const loaderSource = html.slice(declarationStart, declarationEnd + 5);

const appendedScripts = [];
const context = {
  window: {},
  document: {
    createElement(tagName) {
      assert.equal(tagName, 'script');
      return {};
    },
    head: {
      appendChild(script) {
        appendedScripts.push(script);
      }
    }
  },
  Promise,
  Error
};
vm.createContext(context);
vm.runInContext(loaderSource, context);

async function main() {
  const first = context.window.ensureXlsxLoadedV1_();
  const concurrent = context.window.ensureXlsxLoadedV1_();
  assert.equal(first, concurrent, 'Concurrent requests should share one library load');
  assert.equal(appendedScripts.length, 1, 'Only one script should be appended');
  assert.equal(appendedScripts[0].async, true, 'SheetJS script should load asynchronously');
  assert.match(appendedScripts[0].src, /xlsx@0\.18\.5\/dist\/xlsx\.full\.min\.js$/);

  const library = { version: '0.18.5' };
  context.window.XLSX = library;
  appendedScripts[0].onload();
  assert.equal(await first, library);
  assert.equal(await context.window.ensureXlsxLoadedV1_(), library,
    'Loaded library should be reused without another request');
  assert.equal(appendedScripts.length, 1);

  const retryScripts = [];
  const retryContext = {
    window: {},
    document: {
      createElement() { return {}; },
      head: { appendChild(script) { retryScripts.push(script); } }
    },
    Promise,
    Error
  };
  vm.createContext(retryContext);
  vm.runInContext(loaderSource, retryContext);
  const failed = retryContext.window.ensureXlsxLoadedV1_();
  retryScripts[0].onerror();
  await assert.rejects(failed, /Gagal memuat library Excel/);
  const retried = retryContext.window.ensureXlsxLoadedV1_();
  assert.equal(retryScripts.length, 2, 'Failed load should be retryable');
  retryContext.window.XLSX = library;
  retryScripts[1].onload();
  assert.equal(await retried, library);

  for (const signature of [
    'async function readFileAsync(file) {\n    await window.ensureXlsxLoadedV1_();',
    'async function readSndFeedbackFile_(file) {\n    await window.ensureXlsxLoadedV1_();',
    'async function parseSndWorkbookV32_(file, requestedArea){\n    await window.ensureXlsxLoadedV1_();',
    'await window.ensureXlsxLoadedV1_();\n      var plan=window.emailAttachmentPlanV17_'
  ]) {
    assert.ok(html.includes(signature), 'An Excel upload/export path does not ensure SheetJS is loaded');
  }
  const exportStart = html.indexOf('stageExporters.downloadStandard = async function(stage){');
  assert.notEqual(exportStart, -1, 'Standard export handler is missing');
  const exportHandler = html.slice(exportStart, exportStart + 1800);
  assert.ok(exportHandler.indexOf('await window.historicalMatrixV98_.ensureAll()') <
    exportHandler.indexOf('await window.ensureXlsxLoadedV1_()'),
  'Historical data must be complete before the standard export starts');
  assert.ok(exportHandler.includes('await window.ensureXlsxLoadedV1_()'),
    'Standard export must ensure SheetJS is loaded after historical data is ready');

  console.log('SheetJS loads on demand, concurrent callers share the load, and failed loads can retry.');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
