const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const cp = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const FIXED_ISO = '2026-10-08T00:00:00.000Z';

function loadEngineContext(sourceRef) {
  const context = {
    console,
    Logger: { log() {} },
    Utilities: { sleep() {} },
    JSON,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    Error,
    Date
  };
  vm.createContext(context);
  const backend = sourceRef
    ? cp.execFileSync('git', ['show', `${sourceRef}:Code.js`], { encoding:'utf8', maxBuffer:8e6 })
    : fs.readFileSync(path.join(ROOT, 'Code.js'), 'utf8');
  vm.runInContext(backend, context, { filename: 'Code.js' });
  const corePath = path.join(ROOT, 'CalculationCore.js');
  if (!sourceRef && fs.existsSync(corePath)) {
    vm.runInContext(fs.readFileSync(corePath, 'utf8'), context, { filename: 'CalculationCore.js' });
  }
  context.getDb_ = () => ({});
  context.resetCalculationResultTransferV48_ = () => {};
  context.setCalculationProgress_ = () => {};
  context.stageCalculationResultV48_ = (projectId, response) => response;
  context.resolveProjectPromoTypeForRecalculation = () => ({ success:false, resolved:false });
  context.nowIso_ = () => FIXED_ISO;
  context.friendlyError_ = (name, error) => {
    throw new Error(`${name}: ${error && error.message ? error.message : error}`);
  };
  return context;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function stableResult(result) {
  const meta = clone(result.meta || {});
  delete meta.performance;
  return clone({
    success: result.success,
    records: result.records || [],
    warnings: result.warnings || [],
    duplicates: result.duplicates || [],
    allPartials: result.allPartials || result.partials || [],
    allSummary: result.allSummary || result.summary || [],
    branches: result.branches || [],
    branchStatsByGroup: result.branchStatsByGroup || {},
    validationResults: result.validationResults || result.validation || [],
    meta
  });
}

function runCurrentScenario(context, scenario) {
  const runtime = clone(scenario.masterRuntime);
  context.loadCalculationMasterContextV50_ = () => runtime;
  const payload = {
    projectId: scenario.id,
    targetRows2D: clone(scenario.targetRows),
    rawFilesPayload: clone(scenario.rawSources),
    jenisPromo: scenario.project.promoType,
    promoType: scenario.project.promoType,
    promoName: scenario.project.promoName,
    promoStartDate: scenario.project.periodStart,
    periodStart: scenario.project.periodStart,
    promoEndDate: scenario.project.periodEnd,
    periodEnd: scenario.project.periodEnd
  };
  return stableResult(context.runProjectCalculation(payload));
}

function runCoreScenario(context, scenario) {
  if (typeof context.calculateProjectCore !== 'function') {
    throw new Error('calculateProjectCore is not available');
  }
  return stableResult(context.calculateProjectCore({
    targetRows: clone(scenario.targetRows),
    rawSources: clone(scenario.rawSources),
    masterRuntime: clone(scenario.masterRuntime),
    project: clone(scenario.project),
    clock: () => FIXED_ISO,
    nowMs: (() => { let value = 0; return () => ++value; })()
  }));
}

module.exports = {
  ROOT,
  FIXED_ISO,
  loadEngineContext,
  runCurrentScenario,
  runCoreScenario,
  stableResult
};
