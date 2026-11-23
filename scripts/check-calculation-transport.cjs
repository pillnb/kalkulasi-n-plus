const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const espree = require('espree');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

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
  const limit = 2000000;
  const backend = fs.readFileSync('Code.js', 'utf8');
  const backendNames = new Set([
    'calculationTransferChunkCharsV48_', 'calculationDirectJsonLimitV48_',
    'calculationTransferFolderNameV48_', 'splitCalculationTransferTextV48_', 'compactCalculationResponseV49_',
    'encodeCalculationResultGzipV53_',
    'normalizeCalculationSourceEncodingV51_', 'decodeCalculationSourceTextV51_',
    'beginCalculationSourceTransferV48', 'uploadCalculationSourceChunkV48',
    'readCalculationSourceTransferV48_', 'runProjectCalculationCompressedV51', 'finishCalculationSourceTransferV48',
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
    runProjectCalculation: payload => ({ success:true, received:payload }),
    Utilities: {
      getUuid: () => '12345678-1234-1234-1234-123456789012',
      base64Decode(data) { return Buffer.from(String(data), 'base64'); },
      base64Encode(data) { return Buffer.from(data).toString('base64'); },
      gzip(blob) { return this.newBlob(zlib.gzipSync(Buffer.from(blob.getDataAsString(), 'utf8')), 'application/gzip'); },
      ungzip(blob) { return this.newBlob(zlib.gunzipSync(blob.data), 'application/json'); },
      newBlob(data, type, name) {
        return {
          data, type, name,
          getBytes() { return Buffer.isBuffer(this.data) ? this.data : Buffer.from(String(this.data), 'utf8'); },
          getDataAsString() { return Buffer.isBuffer(this.data) ? this.data.toString('utf8') : String(this.data); }
        };
      }
    },
    PropertiesService: { getScriptProperties: () => ({
      setProperty(key, value) { properties.set(key, value); },
      getProperty(key) { return properties.get(key) || null; },
      deleteProperty(key) { properties.delete(key); }
    }) }
  };
  vm.createContext(backendContext);
  vm.runInContext(collectFunctions(backend, backendNames), backendContext);

  const unicodeJson = 'a'.repeat(limit - 1) + '\ud83d\ude80' + 'b'.repeat(limit + 10);
  const backendChunks = backendContext.splitCalculationTransferTextV48_(unicodeJson);
  assert.equal(backendChunks.join(''), unicodeJson);
  assert.ok(backendChunks.every(chunk => chunk.length <= limit));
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

  const compressedSource = zlib.gzipSync(Buffer.from(sourceJson, 'utf8')).toString('base64');
  const compressedChunks = backendContext.splitCalculationTransferTextV48_(compressedSource);
  const compressedBegin = backendContext.beginCalculationSourceTransferV48('P', compressedChunks.length, 'GZIP_BASE64_V51');
  compressedChunks.forEach((chunk, index) => {
    assert.equal(backendContext.uploadCalculationSourceChunkV48('P', compressedBegin.token, index, chunk).success, true);
  });
  assert.equal(backendContext.readCalculationSourceTransferV48_('P', compressedBegin.token).payload.text, unicodeJson);
  const compressedDirectServer = backendContext.runProjectCalculationCompressedV51('P', compressedSource);
  assert.equal(compressedDirectServer.success, true);
  assert.equal(compressedDirectServer.received.text, unicodeJson);

  const largeResponse = { success: true, records: [{ recordId: 'R', text: unicodeJson }] };
  const staged = backendContext.stageCalculationResultV48_('P', largeResponse);
  assert.equal(staged.resultTransport, 'CHUNKED_V48');
  const resultFolder = backendContext.findCalculationTransferFolderV48_('P', 'RESULT', staged.transferToken);
  assert.equal(resultFolder.files.filter(file => !file.trashed && file.name === '_RESULT.json').length, 1);
  assert.equal(resultFolder.files.filter(file => !file.trashed && /^OUT_/.test(file.name)).length, 0);
  const latest = backendContext.getLatestCalculationResultTransferV48('P');
  assert.equal(latest.available, true);
  let stagedJson = '';
  for (let index = 0; index < staged.totalChunks; index++) {
    const chunk = backendContext.getCalculationResultChunkV48('P', staged.transferToken, index);
    assert.equal(chunk.success, true);
    stagedJson += chunk.data;
  }
  const stagedPayload = JSON.parse(stagedJson);
  assert.equal(stagedPayload.recordTransport, 'COMPACT_ROWS_V49');
  assert.deepEqual(stagedPayload.recordHeaders, ['recordId', 'text']);
  assert.equal(stagedPayload.recordRows[0][0], 'R');
  assert.equal(stagedPayload.recordRows[0][1], unicodeJson);
  assert.equal(backendContext.finishCalculationResultTransferV48('P', staged.transferToken).success, true);
  assert.equal(backendContext.getLatestCalculationResultTransferV48('P').available, false);
  const compressedStaged = backendContext.stageCalculationResultV48_('P', largeResponse, true);
  assert.equal(compressedStaged.resultTransport, 'GZIP_BASE64_V53');
  assert.ok(compressedStaged.data.length < limit, 'Compressed result should return in one response');
  const incompressibleResponse = {
    success:true,
    records:[{ recordId:'RANDOM', text:crypto.randomBytes(4_200_000).toString('base64') }]
  };
  const compressedChunked = backendContext.stageCalculationResultV48_('P', incompressibleResponse, true);
  assert.equal(compressedChunked.resultTransport, 'CHUNKED_V48');
  assert.equal(compressedChunked.resultEncoding, 'GZIP_BASE64_V53');
  const compressedFolder = backendContext.findCalculationTransferFolderV48_('P', 'RESULT', compressedChunked.transferToken);
  assert.equal(compressedFolder.files.filter(file => !file.trashed && file.name === '_RESULT.json').length, 0);
  assert.equal(
    compressedFolder.files.filter(file => !file.trashed && /^OUT_/.test(file.name)).length,
    compressedChunked.totalChunks,
    'Compressed chunks must be stored separately for one small Drive read per request'
  );

  const representativeRecords = Array.from({ length:15000 }, (_, index) => ({
    recordId:'B01_S' + index + '_100001', branch:'B01', kdStore:'S' + index,
    namaStore:'TOKO ' + index, plu:'100001', product:'PRODUK CONTOH', rangeSales:'HIGH',
    jenis:'REGULER', type:'A', spd:125.5, hk:30, tanggalBuka:'2020-01-01', asq:4.2,
    contAsqPct:0.0123, targetQtyCabang:1320, targetQtyToko:1320, nPlusContrib:16,
    matrixNPlus:18, deviasiPct:0.5, gap:5, c2:2, nPlusCalculated:18, nPlusFinal:18,
    adjustment:0, status:'NORMAL', anomaly:'', isWhAllocation:false, adjustmentReason:'',
    distributionType:'NASIONAL', reviewStatus:'NORMAL', ruleExplanation:''
  }));
  const representativeResponse = {
    success:true, records:representativeRecords, warnings:[], validationResults:[],
    branchStatsByGroup:{
      'B01||100001':{ medianAsq:3.5, maxAsq:8, growth:1.28, minContrib:1, medianContrib:10, maxContrib:23 }
    }
  };
  const representativeOriginalChars = JSON.stringify(representativeResponse).length;
  const representativeCompactChars = JSON.stringify(backendContext.compactCalculationResponseV49_(representativeResponse)).length;
  const oldResultChunks = Math.ceil(representativeOriginalChars / 400000);
  const representativeStaged = backendContext.stageCalculationResultV48_('P', representativeResponse);
  const newResultRequests = representativeStaged.resultTransport === 'CHUNKED_V48'
    ? representativeStaged.totalChunks : 1;
  assert.ok(representativeCompactChars < representativeOriginalChars * 0.65, 'Representative response was not compacted enough');
  assert.equal(representativeStaged.recordTransport, 'COMPACT_ROWS_V49');
  assert.equal(representativeStaged.resultTransport, undefined, 'Representative 15k result should avoid Drive staging');
  assert.ok(newResultRequests < oldResultChunks / 5, 'Result request count was not reduced enough');
  const mediumResponse = { success:true, records:representativeRecords.slice(0, 5000), warnings:[] };
  const directCompact = backendContext.stageCalculationResultV48_('P', mediumResponse);
  assert.equal(directCompact.records.length, mediumResponse.records.length);
  assert.equal(directCompact.resultTransport, undefined);

  const html = fs.readFileSync('Index.html', 'utf8');
  const frontendNames = new Set([
    'splitCalculationPayloadV48_', 'calculationTransportErrorV48_',
    'compressCalculationPayloadV51_',
    'decompressCalculationResultV53_',
    'expandCalculationResponseV49_',
    'mapCalculationResponseRowsV49_',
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
    CALC_TRANSFER_CHUNK_CHARS_V48_: limit,
    CALC_DIRECT_JSON_LIMIT_V48_: limit,
    calcResultTransferActiveV49_: false,
    CompressionStream, DecompressionStream, TextEncoder, Blob, Response, btoa, atob,
    setLocalCalculationProgressV2_() {},
    setTimeout(resolve) { resolve(); },
    callServer: async function (name, args) { calls.push({ name, args }); throw new Error('Unexpected ' + name); }
  };
  vm.createContext(frontendContext);
  vm.runInContext(frontendSource, frontendContext);

  const irregularResponse = JSON.parse(JSON.stringify({
    success:true,
    records:[{ recordId:'A', optional:undefined, nullable:null }, { recordId:'B', nullable:2, extra:'x' }]
  }));
  const irregularCompact = JSON.parse(JSON.stringify(backendContext.compactCalculationResponseV49_(irregularResponse)));
  const irregularExpanded = JSON.parse(JSON.stringify(frontendContext.expandCalculationResponseV49_(irregularCompact)));
  assert.deepEqual(irregularExpanded, irregularResponse, 'Compact transport changed missing/null record fields');
  const dictionaryExpanded = JSON.parse(JSON.stringify(frontendContext.expandCalculationResponseV49_(
    JSON.parse(JSON.stringify(backendContext.compactCalculationResponseV49_(representativeResponse)))
  )));
  assert.deepEqual(dictionaryExpanded, representativeResponse, 'Dictionary transport changed calculation records');
  const deferredCompact = JSON.parse(JSON.stringify(backendContext.compactCalculationResponseV49_(representativeResponse)));
  assert.equal(frontendContext.expandCalculationResponseV49_(deferredCompact, true), deferredCompact,
    'Deferred compact response was expanded before row mapping');
  const deferredMapped = frontendContext.mapCalculationResponseRowsV49_(deferredCompact, record => ({
    id:record.recordId, branch:record.branch, plu:record.plu, spd:record.spd
  }));
  assert.deepEqual(JSON.parse(JSON.stringify(deferredMapped)), representativeResponse.records.map(record => ({
    id:record.recordId, branch:record.branch, plu:record.plu, spd:record.spd
  })), 'Deferred compact rows changed values during direct mapping');
  assert.equal(Object.prototype.hasOwnProperty.call(deferredCompact, 'recordRows'), false,
    'Deferred compact arrays were not released after mapping');
  const deferredRegular = { success:true, records:[{ recordId:'R4', label:'regular' }] };
  const regularMapped = frontendContext.mapCalculationResponseRowsV49_(deferredRegular, record => record.recordId);
  assert.deepEqual(JSON.parse(JSON.stringify(regularMapped)), ['R4']);
  assert.equal(Object.prototype.hasOwnProperty.call(deferredRegular, 'records'), false,
    'Uncompressed source records were not released after mapping');
  const directExpanded = JSON.parse(JSON.stringify(await frontendContext.materializeCalculationResultV48_(directCompact, 'P')));
  assert.deepEqual(directExpanded, mediumResponse, 'Direct compact response was not restored');
  const directDeferred = await frontendContext.materializeCalculationResultV48_(
    JSON.parse(JSON.stringify(backendContext.compactCalculationResponseV49_(mediumResponse))), 'P', true
  );
  assert.equal(directDeferred.recordTransport, 'COMPACT_ROWS_V49');
  assert.equal(Object.prototype.hasOwnProperty.call(directDeferred, 'records'), false,
    'Direct compact result was expanded despite deferred mapping');
  const compressedExpanded = JSON.parse(JSON.stringify(await frontendContext.materializeCalculationResultV48_(compressedStaged, 'P')));
  assert.deepEqual(compressedExpanded, largeResponse, 'Compressed result response was not restored');
  const compressedChunkCalls = [];
  frontendContext.callServer = async function (name, args) {
    compressedChunkCalls.push({ name, args });
    if (name === 'getCalculationResultChunkV48') {
      return backendContext.getCalculationResultChunkV48(args[0], args[1], args[2]);
    }
    if (name === 'finishCalculationResultTransferV48') {
      return backendContext.finishCalculationResultTransferV48(args[0], args[1]);
    }
    throw new Error('Unexpected ' + name);
  };
  const chunkedExpanded = await frontendContext.materializeCalculationResultV48_(compressedChunked, 'P');
  assert.equal(chunkedExpanded.records[0].text, incompressibleResponse.records[0].text);
  assert.deepEqual(
    compressedChunkCalls.filter(call => call.name === 'getCalculationResultChunkV48')
      .map(call => call.args[2]).sort((a,b) => a-b),
    Array.from({ length:compressedChunked.totalChunks }, (_, index) => index)
  );

  const frontendChunks = frontendContext.splitCalculationPayloadV48_(unicodeJson);
  assert.equal(frontendChunks.join(''), unicodeJson);
  assert.ok(frontendChunks.every(chunk => chunk.length <= limit));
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
  frontendContext.callServer = async function (name, args) {
    calls.push({ name, args });
    assert.equal(name, 'runProjectCalculationCompressedV51');
    const decoded = JSON.parse(zlib.gunzipSync(Buffer.from(args[1], 'base64')).toString('utf8'));
    assert.equal(decoded.text, unicodeJson);
    return { success: true, records: [{ recordId: 'COMPRESSED' }] };
  };
  const compressedDirect = await frontendContext.runCalculationPayloadV48_({ projectId:'P', text:unicodeJson }, 'P');
  assert.equal(compressedDirect.records[0].recordId, 'COMPRESSED');
  assert.deepEqual(calls.map(call => call.name), ['runProjectCalculationCompressedV51']);

  calls.length = 0;
  const uploaded = [];
  frontendContext.CompressionStream = undefined;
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
  assert.ok(uploaded.every(chunk => chunk.length <= limit));
  assert.equal(calls.filter(call => call.name === 'runProjectCalculationFromTransferV48').length, 1);
  assert.equal(calls.at(-1).name, 'finishCalculationSourceTransferV48');
  frontendContext.CompressionStream = CompressionStream;

  calls.length = 0;
  const resultJson = JSON.stringify({
    success:true,
    recordTransport:'COMPACT_ROWS_V49',
    recordHeaders:['recordId','label'],
    recordRows:[['R3','\ud83d\ude80']]
  });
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

  const calculationEntry = backend.slice(backend.indexOf('function runProjectCalculation(payload)'));
  const preparationAt = calculationEntry.indexOf("stage: 'RESULT_PREPARATION'");
  const stagingAt = calculationEntry.indexOf('var stagedResponse = stageCalculationResultV48_');
  const completedAt = calculationEntry.indexOf("status: 'COMPLETED'", stagingAt);
  assert.ok(preparationAt >= 0 && preparationAt < stagingAt && stagingAt < completedAt,
    'Calculation must report COMPLETED only after result staging finishes');
  assert.match(html,
    /if \(!calcResultTransferActiveV49_ && res && res\.success && res\.progress\) renderCalculationProgressV2_\(res\.progress\)/,
    'A late progress poll must not overwrite result-transfer progress');
  assert.match(html, /calcProgressPollTimerV2_ = setInterval\([\s\S]*?\}, 2000\);/,
    'Calculation polling interval must remain throttled');
  assert.match(html, /targetJson\.slice\(0,60\)[\s\S]*?slice\(0,60\)/, 'Promo resolution must send only a bounded Target probe');
  assert.match(html, /state\.calculationBusyV48/, 'Calculate must reject duplicate execution');
  console.log(
    'Calculation transport preserves Unicode and HTTP 0 recovery; representative 15k response ' +
    representativeOriginalChars + ' -> ' + representativeCompactChars + ' chars, result requests ' +
    oldResultChunks + ' -> ' + newResultRequests + '; gzip direct and ' + compressedChunked.totalChunks +
    '-part incompressible fallback round trips passed.'
  );
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
