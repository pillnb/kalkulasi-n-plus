const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto, createHash } = require('node:crypto');
const espree = require('espree');

const source = fs.readFileSync('Code.js', 'utf8');
const ast = espree.parse(source, { ecmaVersion: 'latest', range: true });
const declarations = new Map(ast.body.filter(n => n.type === 'FunctionDeclaration').map(n => [n.id.name, source.slice(...n.range)]));
const functions = [
  'beginProjectLiteSaveV60', 'appendProjectLiteSaveV60', 'finishProjectLiteSaveV60',
  'abortProjectLiteSaveV60', 'cleanupProjectLiteSaveV66', 'cleanupLiteV60Sessions_',
  'deleteLiteV60Storage_', 'liteV60DriveFolderName_', 'findLiteV60DriveFolder_',
  'liteV60SessionKey_', 'readLiteV60Session_', 'writeLiteV60Session_', 'deleteLiteV60Session_',
  'liteV60ChunkFileName_', 'readLiteV60DriveChunk_',
  'liteV64RefKey_', 'readProjectLiteV64Ref_', 'writeProjectLiteV64Ref_',
  'replaceJsonFileInFolderV64_', 'readJsonFileFromFolderV64_', 'openProjectLiteFolderV64_',
  'readProjectLiteSnapshotV64_', 'readProjectLiteMetaV64_', 'readProjectLiteAuditV64_',
  'buildLiteMetaIndexV64_', 'buildLiteOverrideIndexV64_',
  'normalizeLiteMetaRowsV60_', 'normalizeLiteOverrideRowsV60_',
  'liteSaveProgressKeyV65_', 'setLiteSaveProgressV65_', 'getProjectLiteSaveProgressV65', 'liteSaveStageLabelV65_'
];
const values = new Map(), cache = new Map(), folders = new Map();
let sequence = 0, locked = false, failWrite = false, failRegistry = false, commitHook;
const counts = { files:0, scans:0, folderSearches:0, lockEntries:0 };
const iterator = items => { let i=0; return { hasNext:() => i < items.length, next:() => items[i++] }; };
function makeFolder(name) {
  const id = 'folder-' + (++sequence);
  const folder = {
    id, name, trashed:false, files:[], children:[],
    getId:() => id, getName() { return this.name; }, isTrashed() { return this.trashed; },
    getDateCreated:() => new Date(),
    setName(name) { assert.equal(locked,false); this.name=name; },
    setTrashed(v) { assert.equal(locked,false); this.trashed=v; },
    createFolder(name) { assert.equal(locked,false); const f=makeFolder(name); this.children.push(f); return f; },
    getFolders() { return iterator(this.children.filter(f => !f.trashed)); },
    getFoldersByName(name) { counts.folderSearches++; return iterator(this.children.filter(f => !f.trashed && f.name===name)); },
    getFilesByName(name) { return iterator(this.files.filter(f => !f.trashed && f.blob.name===name)); },
    createFile(blob) {
      assert.equal(locked,false,'Drive write inside global lock');
      if (failWrite) throw new Error('Injected Drive failure');
      counts.files++;
      const file={blob, trashed:false, getBlob:() => blob, setTrashed(v) { this.trashed=v; }};
      this.files.push(file); return file;
    }
  };
  folders.set(id,folder); return folder;
}
const root = makeFolder('P');
const props = {
  getProperty:key => values.get(key) || null,
  setProperty:(key,value) => values.set(key,value),
  deleteProperty:key => values.delete(key), getProperties:() => Object.fromEntries(values)
};
const sheet = { getSheets() { counts.scans++; return []; }, getSheetByName:() => null };
const context = {
  LITE_V60_PROP_PREFIX_:'session_', LITE_V64_REF_PREFIX_:'ref_', LITE_V60_MAX_AGE_MS_:7200000,
  LITE_V60_CHUNK_SIZE_:2, LITE_SAVE_PROGRESS_TTL_V65_:21600,
  LITE_SAVE_IMPL_V65_:'V66_INCREMENTAL_DRIVE', LITE_V64_VERSION_:'NPLUS_LITE_V64_DRIVE',
  LITE_V66_VERSION_:'NPLUS_LITE_V66_DRIVE',
  FORMULA_VERSION_V2:'F', RULE_VERSION_V2:'R',
  PropertiesService:{getScriptProperties:() => props},
  CacheService:{getScriptCache:() => ({get:k => cache.get(k),put:(k,v) => cache.set(k,v)})},
  DriveApp:{getFolderById(id) { if(!folders.has(id)) throw new Error('Missing folder'); return folders.get(id); }},
  Utilities:{getUuid:() => 'token-' + (++sequence), newBlob:(text,type,name) => ({name,getDataAsString:() => text})},
  nowIso_:() => new Date().toISOString(), getCurrentUser_:() => 'tester',
  getDb_:() => sheet, calculationProjectFolderV48_:() => root,
  findProjectRow_:() => ({data:{status:'CALCULATED'}}),
  updateProjectRowV2_(ss,id,patch) { if(failRegistry) throw new Error('Injected registry failure'); return patch; },
  withLock_(fn) {
    counts.lockEntries++;
    if(commitHook) { const hook=commitHook; commitHook=null; hook(); }
    locked=true; try { return fn(); } finally { locked=false; }
  },
  cleanupSaveV7Sessions_() {}, calculationMetaSheetNameV50_:id => 'CALC_META_'+id,
  workbookCellDiagnosticsV65_:() => null, jsonSafeForClient_:v => v,
  friendlyError_:(name,err) => ({success:false,message:name+': '+err.message}),
  normV2_:v => String(v ?? '').trim().toUpperCase()
};
vm.createContext(context);
vm.runInContext(functions.map(name => { assert.ok(declarations.has(name),name); return declarations.get(name); }).join('\n'), context);

const baseline = [['R1','B','S1','P1',10,'NASIONAL','HIGH','WARNING'],['R2','B','S2','P1',20,'NASIONAL','LOW','NORMAL'],['R3','B','S3','P1',30,'TITIP','LOW','NORMAL']];
const meta = [['B','B','P1','Product',80,2]];
const hash = rows => createHash('sha256').update(JSON.stringify(rows)).digest('hex');
function begin(rows, baselineHash=hash(rows)) {
  const res=context.beginProjectLiteSaveV60('P', rows.length, 'tester', {baselineHash,requestId:'req-'+sequence});
  assert.equal(res.success,true,res.message); return res;
}
function upload(session, rows) {
  for(let i=0;i<rows.length;i+=2) {
    const result=context.appendProjectLiteSaveV60('P',session.saveToken,i,rows.slice(i,i+2));
    assert.equal(result.success,true,result.message);
  }
}
function finish(session, overrides=[], audit=[], metadata=meta) {
  return context.finishProjectLiteSaveV60('P',session.saveToken,metadata,overrides,audit,{totalRecords:baseline.length},'tester');
}
function cleanup(result) {
  const res=context.cleanupProjectLiteSaveV66('P',result.snapshotFolderId);
  assert.equal(res.success,true,res.message); assert.equal(res.warnings.length,0); return res;
}

const first=begin(baseline);
assert.equal(first.implementationVersion,'V66_INCREMENTAL_DRIVE');
assert.equal(counts.scans,0); assert.equal(counts.lockEntries,0);
assert.equal(finish(first).success,false,'Incomplete upload accepted');
assert.equal(context.appendProjectLiteSaveV60('P',first.saveToken,2,baseline.slice(2)).success,false,'Out-of-order upload accepted');
upload(first,baseline);
const saved1=finish(first,[],[{action:'FIRST'}]);
assert.equal(saved1.success,true,saved1.message);
assert.equal(counts.files,3,'Full save should write two chunks plus one metadata file');
assert.equal(counts.scans,0,'Workbook scanned on successful save');
assert.equal(counts.folderSearches,0,'Chunk path searched folders by name');
assert.equal(context.readProjectLiteSnapshotV64_('P').rows.length,3);
assert.equal(context.readProjectLiteMetaV64_('P').rows[0].targetOgm,80);
cleanup(saved1);
const baselineId=context.readProjectLiteV64Ref_('P').baselineFolderId;

const filesBefore=counts.files, scansBefore=counts.scans;
const second=begin(baseline);
assert.equal(second.reuseBaseline,true);
const override=[['R1',15,15,15,'','RESOLVED','ADJUSTED','review','','','']];
const saved2=finish(second,override,[{action:'ADJUST'}]);
assert.equal(saved2.success,true,saved2.message);
assert.equal(saved2.reusedBaseline,true);
assert.equal(counts.files-filesBefore,1,'Unchanged baseline was uploaded or metadata split into multiple files');
assert.equal(counts.scans,scansBefore);
assert.ok(saved2.timingsMs.WRITE_MANIFEST >= 0);
cleanup(saved2);
assert.equal(folders.get(baselineId).trashed,false,'Shared baseline deleted');
let loaded=context.readProjectLiteSnapshotV64_('P').rows;
assert.equal(loaded[0].nPlusCalculated,10);
assert.equal(loaded[0].nPlusFinal,15);
assert.equal(loaded[0].status,'ADJUSTED');
assert.equal(loaded[0].baselineSystemStatus,'WARNING');
assert.equal(context.readProjectLiteAuditV64_('P').length,2);

// A second reused snapshot should retire only the old metadata folder.
const third=begin(baseline), saved3=finish(third,override,[],[['B','B','P1','Product',90,2]]);
assert.equal(saved3.success,true,saved3.message); cleanup(saved3);
assert.equal(folders.get(saved2.snapshotFolderId).trashed,true);
assert.equal(folders.get(baselineId).trashed,false);
assert.equal(context.readProjectLiteMetaV64_('P').rows[0].targetOgm,90);

// Failed metadata/registry writes leave the old pointer and baseline intact.
for(const kind of ['drive','registry']) {
  const failed=begin(baseline), previous=context.readProjectLiteV64Ref_('P').folderId;
  failWrite=kind==='drive'; failRegistry=kind==='registry';
  assert.equal(finish(failed).success,false);
  failWrite=false; failRegistry=false;
  assert.equal(context.readProjectLiteV64Ref_('P').folderId,previous);
  assert.equal(folders.get(baselineId).trashed,false);
}

// Both requests may prepare independently, but only one can commit.
const a=begin(baseline), b=begin(baseline);
const winner=finish(a); assert.equal(winner.success,true,winner.message);
assert.equal(finish(b).success,false,'Concurrent save overwrote a newer pointer');
// Also exercise the second conflict check after preparation, inside the lock.
const racing=begin(baseline), beforeRace=context.readProjectLiteV64Ref_('P');
commitHook=() => context.writeProjectLiteV64Ref_('P',{...beforeRace,folderId:'other-winner'});
assert.equal(finish(racing).success,false);
context.writeProjectLiteV64Ref_('P',beforeRace);

const changed=baseline.map(row=>row.slice()); changed[0][4]=99;
const replacement=begin(changed); assert.equal(replacement.reuseBaseline,false); upload(replacement,changed);
const saved4=finish(replacement); assert.equal(saved4.success,true,saved4.message);
assert.equal(context.cleanupProjectLiteSaveV66('P',winner.snapshotFolderId).skipped,true,'Stale cleanup ran');
cleanup(saved4);
assert.equal(folders.get(baselineId).trashed,true,'Replaced baseline leaked');
assert.equal(context.readProjectLiteSnapshotV64_('P').rows[0].nPlusCalculated,99);

// Missing Web Crypto / old clients must fall back to a full upload.
const fallback=begin(changed,''); assert.equal(fallback.reuseBaseline,false);
const activeFolder=context.readLiteV60Session_(fallback.saveToken).folderId;
context.cleanupLiteV60Sessions_(sheet,'P',true);
assert.ok(context.readLiteV60Session_(fallback.saveToken),'Maintenance removed active save session');
assert.equal(folders.get(activeFolder).trashed,false);
const creating=root.createFolder('_LITE_SAVE_V61_not-yet-registered');
context.cleanupLiteV60Sessions_(sheet,'P',true);
assert.equal(creating.trashed,false,'Concurrent begin folder mistaken for an orphan');
const liveFolder=folders.get(saved4.snapshotFolderId);
liveFolder.name='_LITE_SAVE_V61_rename-failed';
liveFolder.getDateCreated=()=>new Date(Date.now()-10800000);
context.cleanupLiteV60Sessions_(sheet,'P',true);
assert.equal(liveFolder.trashed,false,'Committed snapshot with failed rename deleted');

// Legacy V64 separate metadata files remain readable without a baseline pointer.
const legacy=makeFolder('legacy');
function put(folder,name,value) { folder.createFile(context.Utilities.newBlob(JSON.stringify(value),'application/json',name)); }
put(legacy,'_MANIFEST.json',{version:context.LITE_V64_VERSION_,status:'COMMITTED',totalRecords:1,chunkSize:2});
put(legacy,'BASE_000000000.json',{offset:0,count:1,rows:[baseline[0]]});
put(legacy,'_META.json',meta); put(legacy,'_OVERRIDES.json',context.normalizeLiteOverrideRowsV60_(override));
put(legacy,'_AUDIT.json',[{action:'LEGACY'}]);
context.writeProjectLiteV64Ref_('OLD',{folderId:legacy.id,totalRecords:1});
assert.equal(context.readProjectLiteSnapshotV64_('OLD').rows[0].nPlusFinal,15);
assert.equal(context.readProjectLiteMetaV64_('OLD').rows[0].targetOgm,80);
assert.equal(context.readProjectLiteAuditV64_('OLD')[0].action,'LEGACY');

// Exercise client hashing: review does not change baseline, calculation does.
const html=fs.readFileSync('Index.html','utf8');
const clientSource=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)].map(m=>m[1]).find(s=>s.includes('async function baselineHashV66_'));
const clientAst=espree.parse(clientSource,{ecmaVersion:'latest',range:true});
const clientFunctions=[];
const clientDeclarations=new Map();
(function visit(node){
  if(!node||typeof node!=='object')return;
  if(node.type==='FunctionDeclaration')clientDeclarations.set(node.id.name,clientSource.slice(...node.range));
  if(node.type==='FunctionDeclaration'&&['num60_','rowId60_','baselineRows60_','baselineHashV66_'].includes(node.id.name))clientFunctions.push(clientSource.slice(...node.range));
  Object.values(node).forEach(v=>Array.isArray(v)?v.forEach(visit):visit(v));
})(clientAst);
const browser={window:{crypto:webcrypto},TextEncoder,Uint8Array,console}; vm.createContext(browser); vm.runInContext(clientFunctions.join('\n'),browser);
(async()=>{
  const row={id:'R1',branchCode:'B',base:{kdStore:'S1',rangeSales:'HIGH'},plu:'P1',nCalculated:10,nFinal:10,distributionType:'NASIONAL',status:'WARNING'};
  const firstHash=await browser.baselineHashV66_(browser.baselineRows60_([row]));
  row.status='ADJUSTED'; row.nFinal=15;
  assert.equal(await browser.baselineHashV66_(browser.baselineRows60_([row])),firstHash);
  row.nCalculated=11;
  assert.notEqual(await browser.baselineHashV66_(browser.baselineRows60_([row])),firstHash);
  browser.window.crypto=null; assert.equal(await browser.baselineHashV66_([]),'');

  // Run the actual client save orchestrator against the mocked backend.
  browser.window.crypto=webcrypto;
  context.LITE_V60_CHUNK_SIZE_=10000;
  const calls=[], cleanupRequests=[], errors=[];
  Object.assign(browser,{
    state:{currentProjectId:'CLIENT',rows:[{...row,nCalculated:10}],auditLog:[],savedAuditLength:0,isDirty:true},
    CURRENT_USER_NAME:'tester',saveProgressStartedAtV65_:0,saveProgressLastV65_:null,
    updateSaveButtonUI() {},setSaveStatus() {},refreshProjectsList() {},updateProjectBarUI() {},
    startSaveProgressPollingV65_() {},stopSaveProgressPollingV65_() {},
    renderSaveProgressV65_:progress => {browser.saveProgressLastV65_=progress;},
    failSaveProgressV65_:(...args) => errors.push(args),showStatus() {},
    formatNumber:String,normalizeForAppsScript:v=>JSON.parse(JSON.stringify(v)),
    console:{info() {},warn() {},error:(...args)=>errors.push(args)},
    google:{script:{run:{
      withSuccessHandler() {return this;},withFailureHandler() {return this;},
      cleanupProjectLiteSaveV66:(...args)=>cleanupRequests.push(args)
    }}}
  });
  let changeDuringFinish=false;
  browser.callServer=async(name,args)=>{
    calls.push(name);
    const res=context[name](...args);
    if(name==='finishProjectLiteSaveV60'&&changeDuringFinish){
      browser.state.saveRevisionV66=1;
      browser.state.auditLog.push({action:'LATER_EDIT'});
    }
    return res;
  };
  vm.runInContext(['norm60_','metaRows60_','overrideRows60_','stage60_','summary60_','saveProjectLiteV60_'].map(n=>clientDeclarations.get(n)).join('\n'),browser);
  await browser.saveProjectLiteV60_();
  assert.equal(errors.length,0,JSON.stringify(errors));
  assert.equal(browser.state.isDirty,false);
  assert.ok(calls.includes('appendProjectLiteSaveV60'));
  assert.equal(cleanupRequests.length,1);
  calls.length=0;
  browser.state.rows[0].nFinal=17;browser.state.rows[0].status='ADJUSTED';browser.state.isDirty=true;
  changeDuringFinish=true;
  await browser.saveProjectLiteV60_();
  assert.equal(errors.length,0,JSON.stringify(errors));
  assert.equal(calls.includes('appendProjectLiteSaveV60'),false,'Client uploaded unchanged baseline');
  assert.equal(context.readProjectLiteSnapshotV64_('CLIENT').rows[0].nPlusFinal,17);
  assert.equal(browser.state.isDirty,true,'An edit made during Save was marked saved');
  assert.equal(browser.state.savedAuditLength,0,'Unsent audit entries were marked saved');
  assert.equal(browser.state.saveInProgress,false);

  // A late progress response must not overwrite completed/newer Save UI.
  const callbacks=[],renders=[];
  const polling={saveProgressGenerationV66_:0,saveProgressPollingV65_:false,saveProgressPollTimerV65_:null,
    setTimeout:()=>1,clearTimeout() {},renderSaveProgressV65_:p=>renders.push(p),
    google:{script:{run:{withSuccessHandler(fn){callbacks.push(fn);return this;},withFailureHandler(){return this;},getProjectLiteSaveProgressV65(){}}}}
  };
  vm.createContext(polling);
  vm.runInContext(['startSaveProgressPollingV65_','stopSaveProgressPollingV65_'].map(n=>clientDeclarations.get(n)).join('\n'),polling);
  polling.startSaveProgressPollingV65_('CLIENT','one');
  callbacks[0]({progress:{requestId:'stale'}});assert.equal(renders.length,0);
  polling.stopSaveProgressPollingV65_();callbacks[0]({progress:{requestId:'one'}});assert.equal(renders.length,0);
  polling.startSaveProgressPollingV65_('CLIENT','two');
  callbacks[0]({progress:{requestId:'one'}});callbacks[1]({progress:{requestId:'two'}});assert.equal(renders.length,1);
  console.log('Lite Save: full/reused/changed baseline, round-trip values, legacy reads, failed/conflicting commits, cleanup safety, I/O counts and client hashes pass.');
  console.log('Client Save: unchanged baseline skips upload, edits during Save stay dirty, cleanup is deferred, and stale progress responses are ignored.');
})().catch(err=>{console.error(err);process.exitCode=1;});
