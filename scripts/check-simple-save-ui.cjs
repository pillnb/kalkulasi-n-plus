// Exercise the shipped script scopes and Save UI, not extracted/stubbed helpers.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const espree = require('espree');
const eslintScope = require('eslint-scope');
const zlib = require('node:zlib');

const scripts = [...fs.readFileSync('Index.html', 'utf8')
  .matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
  .filter(match => !/\bsrc\s*=/.test(match[1])).map(match => match[2]);

function missingSaveDependencies(parts) {
  const source = parts.join('\n;\n');
  const saveIndex = parts.findIndex(part => part.includes('async function saveProjectSimpleV70_'));
  assert.ok(saveIndex >= 0, 'Active Save script missing');
  const start = parts.slice(0, saveIndex).reduce((sum, part) => sum + part.length + 3, 0);
  const end = start + parts[saveIndex].length;
  const ast = espree.parse(source, { ecmaVersion:2022, range:true });
  const globals = new Set([...vm.runInNewContext('Object.getOwnPropertyNames(globalThis)'),
    'window', 'document', 'google', 'console', 'setTimeout', 'clearTimeout',
    'setInterval', 'clearInterval', 'requestAnimationFrame', 'CompressionStream',
    'TextEncoder', 'Blob', 'Response', 'btoa']);
  // Other scripts deliberately export browser globals through window.name.
  (function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' &&
        node.left.object.name === 'window' && !node.left.computed) globals.add(node.left.property.name);
    Object.values(node).forEach(value => Array.isArray(value) ? value.forEach(visit) : visit(value));
  })(ast);
  return [...new Set(eslintScope.analyze(ast, { ecmaVersion:2022, sourceType:'script', optimistic:true })
    .globalScope.through.filter(ref => ref.identifier.range[0] >= start &&
      ref.identifier.range[0] < end && !globals.has(ref.identifier.name))
    .map(ref => ref.identifier.name))];
}

function createDocument() {
  const elements = new Map(), steps = [], percentages = [];
  function element(tag) {
    const classes = new Set();
    const el = { tagName:tag, style:{}, attributes:{}, children:[],
      classList:{
        add(name) { classes.add(name); }, remove(name) { classes.delete(name); },
        contains(name) { return classes.has(name); },
        toggle(name, on) { if (on) classes.add(name); else classes.delete(name); }
      },
      appendChild(child) { this.children.push(child); if (child.id) elements.set(child.id, child); },
      insertBefore(child) { this.appendChild(child); },
      getAttribute(name) { return this.attributes[name] ?? null; },
      set textContent(value) {
        this.text = String(value);
        if (this.id === 'sp65Pct') percentages.push(this.text);
      },
      get textContent() { return this.text || ''; },
      set innerHTML(value) {
        this.html = String(value);
        // Only DOM operations needed by the actual Save panel and status/button UI.
        for (const match of this.html.matchAll(/<([\w-]+)\b([^>]*)>/g)) {
          const child = element(match[1]);
          for (const attr of match[2].matchAll(/([\w-]+)="([^"]*)"/g)) child.attributes[attr[1]] = attr[2];
          child.id = child.attributes.id;
          if (child.id) elements.set(child.id, child);
          if (child.attributes['data-step']) steps.push(child);
        }
      },
      get innerHTML() { return this.html || ''; }
    };
    return el;
  }
  const document = {
    head:element('head'), body:element('body'), createElement:element,
    getElementById:id => elements.get(id) || null,
    querySelectorAll:selector => selector === '#sp65Steps .sp65-step' ? steps : [],
    querySelector() { return null; }, addEventListener() {}, readyState:'loading'
  };
  for (const id of ['statusAlert', 'saveStatusIndicator', 'saveStatusText',
    'btnSaveProject', 'btnSaveFromReview', 'btnSaveTopV40']) {
    const el = element('div'); el.id = id; document.body.appendChild(el);
  }
  const saveProgressStyle = element('template');
  saveProgressStyle.id = 'saveProgressStyleV65Source';
  saveProgressStyle.content = {
    firstElementChild:{ textContent:'' }
  };
  document.body.appendChild(saveProgressStyle);
  return { document, percentages, steps };
}

function loadApp() {
  const errors = [], calls = [];
  const context = {
    console:{ info() {}, warn() {}, log() {}, error(...args) { errors.push(args); } },
    document:{ readyState:'loading', addEventListener() {}, getElementById() { return null; },
      querySelector() { return null; }, querySelectorAll() { return []; } },
    setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {}, addEventListener() {}
  };
  context.window = context;
  vm.createContext(context);
  scripts.forEach((script, index) => vm.runInContext(script, context, { filename:`Index.inline-${index + 1}.js` }));
  const ui = createDocument();
  context.document = ui.document;
  context.setTimeout = setTimeout;
  context.clearTimeout = clearTimeout;
  // Model Apps Script's immutable runners; all application helpers stay real.
  function runner(success = () => {}, failure = error => { throw error; }) {
    return new Proxy({}, { get(_, name) {
      if (name === 'withSuccessHandler') return handler => runner(handler, failure);
      if (name === 'withFailureHandler') return handler => runner(success, handler);
      return (...args) => {
        calls.push({ name, args });
        try { success(app.server(name, args)); } catch (error) { failure(error); }
      };
    } });
  }
  context.google = { script:{ run:runner() } };
  const state = vm.runInContext('state', context);
  Object.assign(state, { currentProjectId:'PROJECT', isDirty:true, rows:[], saveRevisionV71:0 });
  const app = { context, state, errors, calls, ...ui, server(name) {
    if (name === 'beginProjectSimpleSaveV70') return { success:true, saveToken:'token', chunkSize:5000 };
    if (name === 'finishProjectSimpleSaveV70') return { success:true, count:state.rows.length, cleanupToken:'cleanup' };
    assert.ok(['appendProjectSimpleSaveV70', 'abortProjectSimpleSaveV70', 'cleanupProjectSimpleSaveV71'].includes(name), name);
    return { success:true };
  } };
  return app;
}

async function save(app) {
  let timer;
  try {
    await Promise.race([app.context.saveProjectManually(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Save UI timed out')), 15000);
    })]);
  } finally { clearTimeout(timer); }
}

async function main() {
  const app = loadApp();
  app.state.rows = Array.from({ length:102372 }, (_, i) => ({ id:'R' + i, branchCode:'B',
    base:{ kdStore:'S' + i }, plu:'P', nCalculated:i % 20, nAdjusted:i % 20 + 100, nFinal:i % 20,
    status:'NORMAL', distributionType:'NASIONAL', targetOgm:i === 0 ? null : 100, targetBranch:'TB',
    targetQtyCabang:i === 0 ? null : 500, targetQtyToko:i % 7, c2:i === 0 ? null : 17 }));
  await save(app);
  assert.equal(app.errors.length, 0, 'Save logged an unexpected error');
  assert.equal(app.state.saveInProgress, false);
  assert.equal(app.state.isDirty, false);
  assert.equal(app.calls.filter(call => call.name === 'appendProjectSimpleSaveV70').length, 21);
  const firstChunk = app.calls.find(call => call.name === 'appendProjectSimpleSaveV70').args[3];
  assert.equal(firstChunk[0][5], 0, 'Target Qty Toko must be included in saved baseline');
  assert.equal(firstChunk[0][6], 100, 'N+ Adjusted must be included in saved baseline');
  assert.equal(firstChunk[0][7], 0, 'N+ Final must be included in saved baseline');
  const compactContext = JSON.parse(firstChunk[0][10]);
  assert.equal(compactContext.status, 'NORMAL', 'Older servers receive self-contained full context');
  assert.equal(compactContext.distributionType, 'NASIONAL');
  assert.equal(compactContext.staticFlagsJson, '[]');
  assert.equal(compactContext.ruleBoundsJson, '{}');
  const targetRows = app.calls.find(call => call.name === 'finishProjectSimpleSaveV70').args[2];
  assert.deepEqual(Array.from(targetRows[0]), ['B','TB','P','',100,17,500],
    'OGM, Target Branch, C2, and Target Qty Cabang must be included in saved metadata');
  // New transport negotiates JSON with both row and serialized-character bounds.
  // Keep the preceding 21-batch test for an already-open legacy server/client.
  const fast = loadApp();
  Object.assign(fast.context, {
    CompressionStream, TextEncoder, Blob, Response, btoa
  });
  fast.state.rows = app.state.rows;
  const fastServer = fast.server;
  fast.server = (name, args) => name === 'beginProjectSimpleSaveV70'
    ? {success:true, saveToken:'token', chunkSize:10000, baselineEncoding:'JSON_ROWS_V80', maxChunkChars:4000000, gzipTransport:true, contextEncoding:'SHARED_CONTEXT_V82'}
    : fastServer(name, args);
  await save(fast);
  assert.equal(fast.errors.length, 0);
  const fastCalls = fast.calls.filter(call => call.name === 'appendProjectSimpleSaveV70');
  assert.equal(fastCalls.length, 11, '102,372 ordinary rows should need 11 rather than 21 RPCs');
  let received = 0, totalRawChars = 0, totalCompressedChars = 0;
  for (const call of fastCalls) {
    assert.equal(typeof call.args[3], 'string');
    assert.ok(call.args[3].length <= 4000000);
    assert.ok(call.args[3].startsWith('GZIP_JSON_ROWS_V81:'));
    const json = zlib.gunzipSync(Buffer.from(
      call.args[3].slice('GZIP_JSON_ROWS_V81:'.length), 'base64'
    )).toString('utf8');
    totalRawChars += json.length;
    totalCompressedChars += call.args[3].length;
    const rows = JSON.parse(json);
    assert.equal(call.args[2], received);
    rows.forEach((row, i) => assert.equal(row[0], 'R' + (received + i)));
    received += rows.length;
  }
  assert.equal(received, 102372);
  assert.ok(totalCompressedChars < totalRawChars,
    'Gzip transport must reduce total serialized payload size');
  const firstCompressedRows = JSON.parse(zlib.gunzipSync(Buffer.from(
    fastCalls[0].args[3].slice('GZIP_JSON_ROWS_V81:'.length), 'base64'
  )).toString('utf8'));
  assert.deepEqual(firstCompressedRows[0].slice(0,10), JSON.parse(JSON.stringify(firstChunk[0].slice(0,10))),
    'Canonical quantities/status/reason must remain unchanged');
  assert.equal(JSON.parse(firstCompressedRows[0][10]).v,82);
  assert.equal(JSON.parse(firstCompressedRows[1][10]).g[3],0,'Identical status/SND context references its first record');
  assert.ok(JSON.parse(firstCompressedRows[0][10]).g.every(Array.isArray),'First context must be self-contained');
  const dense = loadApp();
  dense.state.rows = app.state.rows.slice(0, 17).map(row => ({...row,
    ruleExplanation:'Unicode \uD83D\uDE00 \u6F22 \u00E9 \n \" '.repeat(400),
    reviewStatus:'RESOLVED', adjustmentReason:'Accepted'}));
  const denseServer = dense.server;
  dense.server = (name, args) => name === 'beginProjectSimpleSaveV70'
    ? {success:true, saveToken:'token', chunkSize:10000, baselineEncoding:'JSON_ROWS_V80', maxChunkChars:20000, gzipTransport:true}
    : denseServer(name, args);
  await save(dense);
  assert.equal(dense.errors.length, 0);
  let denseCount = 0;
  for (const call of dense.calls.filter(call => call.name === 'appendProjectSimpleSaveV70')) {
    const denseJson = call.args[3].startsWith('GZIP_JSON_ROWS_V81:')
      ? zlib.gunzipSync(Buffer.from(
        call.args[3].slice('GZIP_JSON_ROWS_V81:'.length), 'base64'
      )).toString('utf8')
      : call.args[3];
    assert.ok(denseJson.length <= 20000, 'Escaped ContextJSON must fit the advertised payload budget');
    assert.equal(call.args[2], denseCount);
    JSON.parse(denseJson).forEach(row => {
      assert.equal(row[0], 'R' + denseCount++);
      assert.equal(JSON.parse(row[10]).ruleExplanation, dense.state.rows[0].ruleExplanation);
    });
  }
  assert.equal(denseCount, 17);
  const denseSummary = dense.calls.find(call => call.name === 'finishProjectSimpleSaveV70').args[4];
  assert.equal(denseSummary.normal, 17, 'A carried row must not be counted twice');
  assert.equal(denseSummary.nPlusCalculated, 136);
  console.log('PASS: V81 gzip transport uses 11 RPCs for 102,372 rows; payload chars reduced ' +
    Math.round((1 - totalCompressedChars / totalRawChars) * 100) +
    '% in the fixture; bounded Unicode payloads preserve every row and summary.');

  const restored = app.context.mapServerRecordToClientRow({
    recordId:'R', branch:'B', targetBranch:'TB', targetOgm:100,
    targetQtyCabang:500, targetQtyToko:12, c2:17
  });
  assert.equal(restored.targetOgm, 100);
  assert.equal(restored.targetBranch, 'TB');
  assert.equal(restored.targetQtyCabang, 500);
  assert.equal(restored.targetQtyToko, 12);
  assert.equal(restored.c2, 17, 'Persisted TARGET C2 is restored without substitution');
  const missingTargets = app.context.mapServerRecordToClientRow({
    recordId:'LEGACY', branch:'B', targetOgm:null, targetQtyCabang:'', targetQtyToko:null
  });
  assert.equal(missingTargets.targetOgm, null, 'Missing historical OGM target must not become zero');
  assert.equal(missingTargets.targetQtyCabang, null, 'Missing historical branch target must not become zero');
  assert.equal(missingTargets.targetQtyToko, null, 'Missing historical store target must not become zero');
  const restoredMetrics = app.context.rebuildHistoricalMetricsV74_([
    {branchCode:'B',plu:'P',nFinal:8,targetOgm:20,targetQtyCabang:10},
    {branchCode:'B',plu:'P',nFinal:7,targetOgm:20,targetQtyCabang:10}
  ]);
  assert.deepEqual(Array.from(restoredMetrics, row => [row.gap,row.deviasiPct]), [[5,0.5],[5,0.5]],
    'Historical Gap and Deviasi must be derived from saved N+ Final and targets');
  for (const pct of ['1%', '3%', '82%', '92%', '100%']) assert.ok(app.percentages.includes(pct), pct);
  assert.match(app.document.getElementById('sp65Detail').textContent, /Waktu \d+:\d{2}/);
  assert.ok(app.steps.every(step => step.classList.contains('done')));
  assert.equal(app.document.getElementById('saveStatusText').textContent, 'Tersimpan');
  assert.equal(app.calls.at(-1).name, 'cleanupProjectSimpleSaveV71');

  const external = loadApp();
  external.state.rows = app.state.rows.slice(0, 2);
  const externalServer = external.server;
  external.server = (name, args) => Object.assign(externalServer(name, args), {
    storageKind:'PROJECT_FILE', implementationVersion:'NPLUS_SIMPLE_V78',
    projectSpreadsheetUrl:'https://docs.google.com/spreadsheets/d/PROJECT_FILE/edit'
  });
  await save(external);
  assert.equal(external.errors.length, 0);
  assert.equal(external.document.getElementById('sp65Pct').textContent, '100%');
  assert.match(external.document.getElementById('sp65Message').textContent, /file project terpisah/);
  assert.doesNotMatch(external.document.getElementById('sp65Message').textContent, /https?:\/\//,
    'Save popup must not render a raw spreadsheet URL');
  assert.match(external.document.getElementById('sp65Action').innerHTML, /Buka spreadsheet project/,
    'Save popup must show a clean spreadsheet action link');
  assert.match(external.document.getElementById('sp65Stage').textContent, /NPLUS_SIMPLE_V78/);
  assert.match(external.document.getElementById('statusAlert').innerHTML, /Buka spreadsheet project/);

  for (const phase of ['begin', 'append', 'finish']) {
    const failed = loadApp();
    failed.state.rows = app.state.rows.slice(0, 2);
    const successfulServer = failed.server;
    failed.server = (name, args) => {
      if (name === `${phase}ProjectSimpleSaveV70`) throw new Error('Injected ' + phase + ' failure');
      return successfulServer(name, args);
    };
    await save(failed);
    assert.equal(failed.document.getElementById('sp65Pct').textContent, 'ERR');
    assert.match(failed.document.getElementById('sp65Message').textContent, new RegExp('Injected ' + phase));
    assert.equal(failed.state.saveInProgress, false);
    assert.equal(failed.state.isDirty, true);
    assert.equal(failed.document.getElementById('btnSaveProject').disabled, false);
    assert.equal(failed.errors.length, 1);
    assert.equal(failed.calls.some(call => call.name === 'abortProjectSimpleSaveV70'), phase !== 'begin');
    failed.server = successfulServer;
    await save(failed);
    assert.equal(failed.document.getElementById('sp65Pct').textContent, '100%');
    assert.equal(failed.state.isDirty, false);
    assert.equal(failed.errors.length, 1, 'Retry logged an unexpected error');
  }

  const recovering = loadApp();
  recovering.state.rows = app.state.rows.slice(0, 2);
  recovering.context.waitForSaveLockRetryV82_ = () => Promise.resolve();
  const recoveringServer = recovering.server;
  let lockAttempts = 0;
  recovering.context.callServer = (name, args) => {
    if (name === 'beginProjectSimpleSaveV70' && lockAttempts++ < 2) {
      return Promise.resolve({
        success:false,
        message:'Proses gagal: Save project ini masih aktif atau baru terputus di sesi lain. Progress terakhir 0 / 2 record.'
      });
    }
    return Promise.resolve(recoveringServer(name, args));
  };
  await save(recovering);
  assert.equal(lockAttempts, 3, 'Stale Save lock was not retried');
  assert.equal(recovering.errors.length, 0, 'Automatic lock recovery logged an error');
  assert.equal(recovering.state.isDirty, false, 'Save did not finish after lock recovery');
  assert.equal(recovering.document.getElementById('sp65Pct').textContent, '100%');

  // Hold an RPC with unchanged percentage and advance wall clock independently.
  for (const fail of [false, true]) {
    const waiting = loadApp(), intervals = new Map();
    let now = Date.now(), nextTimer = 1, release;
    waiting.context.Date = class extends Date { static now() { return now; } };
    waiting.context.setInterval = callback => { const id=nextTimer++; intervals.set(id,callback); return id; };
    waiting.context.clearInterval = id => intervals.delete(id);
    waiting.state.rows = app.state.rows.slice(0,1);
    waiting.context.callServer = (name,args) => name==='beginProjectSimpleSaveV70'
      ? new Promise((resolve,reject)=>{release=()=>fail?reject(new Error('held RPC failed')):resolve(waiting.server(name,args));})
      : Promise.resolve(waiting.server(name,args));
    const pending=waiting.context.saveProjectManually();
    while(!release)await new Promise(resolve=>setTimeout(resolve,5));
    const pct=waiting.document.getElementById('sp65Pct').textContent;
    now+=65000;intervals.forEach(callback=>callback());
    assert.equal(waiting.document.getElementById('sp65Pct').textContent,pct);
    assert.match(waiting.document.getElementById('sp65Detail').textContent,/Waktu 01:05/);
    release();await pending;
    assert.equal(intervals.size,0,'Clock stops on success and failure');
    const stopped=waiting.document.getElementById('sp65Detail').textContent;
    now+=5000;intervals.forEach(callback=>callback());
    assert.equal(waiting.document.getElementById('sp65Detail').textContent,stopped);
  }

  assert.deepEqual(missingSaveDependencies(scripts), [], 'Unresolved Save identifiers');
  // Verify that the guard detects both the original cross-scope bug and a typo.
  for (const missing of ['formatElapsedV2_', 'missingSaveHelperRegression_']) {
    const mutated = scripts.map(script => script.replace(
      'formatSaveElapsedV71_(Date.now() - saveProgressStartedAtV65_)',
      missing + '(Date.now() - saveProgressStartedAtV65_)'
    ));
    assert.ok(missingSaveDependencies(mutated).includes(missing), 'Dependency guard missed ' + missing);
  }
  console.log('PASS: real script scopes and Save renderer; 102,372 rows reach 100%; begin/upload/finish errors, abort and retry; unresolved-dependency guard.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
