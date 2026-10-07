const assert = require('node:assert/strict');
const vm = require('node:vm');
const { current, loadFrontend } = require('./check-refactor.cjs');

function button(html) {
  return {
    innerHTML: html, disabled: false, dataset: {}, attrs: {},
    setAttribute(name, value) { this.attrs[name] = value; },
    removeAttribute(name) { delete this.attrs[name]; }
  };
}

(async function () {
  const context = loadFrontend(current);
  context.setTimeout = fn => fn();
  const finalizeButton = button('<i></i> FINALIZE PROJECT');
  const exportButton = button('<i></i> Generate Final Output');
  context.document.getElementById = id => id === 'btnFinalizeProject' ? finalizeButton : (id === 'btnDownloadFromReview' ? exportButton : null);
  const messages = [];
  context.showStatus = message => messages.push(message);
  context.requireActiveProject_ = () => true;
  context.renderFinalizationView = () => {};
  context.updateContextActions = () => {};
  vm.runInContext("state.currentProjectId='P'; state.isDirty=false;", context);

  let resolveGate, finalCalls = 0;
  context.callServer = name => {
    finalCalls++;
    if (name === 'getFinalizationStatus') return new Promise(resolve => { resolveGate = resolve; });
    throw new Error('Unexpected Finalize call: ' + name);
  };
  context.appConfirmV2_ = async () => false;
  const firstFinalize = context.finalizeProjectNow();
  assert.equal(vm.runInContext('state.finalizationBusyV47', context), true);
  assert.equal(finalizeButton.disabled, true);
  assert.equal(finalizeButton.attrs['aria-busy'], 'true');
  await context.finalizeProjectNow();
  assert.equal(finalCalls, 1, 'duplicate Finalize click must not call the server');
  resolveGate({ success: true, ok: true });
  await firstFinalize;
  assert.equal(vm.runInContext('state.finalizationBusyV47', context), false);
  assert.equal(finalizeButton.attrs['aria-busy'], undefined);

  vm.runInContext("state.currentProjectMeta={projectStage:'FINALIZED',promoName:'Promo'};", context);
  context.XLSX = {
    utils: {
      book_new: () => ({}), json_to_sheet: () => ({}), aoa_to_sheet: () => ({}),
      book_append_sheet() {}
    },
    writeFile() {}
  };
  let resolveExport, exportDataCalls = 0, exportCommitCalls = 0;
  context.callServer = name => {
    if (name === 'getProjectExportData') {
      exportDataCalls++;
      return new Promise(resolve => { resolveExport = resolve; });
    }
    if (name === 'exportProject') { exportCommitCalls++; return Promise.resolve({ success: true }); }
    throw new Error('Unexpected Export call: ' + name);
  };
  const firstExport = context.downloadExcel();
  assert.equal(vm.runInContext('state.finalExportBusyV47', context), true);
  assert.equal(exportButton.disabled, true);
  await context.downloadExcel();
  assert.equal(exportDataCalls, 1, 'duplicate Export click must not load output again');
  resolveExport({ success: true, ALL: [], NASIONAL: [], TITIP: [], RESUME_BRANCH: [], ADJUSTMENT_HISTORY: [], FINAL: [] });
  await firstExport;
  assert.equal(exportCommitCalls, 1);
  assert.equal(vm.runInContext('state.finalExportBusyV47', context), false);
  assert.equal(exportButton.attrs['aria-busy'], undefined);
  assert.ok(messages.some(message => message.indexOf('sedang berjalan') >= 0));
  assert.ok(messages.some(message => message.indexOf('sedang dibuat') >= 0));

  console.log('Finalize and Final Output disable their triggers, reject duplicate execution, and restore idle state.');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
