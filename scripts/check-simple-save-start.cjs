const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const espree = require('espree');

const html = fs.readFileSync('Index.html', 'utf8');
const source = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)]
  .map(match => match[1]).find(script => script.includes('async function saveProjectSimpleV70_'));
assert.ok(source, 'Active V70 Save script not found');
const functions = new Map();
(function visit(node) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'FunctionDeclaration' &&
      /^(beginSimpleSaveWithRetryV82_|isSaveRpcTimeoutV82_|retrySaveRpcV82_|num60_|norm60_|rowId60_|stage60_|yieldSaveV66_|createSimpleCollectorV70_|createSharedContextV82_|encodeSharedContextV82_|compactWorkflowV82_|compressSimpleSavePayloadV81_|collectSimpleRowV70_|summarySimpleV70_|saveProjectSimpleV70_)$/.test(node.id.name)) {
    functions.set(node.id.name, source.slice(...node.range));
  }
  Object.values(node).forEach(value => Array.isArray(value) ? value.forEach(visit) : visit(value));
})(espree.parse(source, { ecmaVersion:'latest', range:true }));

function load(context, names) {
  context.window = context;
  context.reviewSharedV1_ = context.reviewSharedV1_ || {
    normalizeUpperWhitespace:value=>String(value == null ? '' : value).trim().toUpperCase()
  };
  vm.createContext(context);
  vm.runInContext(names.map(name => {
    if (name === 'norm60_') return 'var norm60_=window.reviewSharedV1_.normalizeUpperWhitespace;';
    assert.ok(functions.has(name), name);
    return functions.get(name);
  }).join('\n'), context);
  return context;
}
async function deadline(promise, ms, message) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    })]);
  } finally { clearTimeout(timer); }
}

async function main() {
  for (const animation of ['paused', 'missing', 'throws']) {
    const context = { setTimeout, clearTimeout };
    if (animation === 'paused') context.requestAnimationFrame = () => 1;
    if (animation === 'throws') context.requestAnimationFrame = () => { throw new Error('Frame unavailable'); };
    load(context, ['yieldSaveV66_']);
    await deadline(context.yieldSaveV66_(), 200, `Save waits indefinitely when animation frames are ${animation}`);
  }

  const total = 102372;
  const rows = Array.from({ length:total }, (_, i) => ({
    id:'R' + i, branchCode:'B' + (i % 3), base:{ kdStore:'S' + i },
    plu:'P' + (i % 10), desc:'Product ' + (i % 10),
    targetBranch:'T' + (i % 3), targetQtyCabang:500 + (i % 3), targetQtyToko:i % 7,
    nCalculated:i % 20, nAdjusted:(i % 20) + 100, nFinal:i % 20, status:'NORMAL',
    distributionType:'NASIONAL', targetOgm:100, c2:2
  }));
  const calls = [], progress = [], failures = [];
  let received = 0, expectedSum = rows.reduce((sum, row) => sum + row.nCalculated, 0);
  const context = {
    setTimeout, clearTimeout, requestAnimationFrame:() => 1,
    state:{ currentProjectId:'PROJECT', rows, isDirty:true, auditLog:[], savedAuditLength:0 },
    CURRENT_USER_NAME:'tester', saveProgressStartedAtV65_:0,
    stopSaveProgressPollingV65_() {}, updateSaveButtonUI() {}, setSaveStatus() {},
    updateProjectBarUI() {}, refreshProjectsList() {}, showStatus() {},
    renderSaveProgressV65_:value => progress.push(value),
    failSaveProgressV65_:(...args) => failures.push(args),
    formatNumber:String, normalizeForAppsScript:value => JSON.parse(JSON.stringify(value)),
    console:{ info() {}, error() {} },
    async callServer(name, args) {
      calls.push(name);
      assert.equal(args[0], 'PROJECT');
      if (name === 'beginProjectSimpleSaveV70') {
        assert.equal(args[1], total);
        return { success:true, saveToken:'token', chunkSize:5000 };
      }
      if (name === 'appendProjectSimpleSaveV70') {
        const [, token, offset, chunk] = args;
        assert.equal(token, 'token');
        assert.equal(offset, received);
        assert.equal(chunk.length, Math.min(5000, total - received));
        chunk.forEach((row, index) => {
          assert.equal(row[0], 'R' + (offset + index));
          assert.equal(row[4], (offset + index) % 20);
          assert.equal(row[5], (offset + index) % 7);
          assert.equal(row[6], (offset + index) % 20 + 100);
          assert.equal(row[7], (offset + index) % 20);
        });
        received += chunk.length;
        return { success:true };
      }
      assert.equal(name, 'finishProjectSimpleSaveV70');
      assert.equal(received, total);
      assert.equal(args[2].length, 30);
      assert.deepEqual(Array.from(args[2][0]), ['B0','T0','P0','Product 0',100,2,500]);
      assert.equal(args[3].length, 0);
      assert.equal(args[4].totalRecords, total);
      assert.equal(args[4].nPlusCalculated, expectedSum);
      return { success:true, count:total, targetCount:30, sheetName:'PROJECT' };
    }
  };
  load(context, ['num60_', 'norm60_', 'rowId60_', 'stage60_', 'yieldSaveV66_',
    'createSimpleCollectorV70_', 'createSharedContextV82_', 'encodeSharedContextV82_', 'compactWorkflowV82_', 'compressSimpleSavePayloadV81_', 'collectSimpleRowV70_',
    'summarySimpleV70_', 'beginSimpleSaveWithRetryV82_', 'isSaveRpcTimeoutV82_', 'retrySaveRpcV82_', 'saveProjectSimpleV70_']);
  await deadline(Promise.all([context.saveProjectSimpleV70_(), context.saveProjectSimpleV70_()]),
    15000, '102,372-record Save did not complete');
  assert.equal(failures.length, 0);
  assert.equal(calls.filter(name => name === 'beginProjectSimpleSaveV70').length, 1, 'Duplicate Save started');
  assert.equal(calls.filter(name => name === 'appendProjectSimpleSaveV70').length, 21);
  assert.equal(progress.at(-1).percent, 100);
  assert.ok(progress.some(item => item.message.includes('Menyiapkan record')));
  assert.ok(progress.some(item => item.message.includes('Mengirim batch')));
  assert.equal(context.state.saveInProgress, false);
  assert.equal(context.state.isDirty, false);

  // A later edit remains pending after the already-prepared snapshot commits.
  context.state.rows=rows.slice(0,2);context.state.isDirty=true;
  context.state.auditLog=[{action:'PENDING_AUDIT'}];
  const successfulServer=context.callServer;
  context.callServer=async(name)=>{
    if(name==='beginProjectSimpleSaveV70')return {success:true,saveToken:'next',chunkSize:5000};
    if(name==='appendProjectSimpleSaveV70')return {success:true};
    context.state.saveRevisionV71=1;
    return {success:true,count:2};
  };
  await context.saveProjectSimpleV70_();
  assert.equal(context.state.isDirty,true,'Edit during Save marked clean');
  assert.equal(context.state.savedAuditLength,1,'Successful Save synchronizes the transient audit marker');
  context.callServer=successfulServer;

  // Initialization failures must release the busy flag and show an error.
  context.state.isDirty = true;
  context.yieldSaveV66_ = async () => { throw new Error('Injected initial yield failure'); };
  const before = calls.length;
  await context.saveProjectSimpleV70_();
  assert.equal(calls.length, before, 'Server called after failed initialization');
  assert.equal(failures.length, 1);
  assert.equal(failures[0][0], 'PREPARE_CLIENT');
  assert.equal(context.state.saveInProgress, false);
  assert.equal(context.state.isDirty, true);
  console.log('PASS: paused/missing/throwing animation frames cannot block Save; 102,372 records reach 100% in 21 chunks with preparation and upload progress; duplicate click and initial failure handled.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
