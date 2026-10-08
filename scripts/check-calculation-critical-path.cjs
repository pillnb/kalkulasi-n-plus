const assert = require('node:assert/strict');
const cp = require('node:child_process');
const fs = require('node:fs');
const vm = require('node:vm');
const espree = require('espree');

function functionSources(source) {
  const ast = espree.parse(source, { ecmaVersion: 'latest', range: true });
  const result = new Map();
  (function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'FunctionDeclaration' && node.id) {
      result.set(node.id.name, source.slice(...node.range));
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object' && value.type) visit(value);
    }
  })(ast);
  return result;
}

const backend = fs.readFileSync('Code.js', 'utf8') + '\n' +
  fs.readFileSync('CalculationCore.js', 'utf8');
const baseline = cp.execFileSync('git', ['show', '4438efb:Code.js'], {
  encoding: 'utf8', maxBuffer: 8e6
});
const currentFunctions = functionSources(backend);
const baselineFunctions = functionSources(baseline);

[
  'buildRangeSales402020V17_', 'calcBranchPluV2_', 'applyLowerBoundV16_',
  'evaluateRuleV16_', 'aggregateAllSummary_', 'branchTargetQtyV2_',
  'buildValidationV2_'
].forEach(name => {
  assert.equal(currentFunctions.get(name), baselineFunctions.get(name),
    `${name} business behavior changed`);
});

let storageAttempts = 0;
const retryContext = {
  V2_MASTER_SHEET_NAMES_: { REKAP_TOKO:'REKAP TOKO' },
  normalizeMasterRowsV2_: (key, rows) => rows,
  Utilities: { sleep() {} }
};
vm.createContext(retryContext);
vm.runInContext(currentFunctions.get('readCalculationMasterRowsV52_'), retryContext);
const retriedRows = retryContext.readCalculationMasterRowsV52_({
  getDataRange() {
    return { getValues() {
      storageAttempts++;
      if (storageAttempts < 3) throw new Error('server error while reading from storage: DEADLINE_EXCEEDED');
      return [['KODE BRANCH'], ['B01']];
    } };
  }
}, 'REKAP_TOKO');
assert.equal(storageAttempts, 3, 'Transient storage read was not retried');
assert.equal(retriedRows[1][0], 'B01');

const calculation = currentFunctions.get('runProjectCalculation');
assert.ok(calculation, 'runProjectCalculation missing');
assert.doesNotMatch(calculation, /saveCalculationSourceSnapshotV17_/,
  'Calculate still writes the normalized source snapshot');
assert.doesNotMatch(calculation, /(?:setValue|setValues|appendRow|SpreadsheetApp\.flush)\s*\(/,
  'Calculate contains a Spreadsheet write');
assert.match(calculation, /loadCalculationMasterContextV50_\(ss,\s*progressProjectId\)/,
  'Calculate does not use the operation-local master context');
assert.match(calculation, /getDb_\(true\)/,
  'Calculate still performs write-oriented schema assurance');
assert.match(calculation, /spreadsheetWritesBeforeResponse:\s*0/);
assert.match(calculation, /sourceSnapshotWritesBeforeResponse:\s*0/);

const loaderSource = currentFunctions.get('loadCalculationMasterContextV50_');
assert.doesNotMatch(loaderSource, /readMasterSourceRowsV2_|findSheetV2_/,
  'Calculation master loader still rescans the spreadsheet for each master');
const readCounts = {};
const loaderContext = {
  indexCalculationMasterSheetsV52_: () => new Proxy({}, { get: (target, key) => ({ key }) }),
  readCalculationMasterRowsV52_(sheet, key) {
    readCounts[key] = (readCounts[key] || 0) + 1;
    return key === 'ADJUST_N_PLUS_FINAL' || key === 'BRANCH_MAP'
      ? [[key]] : [['HEADER'], [key]];
  },
  setCalculationProgress_() {}, normV2_: value => String(value || '').trim().toUpperCase(),
  validateMasterHeaderV2_: () => ({ valid: true, missing: [] }),
  V2_MASTER_SHEET_NAMES_: {},
  parsePeriodeNPlusV3_: () => ({ TTM: {}, RPM: {}, _conflicts: [] }),
  parseBranchMapV2_: () => ({ RAW: 'TARGET' }),
  parseRekapTokoV2_: () => ({ STORE: {} }),
  parseRekapItemV2_: () => ({ PLU: {} }),
  buildRuleSetV16_: () => ({ conflicts: [] })
};
vm.createContext(loaderContext);
vm.runInContext(loaderSource, loaderContext);
const masterContext = loaderContext.loadCalculationMasterContextV50_({});
assert.equal(Object.keys(readCounts).length, 9);
Object.entries(readCounts).forEach(([key, count]) => assert.equal(count, 1, `${key} read ${count} times`));
assert.deepEqual(Array.from(masterContext.promoOptions), ['RPM', 'TTM']);
assert.equal(masterContext.fullSheetReads, 9);

const html = fs.readFileSync('Index.html', 'utf8');
assert.doesNotMatch(
  html.slice(html.indexOf('window.processCalculations = async function'), html.indexOf('// Manual adjustment:', html.indexOf('window.processCalculations = async function'))),
  /refreshMasterDataStatus\(false\)/,
  'Calculate still starts a competing master-status request'
);
assert.match(html, /if\(!promo\)\{[\s\S]*?resolveProjectPromoTypeForRecalculation/,
  'Historical promo repair must remain available only when promo is missing');
assert.match(html, /archiveCalculationSourceAfterSaveV50_\(\)[\s\S]*?archiveSourceFilesIfAvailable/,
  'Manual Save no longer queues source persistence');

console.log('Calculation critical path has 9 one-time master reads, zero persistence writes, and unchanged formula functions.');
