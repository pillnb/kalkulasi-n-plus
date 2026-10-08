const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const espree = require('espree');

function findNodes(source, predicate) {
  const ast = espree.parse(source, { ecmaVersion: 'latest', range: true });
  const found = [];
  (function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (predicate(node)) found.push(node);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object' && value.type) visit(value);
    }
  })(ast);
  return found;
}

function functionSource(source, name) {
  const node = findNodes(source, node =>
    node.type === 'FunctionDeclaration' && node.id && node.id.name === name
  ).at(-1);
  assert.ok(node, `Missing function ${name}`);
  return source.slice(...node.range);
}

function variableSource(source, name) {
  const node = findNodes(source, node =>
    node.type === 'VariableDeclaration' && node.declarations.some(item => item.id.name === name)
  )[0];
  assert.ok(node, `Missing variable ${name}`);
  return source.slice(...node.range);
}

const html = fs.readFileSync('Index.html', 'utf8');
const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
  .filter(match => !/\bsrc\s*=/.test(match[1])).map(match => match[2]);
const persistenceScript = scripts.find(source => source.includes('PERSISTED_RECORD_KEYS_V50_'));
assert.ok(persistenceScript, 'Minimal persistence script missing');
const declaration = findNodes(persistenceScript, node =>
  node.type === 'VariableDeclaration' && node.declarations.some(item => item.id.name === 'PERSISTED_RECORD_KEYS_V50_')
)[0];
const declarationSource = persistenceScript.slice(...declaration.range);
const frontendContext = {};
vm.createContext(frontendContext);
vm.runInContext(
  declarationSource + '\n' + functionSource(persistenceScript, 'calculationMetaRowsForSaveV50_') +
  '\nthis.persistedKeys=PERSISTED_RECORD_KEYS_V50_;',
  frontendContext
);
const keys = Array.from(frontendContext.persistedKeys);
['recordId','branch','kdStore','plu','nPlusCalculated','nPlusFinal','reviewStatus','nPlusAfterSND','sndAction'].forEach(key =>
  assert.ok(keys.includes(key), `Required persisted key missing: ${key}`));
[
  'asq','contAsqPct','targetQtyCabang','targetQtyToko','targetOgm','c2',
  'nPlusContrib','matrixNPlus','deviasiPct','gap','branchStats','sourceAsq','sourceTargetQty'
].forEach(key => assert.ok(!keys.includes(key), `Session-only field still persisted per record: ${key}`));

const metaRows = frontendContext.calculationMetaRowsForSaveV50_([
  { branchCode:'B1', targetBranch:'T1', plu:'P1', desc:'One', targetQtyCabang:100, targetOgm:80, c2:2 },
  { branchCode:'B1', targetBranch:'T1', plu:'P1', desc:'One', targetQtyCabang:100, targetOgm:80, c2:2 },
  { branchCode:'B2', targetBranch:'T2', plu:'P1', desc:'One', targetQtyCabang:120, targetOgm:null, c2:2 }
]);
assert.equal(metaRows.length, 2, 'Calculation metadata was not deduplicated by Branch+PLU');
assert.equal(metaRows[0][4], 100);
assert.equal(metaRows[0][5], 80);
assert.equal(metaRows[1][5], '', 'Blank Target OGM must remain blank');

const backend = fs.readFileSync('Code.js', 'utf8');
const summaryContext = {
  normV2_: value => String(value == null ? '' : value).trim().toUpperCase(),
  roundNPlusV2_: value => Math.max(0, Math.floor((Number(value) || 0) + 0.5)),
  DISTRIBUTION_TITIP:'TITIP', DISTRIBUTION_NASIONAL:'NASIONAL'
};
vm.createContext(summaryContext);
vm.runInContext(functionSource(backend, 'buildAllSummaryFromPersistedRecordsV2_'), summaryContext);
const summary = summaryContext.buildAllSummaryFromPersistedRecordsV2_([
  { branch:'B1', kdStore:'S1', plu:'P1', product:'One', targetQtyCabang:100, targetOgm:80, nPlusFinal:30, distributionType:'NASIONAL' },
  { branch:'B1', kdStore:'S2', plu:'P1', product:'One', targetQtyCabang:100, targetOgm:80, nPlusFinal:40, distributionType:'NASIONAL' },
  { branch:'B2', kdStore:'S3', plu:'P1', product:'One', targetQtyCabang:120, targetOgm:null, nPlusFinal:50, distributionType:'TITIP' }
])[0];
assert.equal(summary['Total Qty N+ Final'], 120);
assert.equal(summary.TargetOGM, 80);
assert.equal(summary.Deviasi, (120 - 220) / 220,
  'Repeated branch Target Qty was summed across stores');

const finish = functionSource(backend, 'finishProjectSnapshotSaveV7');
assert.match(functionSource(backend, 'stageProjectCalculationMetaV50'), /calculationMetaCount/);
assert.match(finish, /stagedCalculationMetaV50_/);
assert.match(finish, /writeCalculationMetaV50_/);
assert.match(finish, /snapshotColumnRunsV50_/);
assert.doesNotMatch(functionSource(backend, 'appendProjectSnapshotChunkV7'), /RECORD_HEADERS\.length\)\.setValues\(arrays\)/,
  'Save staging still writes every legacy record column');
assert.match(functionSource(backend, 'getProjectRecordsV2_'), /enrichMinimalRecordsFromCalculationMetaV50_/);
assert.match(backend, /function saveCalculationSourceSnapshotAfterSaveV50/);
assert.match(backend, /function commitCalculationSourceTransferAfterSaveV50/);

const runContext = {};
vm.createContext(runContext);
vm.runInContext(
  variableSource(backend, 'RECORD_HEADERS') + '\n' +
  variableSource(backend, 'RECORD_FIELD_KEYS') + '\n' +
  functionSource(backend, 'snapshotColumnRunsV50_') +
  '\nthis.makeRuns=snapshotColumnRunsV50_;this.recordHeaders=RECORD_HEADERS;this.recordKeys=RECORD_FIELD_KEYS;',
  runContext
);
const headerMap = {};
Array.from(runContext.recordHeaders).forEach((header, index) => { headerMap[header] = index; });
const stagedKeys = keys.concat(['updatedAt','updatedBy'].filter(key => !keys.includes(key)));
const runs = runContext.makeRuns(stagedKeys, headerMap);
assert.ok(runs.length < 15, `Minimal Save fragmented into ${runs.length} column writes`);
assert.equal(runs.reduce((sum, run) => sum + run.width, 0), stagedKeys.length);

console.log(`${keys.length} per-record fields persist in ${runs.length} contiguous batches; Target Qty/OGM/C2 use ${metaRows.length} Branch+PLU metadata rows.`);
