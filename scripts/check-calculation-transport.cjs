const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const espree = require('espree');

function collectFunctions(source, names) {
  const ast = espree.parse(source, { ecmaVersion: 'latest', range: true });
  const found = new Map();
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'FunctionDeclaration' && node.id && names.has(node.id.name)) {
      found.set(node.id.name, source.slice(...node.range));
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object' && value.type) visit(value);
    }
  }
  visit(ast);
  for (const name of names) assert.ok(found.has(name), 'Missing function ' + name);
  return [...names].map(name => found.get(name)).join('\n');
}

function inlineScripts(html) {
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
    .filter(match => !/\bsrc\s*=/.test(match[1])).map(match => match[2]);
}

(async function () {
  const backend = fs.readFileSync('Code.js', 'utf8');
  const backendNames = new Set([
    'calculationTransferChunkCharsV48_', 'calculationDirectJsonLimitV48_',
    'calculationTransferFolderNameV48_', 'splitCalculationTransferTextV48_',
    'beginCalculationSourceTransferV48', 'uploadCalculationSourceChunkV48',
    'readCalculationSourceTransferV48_', 'finishCalculationSourceTransferV48',
    'stageCalculationResultV48_', 'getLatestCalculationResultTransferV48',
    'getCalculationResultChunkV48', 'finishCalculationResultTransferV48',
    'calculationProgressKey_'
  ]);
  function iterator(items) {
    let index = 0;
    return { hasNext: () => index < items.length, next: () => items[index++] };
  }
  function folder(name) {
    return {
      name, trashed: false, files: [], folders: [],
      getName() { return this.name; }, getDateCreated() { return new Date(); },
      setTrashed(value) { this.trashed = !!value; },
      createFolder(childName) { const child = folder(childName); this.folders.push(child); return child; },
      getFolders() { return iterator(this.folders.filter(item => !item.trashed)); },
      getFoldersByName(childName) { return iterator(this.folders.filter(item => !item.trashed && item.name === childName)); },
      createFile(blob) { const file = { name: blob.name, blob, trashed: false, getBlob() { return this.blob; }, setTrashed(v) { this.trashed = !!v; } }; this.files.push(file); return file; },
      getFilesByName(fileName) { return iterator(this.files.filter(item => !item.trashed && item.name === fileName)); }
    };
  }
  const projectFolder = folder('P');
  const properties = new Map();
  const backendContext = {
    getDb_: () => ({}), findProjectRow_: () => ({ data: {} }), nowIso_: () => '2026-10-07T00:00:00.000Z',
    friendlyError_: (name, error) => ({ success: false, message: name + ': ' + error.message }),
    calculationProjectFolderV48_: () => projectFolder,
    findCalculationTransferFolderV48_: (projectId, kind, token) => {
      const name = '_CALC_' + kind + '_TRANSFER_V48_' + token;
      return projectFolder.folders.find(item => !item.trashed && item.name === name) || null;
    },
    cleanupCalculationTransfersV48_() {},
    Utilities: {
      getUuid: () => '12345678-1234-1234-1234-123456789012',
      newBlob(data, type, name) { return { data: String(data), type, name, getDataAsString() { return this.data; } }; }
    },
    PropertiesService: { getScriptProperties: () => ({
      setProperty(key, value) { properties.set(key, value); },
      getProperty(key) { return properties.get(key) || null; },
      deleteProperty(key) { properties.delete(key); }
    }) }
  };
  vm.createContext(backendContext);
  vm.runInContext(collectFunctions(backend, backendNames), backendContext);

  const unicodeJson = 'a'.repeat(399999) + '\ud83d\ude80' + 'b'.repeat(400010);
  const backendChunks = backendContext.splitCalculationTransferTextV48_(unicodeJson);
  assert.equal(backendChunks.join(''), unicodeJson);
  assert.ok(backendChunks.every(chunk => chunk.length <= 400000));
  assert.equal(/[\uD800-\uDBFF]/.test(backendChunks[0].slice(-1)), false, 'backend split cut a surrogate pair');

  const sourcePayload = { projectId: 'P', text: unicodeJson };
  const sourceJson = JSON.stringify(sourcePayload);
  const sourceChunks = backendContext.splitCalculationTransferTextV48_(sourceJson);
  const sourceBegin = backendContext.beginCalculationSourceTransferV48('P', sourceChunks.length);
  assert.equal(sourceBegin.success, true);
  sourceChunks.forEach((chunk, index) => {
    assert.equal(backendContext.uploadCalculationSourceChunkV48('P', sourceBegin.token, index, chunk).success, true);
  });
  const sourceRead = backendContext.readCalculationSourceTransferV48_('P', sourceBegin.token);
  assert.equal(sourceRead.payload.text, unicodeJson);
  assert.equal(backendContext.finishCalculationSourceTransferV48('P', sourceBegin.token).success, true);
  assert.equal(sourceRead.folder.trashed, true);

  const largeResponse = { success: true, records: [{ recordId: 'R', text: unicodeJson }] };
  const staged = backendContext.stageCalculationResultV48_('P', largeResponse);
  assert.equal(staged.resultTransport, 'CHUNKED_V48');
  const latest = backendContext.getLatestCalculationResultTransferV48('P');
  assert.equal(latest.available, true);
  let stagedJson = '';
  for (let index = 0; index < staged.totalChunks; index++) {
    const chunk = backendContext.getCalculationResultChunkV48('P', staged.transferToken, index);
    assert.equal(chunk.success, true);
    stagedJson += chunk.data;
  }
  assert.deepEqual(JSON.parse(stagedJson), largeResponse);
  assert.equal(backendContext.finishCalculationResultTransferV48('P', staged.transferToken).success, true);
  assert.equal(backendContext.getLatestCalculationResultTransferV48('P').available, false);

  const html = fs.readFileSync('Index.html', 'utf8');
  const frontendNames = new Set([
    'splitCalculationPayloadV48_', 'calculationTransportErrorV48_',
    'materializeCalculationResultV48_', 'recoverCalculationResultV48_',
    'callCalculationEndpointV48_', 'runCalculationPayloadV48_'
  ]);
  let frontendSource = '';
  for (const script of inlineScripts(html)) {
    try {
      const candidate = collectFunctions(script, frontendNames);
      frontendSource = candidate;
      break;
    } catch (error) {
      if (!String(error.message).startsWith('Missing function')) throw error;
    }
  }
  assert.ok(frontendSource, 'Calculation transport frontend functions not found');

  const calls = [];
  const frontendContext = {
    CALC_TRANSFER_CHUNK_CHARS_V48_: 400000,
    CALC_DIRECT_JSON_LIMIT_V48_: 400000,
    setLocalCalculationProgressV2_() {},
    setTimeout(resolve) { resolve(); },
    callServer: async function (name, args) { calls.push({ name, args }); throw new Error('Unexpected ' + name); }
  };
  vm.createContext(frontendContext);
  vm.runInContext(frontendSource, frontendContext);

  const frontendChunks = frontendContext.splitCalculationPayloadV48_(unicodeJson);
  assert.equal(frontendChunks.join(''), unicodeJson);
  assert.ok(frontendChunks.every(chunk => chunk.length <= 400000));
  assert.equal(/[\uD800-\uDBFF]/.test(frontendChunks[0].slice(-1)), false, 'frontend split cut a surrogate pair');

  calls.length = 0;
  frontendContext.callServer = async function (name, args) {
    calls.push({ name, args });
    assert.equal(name, 'runProjectCalculation');
    return { success: true, records: [{ recordId: 'R1' }] };
  };
  const direct = await frontendContext.runCalculationPayloadV48_({ projectId: 'P', rows: ['small'] }, 'P');
  assert.equal(direct.records.length, 1);
  assert.deepEqual(calls.map(call => call.name), ['runProjectCalculation']);

  calls.length = 0;
  const uploaded = [];
  frontendContext.callServer = async function (name, args) {
    calls.push({ name, args });
    if (name === 'beginCalculationSourceTransferV48') return { success: true, token: 'SRC' };
    if (name === 'uploadCalculationSourceChunkV48') { uploaded.push(args[3]); return { success: true }; }
    if (name === 'runProjectCalculationFromTransferV48') return { success: true, records: [{ recordId: 'R2' }] };
    if (name === 'finishCalculationSourceTransferV48') return { success: true };
    throw new Error('Unexpected ' + name);
  };
  const largePayload = { projectId: 'P', text: unicodeJson };
  const transferred = await frontendContext.runCalculationPayloadV48_(largePayload, 'P');
  assert.equal(transferred.records[0].recordId, 'R2');
  assert.equal(uploaded.join(''), JSON.stringify(largePayload));
  assert.ok(uploaded.every(chunk => chunk.length <= 400000));
  assert.equal(calls.filter(call => call.name === 'runProjectCalculationFromTransferV48').length, 1);
  assert.equal(calls.at(-1).name, 'finishCalculationSourceTransferV48');

  calls.length = 0;
  const resultJson = JSON.stringify({ success: true, records: [{ recordId: 'R3', label: '\ud83d\ude80' }] });
  const resultPieces = [resultJson.slice(0, 19), resultJson.slice(19)];
  frontendContext.callServer = async function (name, args) {
    calls.push({ name, args });
    if (name === 'getCalculationResultChunkV48') return { success: true, data: resultPieces[args[2]] };
    if (name === 'finishCalculationResultTransferV48') return { success: true };
    throw new Error('Unexpected ' + name);
  };
  const materialized = await frontendContext.materializeCalculationResultV48_({
    resultTransport: 'CHUNKED_V48', transferToken: 'OUT', totalChunks: 2
  }, 'P');
  assert.equal(materialized.records[0].recordId, 'R3');
  assert.equal(calls.at(-1).name, 'finishCalculationResultTransferV48');

  calls.length = 0;
  frontendContext.callServer = async function (name, args) {
    calls.push({ name, args });
    if (name === 'runProjectCalculation') throw new Error('NetworkError: Connection failure due to HTTP 0');
    if (name === 'getLatestCalculationResultTransferV48') {
      return { success: true, available: true, resultTransport: 'CHUNKED_V48', transferToken: 'RECOVER', totalChunks: 1 };
    }
    if (name === 'getCalculationResultChunkV48') return { success: true, data: JSON.stringify({ success: true, records: [{ recordId: 'RECOVERED' }] }) };
    if (name === 'finishCalculationResultTransferV48') return { success: true };
    throw new Error('Unexpected ' + name);
  };
  const recovered = await frontendContext.callCalculationEndpointV48_('runProjectCalculation', [{ projectId: 'P' }], 'P');
  assert.equal(recovered.records[0].recordId, 'RECOVERED');

  assert.match(html, /targetJson\.slice\(0,60\)[\s\S]*?slice\(0,60\)/, 'Promo resolution must send only a bounded Target probe');
  assert.match(html, /state\.calculationBusyV48/, 'Calculate must reject duplicate execution');
  console.log('Calculation transport preserves Unicode payloads, chunks large source/results, recovers HTTP 0, bounds promo probing, and guards duplicate runs.');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
