const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const espree = require('espree');

const source = fs.readFileSync('Code.js', 'utf8');
const ast = espree.parse(source, {ecmaVersion:'latest', range:true});
const expectedId = '1NUE5I30y2wZO2wQA_9Kc89bAFPsBZl_GvCwc9IEIIj0';
const declaration = ast.body.find(n => n.type === 'VariableDeclaration' &&
  n.declarations.some(d => d.id.name === 'DATABASE_SPREADSHEET_ID'));
const names = ['getDb_', 'getDatabaseInfo', 'validatePromoPeriodV100_', 'createProject'];
const functions = names.map(name => ast.body.find(n =>
  n.type === 'FunctionDeclaration' && n.id.name === name));

for (const activeId of [null, 'WRONG_ACTIVE_CONTAINER', expectedId]) {
  const calls = [], created = [], registry = [];
  let failOpen = false;
  const db = {
    getId:() => expectedId, getName:() => 'N Plus Database',
    getUrl:() => 'https://docs.google.com/spreadsheets/d/' + expectedId + '/edit',
    getSheetByName:() => ({appendRow:row => registry.push(row)})
  };
  const context = {
    SpreadsheetApp:{
      getActiveSpreadsheet:() => activeId ? {getId:() => activeId} : null,
      openById(id) {
        calls.push(id);
        assert.equal(id, expectedId);
        if (failOpen) throw new Error('Access denied to configured database');
        return db;
      },
      create() {throw new Error('Unexpected fallback database');}
    },
    PropertiesService:{getScriptProperties:() => ({
      getProperty:() => 'WRONG_CACHED_CONTAINER',
      setProperty() {throw new Error('Must not rewrite binding from active context');}
    })},
    ensureCoreSheets_:ss => assert.equal(ss, db),
    friendlyError_:(name, err) => ({success:false, message:err.message}),
    withLock_:fn => fn(), SHEET_PROJECTS:'PROJECTS', RECORD_HEADERS:['RecordID'],
    FORMULA_VERSION:'F', RULE_VERSION:'R', generateProjectId_:() => 'PROJECT_123',
    getCurrentUser_:() => 'tester', nowIso_:() => '2026-10-19', normV2_:String,
    parsePromoStartV2_:value => {
      if (!value) return null;
      const date = new Date(String(value) + 'T00:00:00Z');
      return Number.isNaN(date.getTime()) ? null : date;
    },
    ensureProjectsSchema_:ss => assert.equal(ss, db),
    buildProjectRowForActualHeadersV2_:(sh, row) => row,
    ensureSheetWithHeaders_:(ss, name) => {assert.equal(ss, db); created.push(name);},
    writeAuditRow_:ss => assert.equal(ss, db)
  };
  vm.createContext(context);
  vm.runInContext([declaration, ...functions].map(n => source.slice(...n.range)).join('\n'), context);
  assert.equal(context.getDb_(true), db);
  assert.equal(context.getDb_(), db);
  assert.equal(context.getDatabaseInfo().id, expectedId);
  const result = context.createProject('Promo', '2026-10-19', '2026-10-20', 'tester', 'REGULAR');
  assert.equal(result.success, true);
  assert.deepEqual(created, ['PROJECT_123']);
  assert.equal(registry[0].projectId, 'PROJECT_123');
  assert.ok(calls.every(id => id === expectedId));
  failOpen = true;
  assert.throws(() => context.getDb_(true), /Access denied/);
  assert.equal(context.getDatabaseInfo().success, false);
}
console.log('PASS: configured container used for database and project creation with no active context, wrong active context or stale binding; access failure does not redirect.');
