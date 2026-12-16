const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const espree = require('espree');

const source = fs.readFileSync('Code.js', 'utf8');
const ast = espree.parse(source, {ecmaVersion:'latest', range:true});
function declaration(name) {
  const node = ast.body.find(item => item.type === 'VariableDeclaration' &&
    item.declarations.some(entry => entry.id.name === name));
  assert.ok(node, `Missing declaration ${name}`);
  return node;
}
const constants = [declaration('PROJECTS_HEADERS'), declaration('PROJECT_FIELD_KEYS'),
  declaration('AUDIT_HEADERS'), declaration('RECORD_HEADERS')];
const functionNames = [
  'validatePromoPeriodV100_', 'createProject', 'findProjectByCreateRequestV79_', 'ensureProjectCreatedAuditV79_',
  'writeAuditRow_', 'auditEntryToRow_', 'headerIndexMap_', 'projectRowToObject_',
  'buildProjectRowForActualHeadersV2_', 'projectFieldKeyByHeaderV2_', 'findProjectRow_'
];
const functions = functionNames.map(name => {
  const node = ast.body.find(item => item.type === 'FunctionDeclaration' && item.id.name === name);
  assert.ok(node, `Missing function ${name}`);
  return node;
});

function makeSheet(name, initialHeaders) {
  const rows = [initialHeaders.slice()];
  function findExact(startRow, startColumn, height, width, value) {
    for (let r = startRow - 1; r < startRow - 1 + height; r++) {
      for (let c = startColumn - 1; c < startColumn - 1 + width; c++) {
        if (String((rows[r] || [])[c] || '') === String(value)) return r + 1;
      }
    }
    return null;
  }
  return {
    name, rows,
    getLastRow() { return rows.length; },
    getLastColumn() { return Math.max(1, ...rows.map(row => row.length)); },
    appendRow(row) { rows.push(row.slice()); },
    getRange(row, column, height = 1, width = 1) {
      return {
        getValues() {
          return Array.from({length:height}, (_, r) =>
            Array.from({length:width}, (_, c) => ((rows[row - 1 + r] || [])[column - 1 + c] ?? '')));
        },
        setValues(values) {
          if (name === 'AUDIT_LOG' && context.failNextAuditWrite) {
            context.failNextAuditWrite = false;
            throw new Error('Injected timeout after project registry append');
          }
          values.forEach((valuesRow, r) => {
            rows[row - 1 + r] ||= [];
            valuesRow.forEach((value, c) => { rows[row - 1 + r][column - 1 + c] = value; });
          });
        },
        createTextFinder(value) {
          let exact = false;
          return {
            matchEntireCell() { exact = true; return this; },
            findNext() {
              const foundRow = findExact(row, column, height, width, value);
              if (!foundRow || !exact) return null;
              return {getRow:() => foundRow};
            }
          };
        }
      };
    }
  };
}

const dbSheets = new Map();
const properties = new Map();
const projects = makeSheet('PROJECTS', ['ProjectID']);
const audit = makeSheet('AUDIT_LOG', ['Timestamp']);
dbSheets.set('PROJECTS', projects);
dbSheets.set('AUDIT_LOG', audit);
let sequence = 0, projectSheetCreateCount = 0;
const db = {
  getSheetByName(name) { return dbSheets.get(name) || null; },
  insertSheet(name) {
    const sheet = makeSheet(name, []);
    dbSheets.set(name, sheet);
    return sheet;
  }
};
const context = {
  SHEET_PROJECTS:'PROJECTS', SHEET_AUDIT:'AUDIT_LOG',
  FORMULA_VERSION:'F', RULE_VERSION:'R',
  PropertiesService:{getScriptProperties:() => ({
    getProperty:key => properties.get(key) || null,
    setProperty:(key, value) => properties.set(key, String(value)),
    deleteProperty:key => properties.delete(key)
  })},
  getDb_:() => db,
  ensureProjectsSchema_(spreadsheet) {
    const sheet = spreadsheet.getSheetByName('PROJECTS');
    const existing = sheet.rows[0];
    for (const header of context.PROJECTS_HEADERS) {
      if (!existing.includes(header)) existing.push(header);
    }
  },
  ensureAuditSchema_(spreadsheet) {
    const sheet = spreadsheet.getSheetByName('AUDIT_LOG');
    for (const header of context.AUDIT_HEADERS) {
      if (!sheet.rows[0].includes(header)) sheet.rows[0].push(header);
    }
    return sheet;
  },
  ensureSheetWithHeaders_(spreadsheet, name, headers) {
    let sheet = spreadsheet.getSheetByName(name);
    if (!sheet) {
      projectSheetCreateCount++;
      sheet = spreadsheet.insertSheet(name);
      sheet.appendRow(headers);
      if (context.failNextProjectSheetCreate) {
        context.failNextProjectSheetCreate = false;
        throw new Error('Injected timeout after project sheet creation');
      }
    }
    return sheet;
  },
  withLock_:fn => fn(),
  generateProjectId_:() => `PRJ_TEST_${++sequence}`,
  getCurrentUser_:() => 'tester',
  nowIso_:() => '2026-10-20T00:00:00.000Z',
  normV2_:value => String(value || '').trim().toUpperCase(),
  parsePromoStartV2_:value => {
    if (!value) return null;
    const date = new Date(String(value) + (String(value).length === 10 ? 'T00:00:00Z' : ''));
    return Number.isNaN(date.getTime()) ? null : date;
  },
  friendlyError_:(name, err) => ({success:false, message:`${name}: ${err.message}`}),
  failNextAuditWrite:false,
  failNextProjectSheetCreate:false
};
vm.createContext(context);
vm.runInContext(constants.concat(functions).map(node => source.slice(...node.range)).join('\n'), context);

assert.equal(context.validatePromoPeriodV100_('TTM','2026-10-20','2026-11-02').valid,true);
assert.equal(context.validatePromoPeriodV100_('TTM','2026-10-20','2026-10-26').valid,false);
assert.equal(context.validatePromoPeriodV100_('RPM','2026-10-20','2026-10-26').valid,true);
assert.equal(context.validatePromoPeriodV100_('HAP','2026-10-20','2026-10-25').valid,false);
assert.equal(context.validatePromoPeriodV100_('PHPIN','2026-10-20','2026-10-26').valid,true);
assert.equal(context.validatePromoPeriodV100_('JSM','2026-10-20','2026-10-22').valid,true);
assert.equal(context.validatePromoPeriodV100_('JSM','2026-10-20','2026-10-26').valid,false);

const requestId = 'request_20261020_abc123456';
context.failNextAuditWrite = true;
const first = context.createProject('Promo A', '2026-10-20', '2026-10-21',
  'tester', 'REGULAR', requestId);
assert.equal(first.success, false, `Injected failure should reach the caller: ${first.message}`);
assert.equal(projects.rows.length, 2, `First attempt persisted its project registry row: ${first.message}`);
assert.equal(projectSheetCreateCount, 1);

const retry = context.createProject('Promo A', '2026-10-20', '2026-10-21',
  'tester', 'REGULAR', requestId);
assert.equal(retry.success, true, retry.message);
assert.equal(retry.project.projectId, projects.rows[1][0],
  'Retry must return the project persisted by the first attempt');
assert.equal(projects.rows.length, 2, 'Retry must not append a second project row');
assert.equal(projectSheetCreateCount, 1, 'Retry must reuse the existing project sheet');
assert.equal(audit.rows.length, 2, 'Creation audit is completed once during retry');

const retryAfterLostResponse = context.createProject('Promo A', '2026-10-20',
  '2026-10-21', 'tester', 'REGULAR', requestId);
assert.equal(retryAfterLostResponse.success, true);
assert.equal(retryAfterLostResponse.project.projectId, retry.project.projectId);
assert.equal(projects.rows.length, 2);
assert.equal(audit.rows.length, 2, 'Repeated response retry must not duplicate audit');

const secondRequestId = 'request_20261020_xyz987654';
const second = context.createProject('Promo B', '2026-10-20', '2026-10-22',
  'tester', 'REGULAR', secondRequestId);
assert.equal(second.success, true, second.message);
assert.notEqual(second.project.projectId, retry.project.projectId,
  'A distinct request must still create a distinct project');
assert.equal(projects.rows.length, 3);
const partialRequestId = 'request_20261020_partial123';
context.failNextProjectSheetCreate = true;
const partial = context.createProject('Promo Partial', '2026-10-20', '2026-10-22',
  'tester', 'REGULAR', partialRequestId);
assert.equal(partial.success,false);
assert.equal(projects.rows.length,3,'Failure before registry append must not create a partial registry row');
const partialProjectId = properties.get('NPLUS_CREATE_PROJECT_V79_'+partialRequestId);
assert.ok(partialProjectId,'Incomplete create keeps its reserved project ID for retry');
const partialRetry = context.createProject('Promo Partial', '2026-10-20', '2026-10-22',
  'tester', 'REGULAR', partialRequestId);
assert.equal(partialRetry.success,true,partialRetry.message);
assert.equal(projects.rows.length,4);
assert.equal(projects.rows[3][0],partialProjectId);
assert.equal(projectSheetCreateCount,3,'Retry reuses the sheet allocated by the timed-out request');
console.log('PASS: retry after partial project creation reuses its ID, repairs missing sheet/registry/audit stages, and avoids duplicate project rows.');

const html = fs.readFileSync('Index.html', 'utf8');
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)]
  .map(match => match[1]);
const uiSource = scripts.find(script => script.includes('function submitNewProject()'));
assert.ok(uiSource, 'Create Project UI script is missing');
const uiAst = espree.parse(uiSource, {ecmaVersion:'latest', range:true});
const uiNodes = [];
(function visit(node) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'VariableDeclaration' &&
      node.declarations.some(item => ['pendingCreateProjectV79_',
        'pendingCreateProjectStorageKeyV79_'].includes(item.id.name))) {
    uiNodes.push(node);
  }
  if (node.type === 'FunctionDeclaration' &&
      ['readPendingCreateProjectV79_', 'persistPendingCreateProjectV79_',
        'createProjectRequestIdV79_', 'showNewProjectValidation',
        'validatePromoPeriodV100_', 'refreshNewProjectPeriodWarningV100_',
        'submitNewProject'].includes(node.id.name)) {
    uiNodes.push(node);
  }
  Object.values(node).forEach(value => Array.isArray(value) ? value.forEach(visit) : visit(value));
})(uiAst);
const elements = {
  npPromoType:{value:'REGULAR'},
  npPromoName:{value:'Promo Retry'},
  npPeriodStart:{value:'2026-10-20'},
  npPeriodEnd:{value:'2026-10-21'},
  newProjectValidation:{textContent:''},
  btnCreateProject:{disabled:false, innerHTML:''}
};
const sessionValues = new Map();
const calls = [];
let attempt = 0;
let requestSequence = 0;
const uiContext = {
  console:{warn() {}},
  window:{
    crypto:{randomUUID:()=>`create-request-ui-uuid-${++requestSequence}`},
    sessionStorage:{
      getItem:key=>sessionValues.get(key)||null,
      setItem:(key,value)=>sessionValues.set(key,value),
      removeItem:key=>sessionValues.delete(key)
    }
  },
  document:{getElementById:id=>elements[id]},
  CURRENT_USER_NAME:'tester',
  google:{script:{run:{
    withSuccessHandler(callback) {this.successHandler=callback;return this;},
    withFailureHandler(callback) {this.failureHandler=callback;return this;},
    createProject(...args) {
      calls.push(args);
      attempt++;
      this.failureHandler({message:'Spreadsheet timeout'});
    }
  }}}
};
vm.createContext(uiContext);
vm.runInContext(uiNodes.map(node => uiSource.slice(...node.range)).join('\n'), uiContext);
assert.equal(uiContext.validatePromoPeriodV100_('TTM','2026-10-20','2026-11-02').valid,true);
assert.equal(uiContext.validatePromoPeriodV100_('TTM','2026-10-20','2026-10-26').valid,false);
assert.equal(uiContext.validatePromoPeriodV100_('RPM','2026-10-20','2026-10-26').valid,true);
assert.equal(uiContext.validatePromoPeriodV100_('JSM','2026-10-20','2026-10-24').valid,true);
uiContext.submitNewProject();
uiContext.submitNewProject();
assert.equal(calls.length,2);
assert.equal(calls[0][5],calls[1][5],
  'Retry with unchanged form fields must reuse the same idempotency key');
assert.ok(calls[0][5]);
assert.match(elements.newProjectValidation.textContent,/Klik ulang dengan data yang sama/);
elements.npPromoName.value='Different promo';
uiContext.submitNewProject();
assert.notEqual(calls[2][5],calls[1][5],
  'A changed form is a distinct create request');
console.log('PASS: Create Project UI preserves the request key for timeout retries and rotates it for changed inputs.');
