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
function iterator(items) {
  let index = 0;
  return { hasNext:() => index < items.length, next:() => items[index++] };
}
function driveFolder(name) {
  return {
    name, files:[], folders:[], trashed:false,
    createFolder(childName) { const child=driveFolder(childName); this.folders.push(child); return child; },
    getFoldersByName(childName) { return iterator(this.folders.filter(item => !item.trashed && item.name === childName)); },
    createFile(blob) {
      const file={ name:blob.name, blob, trashed:false, getBlob(){return this.blob;}, setTrashed(v){this.trashed=!!v;} };
      this.files.push(file); return file;
    },
    getFilesByName(fileName) { return iterator(this.files.filter(item => !item.trashed && item.name === fileName)); },
    setTrashed(value) { this.trashed=!!value; }
  };
}
const projectDrive = driveFolder('PROJECT');
const saveSessions = new Map();
const driveSaveContext = {
  FORMULA_VERSION_V2:'BASELINE_V1', RULE_VERSION_V2:'RULESET_V1',
  SAVE_V7_CHUNK_SIZE_:600,
  LITE_SAVE_IMPL_V65_:'V66_INCREMENTAL_DRIVE',
  setLiteSaveProgressV65_() {}, liteSaveStageLabelV65_:stage => stage,
  getDb_(skip) { assert.equal(skip, true); return {}; },
  withLock_(fn) { return fn(); },
  findProjectRow_:() => ({ data:{} }), cleanupSaveV7Sessions_() {},
  calculationProjectFolderV48_:() => projectDrive,
  nowIso_:() => '2026-10-08T00:00:00.000Z', getCurrentUser_:() => 'tester',
  writeSaveV7Session_:(token, session) => saveSessions.set(token, JSON.parse(JSON.stringify(session))),
  readSaveV7Session_:token => saveSessions.get(token) || null,
  friendlyError_:(name, error) => ({ success:false, message:name+': '+error.message }),
  Utilities:{
    getUuid:() => 'save-token',
    newBlob(data, type, name) { return { data:String(data), type, name, getDataAsString(){return this.data;} }; }
  }
};
vm.createContext(driveSaveContext);
vm.runInContext(
  variableSource(backend, 'RECORD_FIELD_KEYS') + '\n' +
  functionSource(backend, 'saveV54FolderName_') + '\n' +
  functionSource(backend, 'findSaveV54Folder_') + '\n' +
  functionSource(backend, 'compactChunkToRecordRowsV7_') + '\n' +
  functionSource(backend, 'beginProjectSnapshotSaveV7') + '\n' +
  functionSource(backend, 'appendProjectSnapshotChunkV7') + '\n' +
  functionSource(backend, 'readSaveV54Chunk_'),
  driveSaveContext
);
const driveBegin = driveSaveContext.beginProjectSnapshotSaveV7('P', 2, 'tester');
assert.equal(driveBegin.success, true);
const driveAppend = driveSaveContext.appendProjectSnapshotChunkV7(
  'P', driveBegin.saveToken, 0, ['recordId','nPlusFinal'], [['R1',10],['R2',20]], 'tester'
);
assert.equal(driveAppend.success, true);
const driveSession = saveSessions.get(driveBegin.saveToken);
assert.equal(driveSession.storageKind, 'DRIVE_V54');
const driveStage = driveSaveContext.findSaveV54Folder_('P', driveBegin.saveToken);
const driveRows = driveSaveContext.readSaveV54Chunk_(driveStage, 0);
assert.equal(driveRows.length, 2);
assert.equal(driveRows[0][driveSession.fieldKeys.indexOf('recordId')], 'R1');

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
const begin = functionSource(backend, 'beginProjectSnapshotSaveV7');
assert.match(begin, /storageKind:\s*'DRIVE_V54'/,
  'Save still stages snapshots in workbook cells');
assert.doesNotMatch(begin, /insertSheet|insertRowsAfter|insertColumnsAfter/,
  'Save begin can still allocate temporary workbook cells');
assert.match(begin, /getDb_\(true\)/,
  'Save begin still runs unrelated schema assurance before reclaiming staging cells');
assert.match(functionSource(backend, 'appendProjectSnapshotChunkV7'), /ROWS_[\s\S]*createFile/,
  'Save chunks are not staged outside the workbook');
assert.match(functionSource(backend, 'cleanupSaveV7Sessions_'), /name\.indexOf\('_SAVE_'\)[\s\S]*deleteSheet/,
  'Orphan legacy Save sheets are not reclaimed');
assert.match(functionSource(backend, 'stageProjectCalculationMetaV50'), /calculationMetaCount/);
assert.match(finish, /stagedCalculationMetaV50_/);
assert.match(finish, /writeCalculationMetaV50_/);
assert.match(finish, /snapshotColumnRunsV50_/);
assert.match(finish, /readSaveV54Chunk_/,
  'Drive-staged rows are not validated and committed');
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

console.log(`${keys.length} per-record fields persist in ${runs.length} contiguous batches via Drive staging; Target Qty/OGM/C2 use ${metaRows.length} Branch+PLU metadata rows.`);
