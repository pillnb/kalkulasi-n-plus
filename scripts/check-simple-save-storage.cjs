const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const espree = require('espree');
const zlib = require('node:zlib');
const source = fs.readFileSync('Code.js', 'utf8');
const ast = espree.parse(source, {ecmaVersion:'latest', range:true});
const functions = ast.body.filter(n => n.type === 'FunctionDeclaration' &&
  /^(simpleV70|isProjectSimpleV70_|readSimpleV70Session_|writeSimpleV70Session_|deleteSimpleV70Session_|beginProjectSimpleSaveV70|appendProjectSimpleSaveV70|finishProjectSimpleSaveV70|abortProjectSimpleSaveV70|cleanupProjectSimpleSaveV71|cleanupSimpleSaveJobV71_|normalizeSimple|readProjectSimpleV70_|readProjectSimpleTargetMetaV70_|simpleSndStateSheetNameV96_|simpleSndStateSheetV96_|simpleSndStateMapV96_|simpleSndApplyStateToRecordV96_)/.test(n.id.name));
let id = 0, locked = false, registryFailure = false, growFailure = false, onLock;
let pointerFailure = false;
const sheets = new Map(), properties = new Map(), registry = new Map();
const books = new Map();
const capacityMessage = 'This action would increase the number of cells in the workbook above the limit of 20000000 cells.';
function cells(book) { return [...book.sheets.values()].reduce((sum, sh) => sum + sh.rows * sh.columns, 0); }
function checkCapacity(book, extra) { if (cells(book) + extra > book.cellLimit) throw new Error(capacityMessage); }
const counts = {scans:0, clears:0, writes:0, footerWrites:0, deletes:0};
function makeSheet(name, book = db, rows = 1000, columns = 26) {
  const ownedSheets = book.sheets;
  checkCapacity(book, rows * columns);
  const sh = {
    id:++id, name, data:[], rows, columns,
    getName() {return this.name;}, getSheetId() {return this.id;}, getParent() {return book;},
    getMaxRows() {return this.rows;}, getMaxColumns() {return this.columns;},
    getLastColumn() {return Math.max(0,...this.data.map(row => row.length));},
    setName(name) {
      if (ownedSheets.has(name) && ownedSheets.get(name) !== this) throw new Error('Duplicate sheet name');
      ownedSheets.delete(this.name); this.name = name; ownedSheets.set(name, this); return this;
    },
    copyTo(destination) {
      const copy = makeSheet('Copy of ' + this.name, destination, this.rows, this.columns);
      copy.data = this.data.map(row => row.slice()); return copy;
    },
    setFrozenRows() {},
    deleteColumns(start, n) {this.columns -= n; this.data.forEach(row=>row.splice(start-1,n));},
    deleteRows(start, n) {this.rows -= n; this.data.splice(start-1,n);},
    insertRowsAfter(start, n) {
      assert.equal(locked,false,'Bulk sheet growth under global lock');
      if(growFailure) throw new Error('Injected permission failure');
      checkCapacity(book, n * this.columns); this.rows += n;
    },
    getRange(row,col,height=1,width=1) {
      assert.ok(row+height-1 <= sh.rows && col+width-1 <= sh.columns, 'Range outside grid');
      return {
        setValues(values) {
          if(height>2) assert.equal(locked,false,'Bulk data write under global lock');
          assert.ok(values.every(cells=>cells.length===width), 'Every write must match the real range width');
          counts.writes++; if(row>2 && values[0][0]==='TARGET') counts.footerWrites++;
          values.forEach((cells,i)=>cells.forEach((v,j)=>{sh.data[row-1+i] ||= []; sh.data[row-1+i][col-1+j]=v;}));
        },
        getValues() {return Array.from({length:height},(_,i)=>Array.from({length:width},(_,j)=>sh.data[row-1+i]?.[col-1+j]??''));},
        getDisplayValue() {return String(this.getValues()[0][0]);},
        clearContent() {counts.clears++; throw new Error('Full clear must not be used');}
      };
    }
  };
  ownedSheets.set(name, sh); return sh;
}
const db = {
  sheets, cellLimit:Infinity, getId:()=> 'DATABASE',
  getSheetByName:name=>sheets.get(name)||null,
  getSheets() {counts.scans++; return [...sheets.values()];},
  insertSheet(name) {assert.equal(locked,false,'Sheet creation inside lock'); return makeSheet(name);},
  deleteSheet(sh) {counts.deletes++; sheets.delete(sh.name);}
};
books.set('DATABASE', db);
function createBook(name, rows, columns) {
  const book = { id:'FILE_' + (++id), name, sheets:new Map(), cellLimit:20000000, trashed:false,
    getId() { return this.id; },
    getUrl() { return 'https://docs.google.com/spreadsheets/d/' + this.id + '/edit'; },
    getSheets() { return [...this.sheets.values()]; },
    getSheetByName(name) { return this.sheets.get(name) || null; },
    insertSheet(name) { return makeSheet(name, this); },
    deleteSheet(sh) {
      assert.ok(this.sheets.size > 1, 'Cannot delete last sheet');
      this.sheets.delete(sh.name);
    }
  };
  // Sheets IDs are only unique inside a workbook and zero is valid.
  makeSheet('Sheet1', book, rows, columns).id = 0;
  books.set(book.id, book); return book;
}
const props = {
  getProperty:key=>properties.get(key)||null,
  setProperty(key,value) {
    if (pointerFailure && key.startsWith('NPLUS_SIMPLE_FILE_V72_')) throw new Error('Injected pointer failure');
    properties.set(key,value);
  },
  deleteProperty(key) {
    if (pointerFailure && key.startsWith('NPLUS_SIMPLE_FILE_V72_')) throw new Error('Injected pointer failure');
    properties.delete(key);
  }
};
const context = {
  SIMPLE_V70_VERSION_:'NPLUS_SIMPLE_V82', SIMPLE_V70_PREVIOUS_VERSION_:'NPLUS_SIMPLE_V73',
  SIMPLE_V70_LEGACY_VERSION_:'NPLUS_SIMPLE_V70',
  SIMPLE_V70_COLUMNS_:12, SIMPLE_V70_LEGACY_COLUMNS_:6, SIMPLE_V70_CHUNK_SIZE_:10000,
  SIMPLE_V70_SESSION_IDLE_TIMEOUT_MS_:10*60*1000,
  SIMPLE_V70_ZERO_PROGRESS_IDLE_TIMEOUT_MS_:45*1000,
  SIMPLE_SND_STATE_HEADERS_V96_:['RecordID','PreSndNPlusFinal','NPlusAfterSND','SndAction','SndMatchStatus','IsWhAllocation','UpdatedAt','UpdatedBy'],
  SIMPLE_V70_SESSION_PREFIX_:'session_', SIMPLE_V70_ACTIVE_PREFIX_:'active_',
  FORMULA_VERSION_V2:'F', RULE_VERSION_V2:'R', DATABASE_SPREADSHEET_ID:'DATABASE',
  PropertiesService:{getScriptProperties:()=>props},
  SpreadsheetApp:{flush() {}, create(name, rows, columns) {
    return createBook(name, rows || 4, columns || 12);
  }, openById(id) {
    const book = books.get(id); if (!book || book.trashed) throw new Error('File unavailable'); return book;
  }}, Utilities:{
    getUuid:()=>String(++id),
    base64Decode:value=>Buffer.from(value,'base64'),
    ungzip:blob=>({getDataAsString:()=>zlib.gunzipSync(blob.data).toString('utf8')}),
    newBlob:data=>({data:Buffer.from(data)})
  },
  DriveApp:{getFileById(id) { return {setTrashed(value) {
    assert.notEqual(id, 'DATABASE', 'Main database must never be trashed');
    books.get(id).trashed = value;
  }};}},
  getDb_:()=>db, getCurrentUser_:()=> 'tester', nowIso_:()=>new Date().toISOString(),
  ensureProjectsSchema_() {},
  findProjectRow_:(ss,id)=>({data:registry.get(id)||{status:'CALCULATED'}}),
  updateProjectRowV2_(ss,id,patch) {
    if(registryFailure) throw new Error('Injected registry failure');
    registry.set(id,patch); return patch;
  },
  readProjectLiteV64Ref_:()=>null, deleteProjectLiteV64Ref_() {},
  jsonSafeForClient_:v=>v, normV2_:v=>String(v??'').trim().toUpperCase(),
  friendlyError_:(name,err)=>({success:false,message:err.message}),
  withLock_(fn) {
    if(onLock) {const hook=onLock;onLock=null;hook();}
    locked=true;try{return fn();}finally{locked=false;}
  }
};
vm.createContext(context);
vm.runInContext(functions.map(n=>source.slice(...n.range)).join('\n'),context);
function begin(project,total) {
  const res=context.beginProjectSimpleSaveV70(project,total,'tester');
  assert.equal(res.success,true,res.message); return res.saveToken;
}
function append(project,token,rows,offset=0) {
  const res=context.appendProjectSimpleSaveV70(project,token,offset,rows);
  assert.equal(res.success,true,res.message);
}
const targets=[['B','TB','PLU','Product',100,17,50]];
const overrides=[['R1',7,'RESOLVED','Accepted','{"status":"ADJUSTED"}']];
function finish(project,token,overrideRows=overrides) {
  return context.finishProjectSimpleSaveV70(project,token,targets,overrideRows,{status:'CALCULATED'},'tester');
}
function read(project) {return context.readProjectSimpleV70_(context.simpleV70ProjectSheet_(db,project),project);}
function cleanup(project,result) {
  const res=context.cleanupProjectSimpleSaveV71(project,result.cleanupToken);
  assert.equal(res.success,true,res.message);
}
const compactContext=JSON.stringify({__simpleContextV80:1,a:'ADJUSTED',b:'NASIONAL',
  c:[{code:'RULE',label:'Example'}],d:{minimum:1},e:'Setting N+',g:false,h:8,
  r:'Rule detail'});
const rows=[['R1','B','S1','PLU',10,12,9,7,'RESOLVED','Accepted',compactContext],
  ['R2','B','S2','PLU',20,18,20,20]];
let token=begin('P',2);
assert.equal(sheets.has('P'),false,'Uncommitted sheet exposed as active project');
assert.equal(finish('P',token).success,false,'Incomplete upload accepted');
append('P',token,rows);
const originalFind = context.findProjectRow_, originalUpdate = context.updateProjectRowV2_;
let commitLookups = 0, commitFound;
context.findProjectRow_ = (ss,id) => {commitLookups++;commitFound=originalFind(ss,id);return commitFound;};
context.updateProjectRowV2_ = (ss,id,patch,user,known) => {
  assert.equal(known,commitFound,'Finish must pass its locked registry lookup to update');
  return originalUpdate(ss,id,patch,user);
};
let first=finish('P',token);assert.equal(first.success,true,first.message);
assert.equal(commitLookups,1,'Finish should resolve the project registry once');
context.findProjectRow_=originalFind;context.updateProjectRowV2_=originalUpdate;
assert.equal(counts.footerWrites,1,'Target and overrides should use one batch');
assert.equal(counts.scans,0,'Save scanned all workbook sheets');
assert.equal(counts.clears,0);
assert.equal(read('P').rows[0].nPlusFinal,7);
assert.equal(read('P').rows[0].nPlusCalculated,10);
assert.equal(read('P').rows[0].nPlusAdjusted,9);
assert.equal(read('P').rows[1].nPlusAdjusted,20);
assert.equal(read('P').rows[1].nPlusFinal,20);
assert.equal(read('P').meta.byPlu.PLU.targetOgm,100);
assert.equal(read('P').rows[0].targetOgm,100);
assert.equal(read('P').rows[0].targetBranch,'TB');
assert.equal(read('P').rows[0].targetQtyCabang,50);
assert.equal(read('P').rows[0].targetQtyToko,12);
assert.equal(read('P').rows[0].c2,17,'TARGET C2 persists independently of Target Qty');
assert.equal(read('P').rows[0].status,'ADJUSTED','Compact context status must be restored');
assert.equal(read('P').rows[0].distributionType,'NASIONAL');
assert.deepEqual(JSON.parse(read('P').rows[0].staticFlagsJson),[{code:'RULE',label:'Example'}]);
assert.deepEqual(JSON.parse(read('P').rows[0].ruleBoundsJson),{minimum:1});
assert.equal(read('P').rows[0].ruleExplanation,'Rule detail');
const legacySheet=makeSheet('LEGACY',db,10,6);
legacySheet.getRange(1,1,6,6).setValues([
  ['NPLUS_SIMPLE_V70','LEGACY',1,1,0,'2026-01-01'],
  ['TYPE','RecordID','Branch','Store','PLU','NPlusCalculated'],
  ['BASE','LR1','B','S1','PLU',3],
  ['TARGET','Branch','PLU','Product','TargetOGM','C2'],
  ['TARGET','B','PLU','Product',11,2],
  ['OVERRIDE','RecordID','NPlusFinal','ReviewStatus','Reason','ContextJSON']
]);
assert.equal(read('LEGACY').rows[0].targetOgm,11,'Legacy V70 OGM target still loads');
assert.equal(read('LEGACY').rows[0].targetQtyCabang,'','Legacy V70 snapshots have no stored Target Qty');
db.deleteSheet(legacySheet);
const previousSheet=makeSheet('PREVIOUS',db,10,8);
previousSheet.getRange(1,1,7,8).setValues([
  ['NPLUS_SIMPLE_V73','PREVIOUS',1,1,1,'2026-01-01','',''],
  ['TYPE','RecordID','Branch','Store','PLU','NPlusCalculated','TargetQtyToko',''],
  ['BASE','PR1','B','S1','PLU',3,4,''],
  ['TARGET','Branch','TargetBranch','PLU','Product','TargetOGM','C2','TargetQtyCabang'],
  ['TARGET','B','TB','PLU','Product',11,2,50],
  ['OVERRIDE','RecordID','NPlusFinal','ReviewStatus','Reason','ContextJSON','',''],
  ['OVERRIDE','PR1',9,'RESOLVED','Accepted','{"status":"ADJUSTED"}','','']
]);
assert.equal(read('PREVIOUS').rows[0].nPlusCalculated,3,'Previous V73 baseline still loads');
assert.equal(read('PREVIOUS').rows[0].nPlusAdjusted,9,'Previous V73 override restores adjusted value');
assert.equal(read('PREVIOUS').rows[0].nPlusFinal,9,'Previous V73 override restores final value');
assert.equal(read('PREVIOUS').rows[0].targetOgm,11,'Previous V73 OGM target still loads');
db.deleteSheet(previousSheet);
cleanup('P',first);
const originalId=sheets.get('P').id;

// Failure/abort preserves the previous committed sheet and values.
token=begin('P',2);
assert.equal(context.beginProjectSimpleSaveV70('P',2,'tester').success,false,'Concurrent begin accepted');
append('P',token,[['R1','B','S1','PLU',99]]);
assert.equal(sheets.get('P').id,originalId);
assert.equal(read('P').rows[0].nPlusFinal,7);
const session=context.readSimpleV70Session_(token);
assert.throws(()=>context.readProjectSimpleV70_(sheets.get(session.sheetName),'P'),/belum selesai/);
assert.equal(context.abortProjectSimpleSaveV70('P',token).success,true);
assert.equal(sheets.has(session.sheetName),false);
assert.equal(sheets.get('P').id,originalId);

growFailure=true;
assert.equal(context.beginProjectSimpleSaveV70('P',102372,'tester').success,false);
growFailure=false;
assert.equal(sheets.get('P').id,originalId,'Cell capacity failure destroyed old snapshot');

token=begin('P',2);append('P',token,rows);registryFailure=true;
assert.equal(finish('P',token).success,false);registryFailure=false;
assert.equal(sheets.get('P').id,originalId,'Failed registry update did not restore old sheet');
context.abortProjectSimpleSaveV70('P',token);

token=begin('P',2);append('P',token,rows);
registry.set('P',{finalStatus:'LOCKED',projectStage:'FINALIZED'});
assert.equal(finish('P',token).success,false,'Locked project committed');
assert.equal(sheets.get('P').id,originalId);
registry.set('P',{status:'CALCULATED'});context.abortProjectSimpleSaveV70('P',token);

token=begin('P',2);append('P',token,rows);
onLock=()=>props.setProperty('active_P','newer-session');
assert.equal(finish('P',token).success,false,'Stale token accepted inside commit lock');
assert.equal(sheets.get('P').id,originalId);
context.abortProjectSimpleSaveV70('P',token);props.deleteProperty('active_P');

token=begin('P',2);append('P',token,rows);
const second=finish('P',token);assert.equal(second.success,true,second.message);
assert.notEqual(sheets.get('P').id,originalId);
assert.ok([...sheets.values()].some(sh=>sh.id===originalId),'Old snapshot deleted before success response');
cleanup('P',second);assert.equal(sheets.size,1,'Backup cleanup left extra project sheets');
cleanup('P',second);assert.equal(sheets.size,1,'Repeated cleanup damaged active sheet');
assert.equal(context.cleanupProjectSimpleSaveV71('OTHER',second.cleanupToken).success,true);

// A closed tab can skip cleanup; the next successful Save drains pending jobs.
token=begin('P',2);append('P',token,rows);const skippedCleanup=finish('P',token);
token=begin('P',2);append('P',token,rows);const laterSave=finish('P',token);
assert.equal(sheets.size,2,'Begin should retry pending cleanup before allocating staging');
cleanup('P',laterSave);assert.equal(sheets.size,1,'Previous deferred job was not retried');
assert.equal(props.getProperty('NPLUS_SIMPLE_CLEANUP_V71_'+skippedCleanup.cleanupToken),null);

// Idle staging is reclaimed without touching the current committed sheet.
token=begin('P',2);const expired=context.readSimpleV70Session_(token);
expired.updatedAt=new Date(Date.now()-11*60*1000).toISOString();context.writeSimpleV70Session_(token,expired);
const nextToken=begin('P',2);assert.equal(sheets.has(expired.sheetName),false);
assert.equal(props.getProperty('active_P'),nextToken);
context.abortProjectSimpleSaveV70('P',nextToken);

// A zero-progress session abandoned for more than 45 seconds is reclaimed immediately.
token=begin('P',2);
const abandoned=context.readSimpleV70Session_(token);
abandoned.updatedAt=new Date(Date.now()-46*1000).toISOString();
context.writeSimpleV70Session_(token,abandoned);
const recoveredToken=begin('P',2);
assert.equal(sheets.has(abandoned.sheetName),false);
assert.equal(props.getProperty('active_P'),recoveredToken);
context.abortProjectSimpleSaveV70('P',recoveredToken);

// A recent session remains protected from concurrent Save attempts.
token=begin('P',2);
const blocked=context.beginProjectSimpleSaveV70('P',2,'tester');
assert.equal(blocked.success,false,'Recent session was incorrectly reclaimed');
assert.match(blocked.message,/masih aktif atau baru terputus/);
assert.equal(props.getProperty('active_P'),token,'Active token was replaced');
context.abortProjectSimpleSaveV70('P',token);

// Full-size backend JSON round trip: 11 chunks, 1 metadata batch, no workbook scan.
const total=102372, beforeScans=counts.scans;
const protocol = context.beginProjectSimpleSaveV70('PROTOCOL', 1, 'tester');
assert.equal(protocol.chunkSize,10000);
assert.equal(protocol.baselineEncoding,'JSON_ROWS_V80');
assert.equal(protocol.maxChunkChars,4000000);
assert.equal(protocol.gzipTransport,true);
const protocolSession = context.readSimpleV70Session_(protocol.saveToken);
for (const invalid of ['[broken', JSON.stringify({rows:[]}), ' '.repeat(4000001)]) {
  assert.equal(context.appendProjectSimpleSaveV70('PROTOCOL',protocol.saveToken,0,invalid).success,false);
  assert.equal(context.readSimpleV70Session_(protocol.saveToken).writtenUntil,0);
}
const compressedRows=Buffer.from(JSON.stringify([['C1','B','S1','PLU',1]]),'utf8');
const compressedPayload='GZIP_JSON_ROWS_V81:'+zlib.gzipSync(compressedRows).toString('base64');
assert.equal(context.appendProjectSimpleSaveV70('PROTOCOL',protocol.saveToken,0,compressedPayload).success,true);
assert.equal(context.readSimpleV70Session_(protocol.saveToken).writtenUntil,1);
const protocolSheet = sheets.get(protocolSession.sheetName);
protocolSheet.data[0][5] = 'COMMITTED';
assert.equal(context.appendProjectSimpleSaveV70('PROTOCOL',protocol.saveToken,0,JSON.stringify(rows.slice(0,1))).success,false);
protocolSheet.data[0][5] = 'SAVING';
context.abortProjectSimpleSaveV70('PROTOCOL',protocol.saveToken);
token=begin('LARGE',total);
for(let offset=0;offset<total;offset+=10000) {
  append('LARGE',token,JSON.stringify(Array.from({length:Math.min(10000,total-offset)},(_,i)=>['L'+(offset+i),'B','S'+(offset+i),'PLU',(offset+i)%50])),offset);
}
const large=finish('LARGE',token,[]);assert.equal(large.success,true,large.message);
const loaded=read('LARGE');assert.equal(loaded.rows.length,total);
assert.equal(loaded.rows[total-1].nPlusCalculated,(total-1)%50);
assert.equal(counts.scans,beforeScans);
cleanup('LARGE',large);

// Database cell-limit errors stage in a dedicated project file and keep the
// previous committed snapshot until the external snapshot commits.
const filler = makeSheet('UNRELATED_DATA', db, 20000000 - cells(db), 1);
filler.data = [['Keep unrelated data']]; db.cellLimit = 20000000;
const oldLargeId = sheets.get('LARGE').id;
const fullCells = cells(db), bookCount = books.size;
token = begin('LARGE',total);
const fullSession = context.readSimpleV70Session_(token);
assert.ok(fullSession.externalSpreadsheetId);
assert.equal(fullSession.createdExternalFile,true);
assert.equal(cells(db), fullCells);
assert.equal(sheets.get('LARGE').id, oldLargeId);
const realGetDb = context.getDb_;
context.getDb_ = () => {throw new Error('External upload must not open the main database');};
for(let offset=0;offset<total;offset+=10000) {
  append('LARGE',token,JSON.stringify(Array.from({length:Math.min(10000,total-offset)},
    (_,i)=>['F'+(offset+i),'B','S'+(offset+i),'PLU',(offset+i)%50])),offset);
}
context.getDb_ = realGetDb;
const fullSave = finish('LARGE',token);
assert.equal(fullSave.success,true,fullSave.message);
assert.equal(fullSave.storageKind,'PROJECT_FILE');
assert.match(fullSave.projectSpreadsheetUrl,/docs\.google\.com\/spreadsheets\/d\//);
assert.equal(registry.get('LARGE').projectSpreadsheetUrl,fullSave.projectSpreadsheetUrl);
assert.equal(registry.get('LARGE').projectSpreadsheetId,fullSession.externalSpreadsheetId);
props.deleteProperty(context.simpleV70ExternalRefKey_('LARGE'));
assert.equal(context.simpleV70ReadExternalRef_('LARGE').spreadsheetId,
  fullSession.externalSpreadsheetId,'PROJECTS registry is the authoritative external pointer');
assert.equal(read('LARGE').rows.length,total);
assert.equal(read('LARGE').rows[total-1].nPlusCalculated,(total-1)%50);
assert.ok([...sheets.values()].some(sh=>sh.id===oldLargeId),'Old snapshot is retained until cleanup');
assert.equal(books.size,bookCount+1);
cleanup('LARGE',fullSave);
assert.equal(sheets.has('LARGE'),false,'Old database snapshot is removed only after external commit');
assert.equal(read('LARGE').rows.length,total);

// Growth failure also uses a project file; abort retires its incomplete file.
db.cellLimit = cells(db) + 26000;
const beforeGrowthSheets = sheets.size;
token=begin('GROWTH',total);
const growthSession=context.readSimpleV70Session_(token);
assert.ok(growthSession.externalSpreadsheetId);
assert.equal(growthSession.createdExternalFile,true);
assert.equal(context.abortProjectSimpleSaveV70('GROWTH',token).success,true);
assert.equal(sheets.size, beforeGrowthSheets);
assert.equal(props.getProperty('active_GROWTH'), null);
assert.equal(books.get(growthSession.externalSpreadsheetId).trashed,true);

// A footer capacity failure moves only the staging copy, preserving the old snapshot.
db.cellLimit = Infinity;
token = begin('P', 2); append('P', token, rows);
const oldPId = sheets.get('P').id;
db.cellLimit = cells(db);
const footerSave = finish('P', token);
assert.equal(footerSave.success,true,footerSave.message);
assert.equal(footerSave.storageKind,'PROJECT_FILE');
assert.ok([...sheets.values()].some(sh=>sh.id===oldPId));
assert.equal(read('P').rows[0].nPlusFinal, 7);
assert.ok(registry.get('P').projectSpreadsheetUrl);
cleanup('P',footerSave);
assert.equal(sheets.has('P'),false);
assert.equal(filler.data[0][0], 'Keep unrelated data');
db.cellLimit = Infinity;

// Recreate historical external snapshots without invoking the new Save path.
function legacyExternal(project) {
  const file = createBook('Legacy ' + project, 1, 9);
  const initial = file.getSheets()[0];
  const sourceProject = 'P';
  const currentRef = context.simpleV70ReadExternalRef_(sourceProject);
  const sourceSheet = currentRef
    ? books.get(currentRef.spreadsheetId).getSheetByName(sourceProject)
    : sheets.get(sourceProject);
  const sh = sourceSheet.copyTo(file);
  sh.setName(project); file.deleteSheet(initial);
  sh.data[0][1] = project;
  const local = sheets.get(project);
  if (local) db.deleteSheet(local);
  const projectRow = registry.get(project) || {};
  registry.set(project,Object.assign({},projectRow,{
    projectSpreadsheetId:'',projectSpreadsheetUrl:'',projectSpreadsheetSheetId:''
  }));
  props.setProperty(context.simpleV70ExternalRefKey_(project), JSON.stringify({
    projectId:project, spreadsheetId:file.id, sheetId:sh.id
  }));
  return file;
}
const file = legacyExternal('LARGE');
const fileId = file.id;
legacyExternal('FOOTER');

// Read entry points must resolve the same external snapshot, and fail closed if missing.
for (const name of ['getProjectRecordsV2_', 'getProjectTargetOgmSummaryV24', 'recomputeProjectSummary_', 'loadProjectData']) {
  const node = ast.body.find(n => n.type === 'FunctionDeclaration' && n.id.name === name);
  vm.runInContext(source.slice(...node.range), context);
}
context.recalcClassificationV2_ = () => {};
context.projectSummaryFromStoredRowV64_ = () => ({totalRecords:2});
context.readAuditLogForProject_ = () => [];
context.getPromoTypeOptionsInternalV2_ = () => [];
context.inferPromoTypeFromTextV2_ = () => '';
context.isWorkflowStageValueV2_ = () => false;
context.Logger = {log() {}};
assert.equal(context.getProjectRecordsV2_(db, 'LARGE').rows[0].nPlusFinal, 7);
const largeSheet = read('LARGE').sheet;
const fullSimpleSnapshotReader = context.readProjectSimpleV70_;
context.readProjectSimpleV70_ = () => {throw new Error('Full historical baseline read is forbidden for target lookup');};
assert.equal(context.getProjectTargetOgmSummaryV24('LARGE').byPlu.PLU.targetOgm, 100,
  'Target summary reads only the compact Target metadata footer, not the full baseline');
largeSheet.getRange(6, 6).setValues([['']]);
context.loadCalculationSourceSnapshotV17_ = () => ({targetRows2D:[['archived TARGET']]});
context.targetOgmSummaryFromTargetRowsV24_ = () => ({
  PLU:{plu:'PLU',targetOgm:125,targetOgmByBranch:{TB:125}}
});
context.targetOgmSummaryFromPersistedRecordsV24_ = () => ({});
const targetRecoveredFromArchive = context.getProjectTargetOgmSummaryV24('LARGE');
assert.equal(targetRecoveredFromArchive.byPlu.PLU.targetOgm, 125,
  'Missing Target OGM metadata is recovered from the archived TARGET');
assert.equal(targetRecoveredFromArchive.byPlu.PLU.c2, 17,
  'Recovering Target OGM preserves the saved C2 metadata');
context.loadCalculationSourceSnapshotV17_ = () => {throw new Error('archive unavailable');};
assert.equal(context.getProjectTargetOgmSummaryV24('LARGE').byPlu.PLU.targetOgm, null,
  'Unavailable target remains missing without scanning the complete historical baseline');
context.readProjectSimpleV70_ = fullSimpleSnapshotReader;
largeSheet.getRange(6, 6).setValues([[100]]);
assert.equal(context.recomputeProjectSummary_(db, 'LARGE').totalRecords, 2);
const historical = context.loadProjectData('LARGE');
assert.equal(historical.success, true, historical.message);
assert.equal(historical.records[0].nPlusFinal, 7);
assert.equal(historical.simpleProjectSheet, true);
const liveFile = books.get(context.simpleV70ReadExternalRef_('LARGE').spreadsheetId);
liveFile.trashed = true;
assert.throws(() => read('LARGE'), /File unavailable/);
assert.equal(context.loadProjectData('LARGE').success, false, 'Missing external file silently loaded stale/empty records');
liveFile.trashed = false;

token = begin('LARGE', 2);
assert.throws(() => context.simpleV70DeleteProjectFiles_(db, 'LARGE'), /Save project masih berjalan/);
context.abortProjectSimpleSaveV70('LARGE', token);
const footerFile = books.get(context.simpleV70ReadExternalRef_('FOOTER').spreadsheetId);
context.simpleV70DeleteProjectFiles_(db, 'FOOTER');
assert.equal(footerFile.trashed, true, 'Delete Project leaked its dedicated file');
assert.equal(context.simpleV70ReadExternalRef_('FOOTER'), null);

// A reader in the rename gap must not create an empty replacement sheet.
const ensureSchema=ast.body.find(n=>n.type==='FunctionDeclaration'&&n.id.name==='ensureRecordSchema_');
vm.runInContext(source.slice(...ensureSchema.range),context);
context.ensureSheetWithHeaders_=()=>{throw new Error('Unexpected empty sheet creation');};
props.setProperty('active_RENAME_GAP','in-flight');
assert.throws(()=>context.ensureRecordSchema_(db,'RENAME_GAP'),/Snapshot project sedang disimpan/);
assert.throws(()=>context.ensureRecordSchema_(db,'LARGE'),/file project/);
// Re-saving an external project reuses its project file and persists its link in PROJECTS.
token = begin('LARGE', 2); append('LARGE', token, rows);
assert.equal(context.readSimpleV70Session_(token).externalSpreadsheetId, fileId);
assert.equal(context.simpleV70ReadExternalRef_('LARGE').spreadsheetId, fileId);
pointerFailure = true;
const failed = finish('LARGE', token);
pointerFailure = false;
assert.equal(failed.success, false);
assert.equal(context.simpleV70ReadExternalRef_('LARGE').spreadsheetId, fileId);
assert.equal(read('LARGE').rows[0].nPlusFinal, 7);
assert.equal(sheets.has('LARGE'), false, 'Failed pointer removal exposed local snapshot');
context.abortProjectSimpleSaveV70('LARGE', token);

// In-flight external sessions from the older V72 path remain compatible.
token = begin('LARGE', 2);
const stale = context.readSimpleV70Session_(token);
stale.externalSpreadsheetId = fileId;
context.writeSimpleV70Session_(token, stale);
assert.equal(context.appendProjectSimpleSaveV70('LARGE', token, 0, rows).success, true);
const externalSessionSave = finish('LARGE', token);
assert.equal(externalSessionSave.success,true,externalSessionSave.message);
cleanup('LARGE',externalSessionSave);

token=begin('LARGE',2);append('LARGE',token,rows);
const migrated = finish('LARGE',token);
assert.equal(migrated.success, true, migrated.message);
assert.equal(migrated.storageKind, 'PROJECT_FILE');
assert.equal(context.simpleV70ReadExternalRef_('LARGE').spreadsheetId, fileId);
assert.equal(context.simpleV70ProjectSheet_(db, 'LARGE').getName(),'LARGE');
assert.equal(read('LARGE').rows[0].nPlusFinal, 7);
assert.equal(file.trashed, false, 'Backup removed before successful save response');
cleanup('LARGE', migrated);
assert.equal(file.trashed, false,'Active per-project spreadsheet remains available after cleanup');
assert.equal(read('LARGE').rows[0].nPlusFinal, 7);
console.log('PASS: 102,372-record round trip; database and footer capacity fallback, project URL registry, legacy reads, pointer rollback, abort, cleanup and session guards.');

// A partially successful registry write must not strand the committed snapshot.
{
  db.cellLimit=Infinity;
  const originalToken=begin('PARTIAL_REGISTRY',2);
  append('PARTIAL_REGISTRY',originalToken,rows);
  const originalSave=finish('PARTIAL_REGISTRY',originalToken);
  assert.equal(originalSave.success,true,originalSave.message);
  cleanup('PARTIAL_REGISTRY',originalSave);
  const oldSheet=sheets.get('PARTIAL_REGISTRY');
  db.cellLimit=cells(db);
  const failedToken=begin('PARTIAL_REGISTRY',2);
  const failedSession=context.readSimpleV70Session_(failedToken);
  assert.ok(failedSession.externalSpreadsheetId);
  append('PARTIAL_REGISTRY',failedToken,rows);
  const update=context.updateProjectRowV2_;
  let failOnce=true;
  context.updateProjectRowV2_=(ss,id,patch)=>{
    const merged={...registry.get(id),...patch};registry.set(id,merged);
    if(failOnce){failOnce=false;throw new Error('Registry transport failed after write');}
    return merged;
  };
  const failedSave=finish('PARTIAL_REGISTRY',failedToken);
  context.updateProjectRowV2_=update;
  assert.equal(failedSave.success,false);
  assert.strictEqual(context.simpleV70ProjectSheet_(db,'PARTIAL_REGISTRY'),oldSheet);
  assert.equal(registry.get('PARTIAL_REGISTRY').projectSpreadsheetId,'');
  assert.equal(context.simpleV70ReadExternalRef_('PARTIAL_REGISTRY'),null);
  assert.equal(read('PARTIAL_REGISTRY').rows[0].nPlusFinal,7);
  context.abortProjectSimpleSaveV70('PARTIAL_REGISTRY',failedToken);
  assert.equal(books.get(failedSession.externalSpreadsheetId).trashed,true);
  db.cellLimit=Infinity;
  registry.set('BAD_REFERENCE',{projectSpreadsheetId:'some-file',projectSpreadsheetSheetId:''});
  assert.throws(()=>context.simpleV70ReadExternalRef_('BAD_REFERENCE'),/ID tab/);
  registry.delete('BAD_REFERENCE');
  console.log('PASS: partial registry write rollback clears new external pointer and preserves previous snapshot; missing tab ID is rejected.');
}

// User's two-row TARGET input -> calculation -> frontend collector -> real Save
// endpoints -> compact project reader. No live Google services are required.
const inputFixture = require('./fixtures/target-ogm-input.cjs');
const {loadEngineContext,runCoreScenario} = require('./lib/calculation-characterization-harness.cjs');
const {loadFrontend} = require('./lib/load-frontend.cjs');
const engine = loadEngineContext();
const targetHtml = fs.readFileSync('Index.html','utf8').replace(
  '  function createSimpleCollectorV70_(){',
  '  window.testCollector=createSimpleCollectorV70_; window.testCollectRow=collectSimpleRowV70_; window.testShared=createSharedContextV82_; window.testPackWorkflow=compactWorkflowV82_;\n' +
  '  function createSimpleCollectorV70_(){');
const targetApp = loadFrontend(targetHtml);
const targetState = vm.runInContext('state',targetApp);
for (const [raw, expected] of [
  ['\u00a0 1.356&#x20;',1356],['12&nbsp;',12],['1.356,50',1356.5],
  ['0',0],[0,0],[1.356,1.356],['\u00a0 &#x20;',null],['-',null],['T',null]
]) {
  assert.equal(engine.parseTargetNumberV75_(raw),expected);
  assert.equal(targetApp.parseTargetNumberV75_(raw),expected);
}
for (const rows of [inputFixture.rows,inputFixture.flattenedRows]) {
  const serverTarget=engine.parseTargetV2_(rows);
  const browserTarget=targetApp.parseTargetPreviewV4_(rows);
  assert.deepEqual(Array.from(serverTarget.branches),inputFixture.branches);
  assert.equal(browserTarget.items[0].c2,12);
  assert.equal(serverTarget.items[0].total,7664);
  inputFixture.branches.forEach((branch,index)=>{
    assert.equal(serverTarget.items[0].targetOgmByBranch[branch],inputFixture.values[index]);
    assert.equal(browserTarget.items[0].targetOgmByBranch[branch],inputFixture.values[index]);
  });
}
for (const name of ['parseTargetTextV75_','parseTargetNumberV75_','resolveTargetBranchV75_']) {
  assert.equal(targetApp[name].toString(),engine[name].toString(),'Browser/core helper parity: '+name);
}
assert.equal(targetApp.parseTargetInputV75_.toString(),engine.parseTargetV2_.toString());
assert.equal(engine.resolveTargetBranchV75_('SSZ1',{}, {MDO:575}),'MDO');
assert.equal(engine.resolveTargetBranchV75_('MDO',{}, {MDO2:575}),'MDO2');
assert.equal(engine.resolveTargetBranchV75_('SRZ1',{}, {KDR:240}),'KDR');
assert.equal(engine.resolveTargetBranchV75_('SOZ1',{}, {PLU:738}),'PLU');
assert.equal(engine.resolveTargetBranchV75_('SSZ1',{SSZ1:'BKS'}, {MDO2:575,BKS:1356}),'BKS');
assert.equal(engine.resolveTargetBranchV75_('SSZ1',{SSZ1:'CUSTOM'}, {MDO2:575}),'CUSTOM');
const brokenHeader=inputFixture.rows.map(row=>row.slice()); brokenHeader[1][17]='WRONG';
assert.throws(()=>engine.parseTargetV2_(brokenHeader),/Header TAG\/TARGET OGM/);
assert.throws(()=>targetApp.parseTargetPreviewV4_(brokenHeader),/Header TAG\/TARGET OGM/);

const sourceScenario=require('./fixtures/calculation-characterization-input.json').scenarios[0];
const targetScenario=JSON.parse(JSON.stringify(sourceScenario));
targetScenario.targetRows=inputFixture.rows;
targetScenario.masterRuntime.branchMap={};
targetScenario.masterRuntime.itemMap={'108391':{...sourceScenario.masterRuntime.itemMap['100001'],plu:'108391'}};
targetScenario.masterRuntime.tokoMap={};
targetScenario.rawSources=inputFixture.rawBranches.map(branch=>{
  const raw=JSON.parse(JSON.stringify(sourceScenario.rawSources[0]));
  raw.rows2D[0][9]='108391 - FRISIAN FLAG UHT LOWFAT946ML';
  raw.fileName=branch+'.xls';
  raw.rows2D.slice(2).forEach(row=>{
    row[6]=branch;
    targetScenario.masterRuntime.tokoMap[branch+'||'+row[7]]={
      branch,store:row[7],namaStore:row[8],statusAreaToko:'NASIONAL'
    };
  });
  return raw;
});
const calculated=runCoreScenario(engine,targetScenario);
assert.equal(calculated.records.length,33);
calculated.records.forEach(record=>{
  const index=inputFixture.rawBranches.indexOf(record.branch);
  assert.equal(record.targetOgm,inputFixture.values[index]);
  assert.equal(record.targetBranch,inputFixture.branches[index]);
  assert.equal(record.targetQtyCabang,100);
});
targetState.targetDataParsed=targetApp.parseTargetPreviewV4_(inputFixture.rows);
targetState.rows=calculated.records.map(record=>targetApp.mapServerRecordToClientRow(record));
// Save must take the authoritative input value even if a client row is stale zero.
targetState.rows.forEach(row=>{row.targetOgm=0;});
const targetCollector=targetApp.testCollector();
const targetBase=targetState.rows.map((row,index)=>targetApp.testCollectRow(targetCollector,row,index));
assert.equal(targetCollector.targets.length,11);
token=begin('TARGET_INPUT',targetBase.length);
append('TARGET_INPUT',token,targetBase);
const targetSave=context.finishProjectSimpleSaveV70('TARGET_INPUT',token,targetCollector.targets,[],{},'tester');
assert.equal(targetSave.success,true,targetSave.message);
const targetLoaded=read('TARGET_INPUT');
targetLoaded.rows.forEach(record=>{
  const index=inputFixture.rawBranches.indexOf(record.branch);
  assert.equal(record.targetOgm,inputFixture.values[index]);
  assert.equal(record.targetQtyCabang,100,'Branch quantity stays separate from OGM');
  assert.equal(record.targetQtyToko,100,'Store quantity is preserved');
});
assert.equal(targetLoaded.meta.byPlu['108391'].targetOgm,7663,
  'Branch values sum to 7,663; the supplied TOTAL 7,664 is not substituted or multiplied by stores');
cleanup('TARGET_INPUT',targetSave);
targetState.targetDataParsed.items[0].targetOgmByBranch.BKS=null;
assert.throws(()=>targetApp.testCollectRow(targetApp.testCollector(),targetState.rows[0],0),/Target OGM input belum valid/);
targetState.targetDataParsed.items[0].targetOgmByBranch.BKS=0;
const zeroCollector=targetApp.testCollector();
targetApp.testCollectRow(zeroCollector,targetState.rows[0],0);
assert.equal(zeroCollector.targets[0][4],0,'Explicit source zero remains zero');
console.log('PASS: supplied TARGET header/numeric formats, branch conversion, calculation, authoritative Save and historical OGM/branch/store round trip; blank targets rejected and true zero preserved.');

// V78: real client collector -> transactional sheet -> real historical mapper/workflow.
{
  targetState.targetDataParsed = null;
  targetState.currentProjectId = 'ROUNDTRIP78';
  targetState.currentProjectMeta = {projectStage:'SND_PROCESSED',consolidationStatus:'COMPLETED'};
  targetState.historicalReviewContextAvailableV63 = true;
  targetState.rows = [
    {id:'N1',branchCode:'B',base:{kdStore:'S1',namaStore:'Store One'},plu:'P',desc:'Product',distributionType:'NASIONAL',
      targetOgm:10,c2:2,nCalculated:3,nAdjusted:3,nFinal:3,reviewStatus:'RESOLVED',status:'NEED REVIEW',
      adjustmentReason:'Accepted unchanged',staticFlags:[{code:'HIGH',label:'High quantity'}],
      sndAction:'Setting N+',sndMatchStatus:'PROCESSED',nAfterSND:3,
      calculationWindowStart:'2026-10-13',calculationWindowEnd:'2026-10-19'},
    {id:'N2',branchCode:'B',base:{kdStore:'S2'},plu:'P',distributionType:'NASIONAL',targetOgm:10,c2:2,
      nCalculated:5,nAdjusted:5,nFinal:5,status:'NORMAL',sndAction:'Setting N+',sndMatchStatus:'PROCESSED',nAfterSND:5},
    {id:'T1',branchCode:'T',base:{kdStore:'S3'},plu:'P',distributionType:'TITIP',targetOgm:10,c2:2,
      nCalculated:6,nAdjusted:6,nFinal:0,status:'NORMAL',sndAction:'Alokasi WH',sndMatchStatus:'PROCESSED',
      nAfterSND:0,preSndNFinal:6,isWhAllocation:true}
  ];
  targetState.sessionWorkflow = {
    consolidation:{status:'COMPLETED'},
    snd:{byArea:{
      NASIONAL:[{feedbackArea:'NASIONAL',branch:'B',plu:'P',sndAction:'Setting N+',matchStatus:'PROCESSED',
        matchedStoreCount:2,matchedRowsV55_:targetState.rows.slice(0,2),sourceFileName:'x'.repeat(31000)}],
      TITIP:[{feedbackArea:'TITIP',branch:'T',plu:'P',sndAction:'Alokasi WH',matchStatus:'PROCESSED',matchedStoreCount:1}]
    },notRequired:false},
    resume:{status:'READY'},finalization:null
  };
  const checkpoint = targetApp.sessionWorkflowV55_.snapshot();
  assert.equal(checkpoint.snd.byArea.NASIONAL[0].matchedRowsV55_, undefined, 'No duplicated base records in checkpoint');
  const collector = targetApp.testCollector();
  collector.sharedContext = targetApp.testShared();
  const base = targetState.rows.map((row,i)=>targetApp.testCollectRow(collector,row,i));
  assert.equal(collector.overrides.length, 0, 'New saves never duplicate BASE decisions as OVERRIDE records');
  const saveToken = begin('ROUNDTRIP78', base.length);
  append('ROUNDTRIP78',saveToken,base);
  const saved = context.finishProjectSimpleSaveV70('ROUNDTRIP78',saveToken,collector.targets,[],
    {workflow:targetApp.testPackWorkflow(checkpoint),projectStage:'SND_PROCESSED'},'tester');
  assert.equal(saved.success,true,saved.message);
  assert.equal(sheets.get('ROUNDTRIP78').getMaxColumns(),12);
  const loaded = read('ROUNDTRIP78');
  assert.ok(loaded.manifest.workflowChunks > 1,'Large workflow is split below the cell text limit');
  assert.equal(loaded.reviewContextAvailable,true);
  assert.equal(loaded.rows[0].reviewStatus,'RESOLVED');
  assert.equal(loaded.rows[0].namaStore,'Store One');
  assert.equal(JSON.parse(loaded.rows[0].staticFlagsJson)[0].code,'HIGH');
  assert.equal(loaded.rows[2].nPlusCalculated,6);
  assert.equal(loaded.rows[2].nPlusAdjusted,6);
  assert.equal(loaded.rows[2].nPlusFinal,0);
  assert.equal(loaded.rows[2].nPlusAfterSND,0);
  assert.equal(registry.get('ROUNDTRIP78').workflow,undefined,'Large checkpoint is not written to PROJECTS registry');
  const previousRows = targetState.rows;
  targetState.rows = loaded.rows.map(row=>targetApp.mapServerRecordToClientRow(row));
  targetState.loadedWorkflowV78 = loaded.workflow;
  targetApp.sessionWorkflowV55_.afterProjectResume(previousRows,'ROUNDTRIP78');
  assert.equal(targetApp.sessionWorkflowV55_.isLive(),true);
  assert.equal(targetApp.sessionWorkflowV55_.sndSummary().overallStatus,'PROCESSED');
  assert.strictEqual(targetState.sessionWorkflow.snd.byArea.NASIONAL[0].matchedRowsV55_[0],targetState.rows[0]);
  assert.equal(targetApp.sessionWorkflowV55_.processSnd('NASIONAL').alreadyProcessed,true);
  assert.equal(targetApp.sessionWorkflowV56_.buildResume().grandTotal.P,8);
  const previewNodes = {sndWhPreviewBodyV43:{innerHTML:''},sndWhPreviewKpisV43:{innerHTML:''}};
  targetApp.document.getElementById = id=>previewNodes[id] || null;
  targetApp.renderSndFeedbackView();
  assert.match(previewNodes.sndWhPreviewBodyV43.innerHTML,/TITIP/);
  assert.match(previewNodes.sndWhPreviewBodyV43.innerHTML,/APPLIED/);
  // Legacy full-schema writes must fail before adding any column.
  const schemaFunction=ast.body.find(n=>n.type==='FunctionDeclaration' && n.id.name==='ensureRecordSchema_');
  vm.runInContext(source.slice(...schemaFunction.range),context);
  context.migrateSheetHeaders_=()=>{throw new Error('Unexpected schema mutation');};
  assert.throws(()=>context.ensureRecordSchema_(db,'ROUNDTRIP78'),/snapshot ringkas/);
  assert.equal(sheets.get('ROUNDTRIP78').getMaxColumns(),12);
  // Saved MATCHED decisions can resume processing after references are rebound.
  targetState.sessionWorkflow.snd.byArea.TITIP[0].matchStatus='MATCHED';
  const matchedCheckpoint=targetApp.sessionWorkflowV55_.snapshot();
  const oldRows=targetState.rows;
  targetState.rows=loaded.rows.map(row=>targetApp.mapServerRecordToClientRow(row));
  targetState.loadedWorkflowV78=matchedCheckpoint;
  targetApp.sessionWorkflowV55_.afterProjectResume(oldRows,'ROUNDTRIP78');
  targetApp.showStatus=()=>{};
  assert.equal(targetApp.sessionWorkflowV55_.processSnd('TITIP').processedRecords,1);
  assert.equal(targetState.rows[2].nFinal,0);
  cleanup('ROUNDTRIP78',saved);
  console.log('PASS: V78 BASE decisions/context, chunked SND checkpoint, historical rebind, WH preview, unsaved Resume, idempotent SND and schema-growth guard.');
}

// V82 lossless context sharing across chunks, and compact SND feedback tables.
{
  const recordCount = 11003;
  targetState.targetDataParsed = null;
  const fixture = Array.from({length:recordCount},(_,i)=>({
    id:'SH'+i,branchCode:'B',plu:'P'+i%13,desc:'Product '+i%13,
    base:{kdStore:'S'+i%31,namaStore:'Store '+i%31,rangeSales:'A',jenis:'REG',type:'S',hk:0,tanggalBuka:'2024-01-01',spd:i%7},
    targetOgm:100,c2:12,targetQtyCabang:77,targetQtyToko:i%5,
    nCalculated:9,nAdjusted:8,nFinal:i%2?8:0,reviewStatus:'RESOLVED',adjustmentReason:'Accepted',
    status:'NEED REVIEW',distributionType:i%2?'NASIONAL':'TITIP',
    staticFlags:[{code:'HIGH',label:'Repeated \u00e9 \u6f22 \ud83d\ude00 warning'}],ruleBounds:{min:0,max:8},
    ruleMatched:'CAP',ruleExplanation:'Repeated explanation of the same calculation rule. '.repeat(12),
    calculationWindowStart:'2026-10-13',calculationWindowEnd:'2026-10-19',rangeSalesMethod:'RANK',
    sndAction:i%2?'Setting N+':'Alokasi WH',sndMatchStatus:'PROCESSED',isWhAllocation:i%2===0,
    nAfterSND:i%2?8:0,preSndNFinal:8,rangeSalesRank:0,nPlusContrib:2,matrixNPlus:9,
    asq:0,contAsqPct:null,deviasiPct:'',gap:undefined
  }));
  const rawCollector = targetApp.testCollector(), sharedCollector = targetApp.testCollector();
  sharedCollector.sharedContext = targetApp.testShared();
  assert.deepEqual(JSON.parse(JSON.stringify(sharedCollector.sharedContext.fields)),
    JSON.parse(JSON.stringify(context.simpleV70ContextFieldsV82_())), 'Encoder/decoder field order is a storage contract');
  const rawRows = fixture.map((row,i)=>targetApp.testCollectRow(rawCollector,row,i));
  // Compact collection must not stringify flags only to parse them immediately.
  const nativeParse = vm.runInContext('JSON.parse',targetApp);
  vm.runInContext("JSON.parse = function(){throw new Error('Unexpected parse during compact collection');}",targetApp);
  let sharedRows;
  try { sharedRows = fixture.map((row,i)=>targetApp.testCollectRow(sharedCollector,row,i)); }
  finally { targetApp.__restoreParse = nativeParse; vm.runInContext('JSON.parse = __restoreParse; delete __restoreParse;',targetApp); }
  const storageRows = sharedRows.map(row=>['BASE',...row]);
  const decodeCache = new Map();
  sharedRows.forEach((row,i)=>{
    const decoded = context.simpleV70DecodeSharedContextV82_(JSON.parse(row[10]),i,storageRows,decodeCache);
    assert.deepEqual(JSON.parse(JSON.stringify(decoded)),JSON.parse(rawRows[i][10]),'Lossless context '+i);
  });
  assert.ok(sharedCollector.sharedContext.stats.storedChars < sharedCollector.sharedContext.stats.originalChars * 0.4);
  assert.ok(JSON.parse(sharedRows[10001][10]).g.some(value=>typeof value==='number' && value<10000),'Cross-chunk context references');
  const feedback = Array.from({length:1000},(_,i)=>({feedbackId:'F'+i,
    sourceFileName:'Long shared feedback file name.xlsx',uploadBatchId:'BATCH_20261021',
    uploadedAt:'2026-10-21T01:00:00Z',processedAt:'2026-10-21T02:00:00Z',processedBy:'operator',
    feedbackArea:'TITIP',branch:'B',store:'',plu:'P'+i%13,sndAction:'Alokasi WH',
    matchStatus:'PROCESSED',rawValue:0,matchNote:null,matchedStoreCount:31,extra:{nested:[false,0,'']}}));
  const workflow = {version:1,reviewContextAvailable:true,consolidation:{status:'COMPLETED'},
    snd:{byArea:{TITIP:feedback,NASIONAL:[]},notRequired:false},resume:{status:'READY',confirmedAt:null},finalization:null};
  const packed = targetApp.testPackWorkflow(workflow);
  assert.equal(packed.snd.byArea.TITIP.encoding,'SND_TABLE_V82');
  assert.equal(Array.isArray(workflow.snd.byArea.TITIP),true,'Packing cannot mutate live state');
  const unpacked = context.simpleV70DecodeWorkflowV82_(JSON.parse(JSON.stringify(packed)));
  assert.deepEqual(JSON.parse(JSON.stringify(unpacked)),workflow,'Every feedback field restored');
  unpacked.snd.byArea.TITIP[0].extra.nested[0]=true;
  assert.equal(unpacked.snd.byArea.TITIP[1].extra.nested[0],false,'Shared values must not introduce mutable aliasing');
  const result = {};
  for (const [project,baseRows,collector,checkpoint] of [
    ['RAW82',rawRows,rawCollector,workflow],['SHARED82',sharedRows,sharedCollector,packed]]) {
    const token = begin(project,recordCount);
    const batchRows = project === 'RAW82' ? 1000 : 5000;
    for(let offset=0;offset<recordCount;offset+=batchRows) append(project,token,JSON.stringify(baseRows.slice(offset,offset+batchRows)),offset);
    result[project]=context.finishProjectSimpleSaveV70(project,token,collector.targets,[],{workflow:checkpoint},'tester');
    assert.equal(result[project].success,true,result[project].message);
  }
  const raw = read('RAW82'), shared = read('SHARED82');
  assert.deepEqual(JSON.parse(JSON.stringify(shared.rows)),JSON.parse(JSON.stringify(raw.rows)),'All loaded columns equal uncompressed snapshot');
  assert.deepEqual(JSON.parse(JSON.stringify(shared.workflow)),JSON.parse(JSON.stringify(raw.workflow)));
  assert.equal(shared.reviewContextAvailable,true);
  const rawSheet = sheets.get('RAW82'); rawSheet.data[0][0]='NPLUS_SIMPLE_V78';
  assert.equal(read('RAW82').rows[0].ruleExplanation,fixture[0].ruleExplanation,'V78 files remain readable');
  assert.equal(read('RAW82').reviewContextAvailable,true);
  const invalidToken=begin('SHARED82',2);
  const beforeSheetId=sheets.get('SHARED82').id;
  for (const invalid of [{v:82,g:[0,0,0,0,0]},{v:82,g:[[3,1],[0],[0],[0],[0]]}]) {
    assert.equal(context.appendProjectSimpleSaveV70('SHARED82',invalidToken,0,
      JSON.stringify([['BAD','B','S','P',1,0,0,0,'','',JSON.stringify(invalid)]])).success,false);
  }
  assert.equal(context.readSimpleV70Session_(invalidToken).writtenUntil,0);
  assert.equal(context.abortProjectSimpleSaveV70('SHARED82',invalidToken).success,true);
  assert.equal(sheets.get('SHARED82').id,beforeSheetId);
  const badWorkflow=JSON.parse(JSON.stringify(packed)); badWorkflow.snd.byArea.TITIP.rows[0][1]=999999;
  assert.throws(()=>context.simpleV70DecodeWorkflowV82_(badWorkflow),/SND ringkas/);
  const saturated = targetApp.testCollector(); saturated.sharedContext=targetApp.testShared(); saturated.sharedContext.entries=20000;
  const uncached=targetApp.testCollectRow(saturated,fixture[0],0);
  assert.ok(JSON.parse(uncached[10]).g.every(Array.isArray),'Memory cap falls back to full inline data');
  console.log('PASS: V82 '+recordCount+'-row differential round trip; context chars reduced '+
    Math.round(100*(1-sharedCollector.sharedContext.stats.storedChars/sharedCollector.sharedContext.stats.originalChars))+
    '%; workflow chars reduced '+Math.round(100*(1-JSON.stringify(packed).length/JSON.stringify(workflow).length))+
    '%; cross-chunk refs, null/zero/empty, Unicode, flags, bounds, WH, V78 and malformed refs validated.');
  console.log('V82 measured context groups: '+JSON.stringify(sharedCollector.sharedContext.stats.groups));
  cleanup('RAW82',result.RAW82); cleanup('SHARED82',result.SHARED82);
}

// Exercise the real update helper (the transactional harness above mocks it).
{
  const node=ast.body.find(n=>n.type==='FunctionDeclaration' && n.id.name==='updateProjectRowV2_');
  let lookups=0, written, current=['ORIGINAL','keep unknown'];
  const found={rowNum:2,data:{status:'CALCULATED',projectStage:'CALCULATED',custom:'keep'},sheet:{
    getLastColumn:()=>2,getRange:()=>({getValues:()=>[current.slice()],setValues(values){written=values;current=values[0].slice();}})}};
  const local={FORMULA_VERSION_V2:'F',RULE_VERSION_V2:'R',nowIso_:()=> 'now',
    findProjectRow_(){lookups++;return found;},
    buildProjectRowForActualHeadersV2_(sheet,merged,existing){return [merged.status,existing[1]];}};
  vm.createContext(local);vm.runInContext(source.slice(...node.range),local);
  const updated=local.updateProjectRowV2_({},'P',{status:'SAVED',projectStage:'SAVED'},'tester',found);
  assert.equal(lookups,0);assert.equal(updated.status,'SAVED');assert.equal(updated.custom,'keep');
  assert.equal(written[0][1],'keep unknown');assert.equal(found.data.status,'CALCULATED','Lookup remains immutable for rollback');
  local.updateProjectRowV2_({},'P',found.data,'tester',found);
  assert.equal(lookups,0);assert.equal(written[0][0],'CALCULATED','Rollback reuses the same locked lookup');
  local.updateProjectRowV2_({},'P',{},'tester');assert.equal(lookups,1,'Older callers still look up the project');
  assert.equal(local.updateProjectRowV2_({},'P',{},'tester',null),null);assert.equal(lookups,1);
  console.log('PASS: no JSON.parse in V82 collector; one registry lookup per finish; real update/rollback reuse lookup with legacy fallback.');
}
