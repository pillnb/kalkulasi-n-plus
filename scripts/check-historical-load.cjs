const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const espree = require('espree');

const source = fs.readFileSync('Code.js', 'utf8');
const ast = espree.parse(source, {ecmaVersion:'latest', range:true});
const functionNames = new Set([
  'loadProjectData',
  'readAuditLogForProject_',
  'recoverSimpleSnapshotClassificationV70_'
]);
const functions = ast.body.filter(node => node.type === 'FunctionDeclaration' &&
  functionNames.has(node.id.name));
assert.equal(functions.length, functionNames.size, 'Historical load functions are present');

const auditRows = [
  ['Timestamp','ProjectID','RecordID','User','Field','OldValue','NewValue','Delta','Action','Reason','FormulaVersion','RuleVersion','PreviousStatus','NewStatus'],
  ['t1','P1','r1','u','f','','1',1,'a','','F','R','',''],
  ['t2','P2','r2','u','f','','2',2,'a','','F','R','',''],
  ['t3','P1','r3','u','f','','3',3,'a','','F','R','',''],
  ['t4','P2','r4','u','f','','4',4,'a','','F','R','',''],
  ['t5','P1','r5','u','f','','5',5,'a','','F','R','','']
];
const auditRangeReads = [];
let promoMasterReads = 0;
const auditSheet = {
  getLastRow:()=>auditRows.length,
  getLastColumn:()=>auditRows[0].length,
  getRange(row, column, height, width) {
    if (row === 1 && height === 1) {
      return {getValues:()=>[auditRows[0].slice(column - 1, column - 1 + width)]};
    }
    auditRangeReads.push({row,height,width});
    return {
      createTextFinder(value) {
        return {
          matchEntireCell() {return this;},
          findAll() {
            return auditRows.flatMap((cells, index) =>
              index > 0 && cells[column - 1] === value
                ? [{getRow:()=>index + 1}]
                : []);
          }
        };
      },
      getValues() {
        return auditRows.slice(row - 1, row - 1 + height)
          .map(cells=>cells.slice(column - 1, column - 1 + width));
      }
    };
  }
};
const context = {
  SHEET_AUDIT:'AUDIT_LOG',
  DISTRIBUTION_NASIONAL:'NASIONAL',
  DISTRIBUTION_TITIP:'TITIP',
  DISTRIBUTION_UNCLASSIFIED:'UNCLASSIFIED',
  Logger:{log(){}},
  normV2_:value=>String(value ?? '').trim().toUpperCase(),
  headerIndexMap_(sheet) {
    const headers = sheet.getRange(1,1,1,sheet.getLastColumn()).getValues()[0];
    return Object.fromEntries(headers.map((header,index)=>[header,index]));
  },
  readProjectLiteAuditV64_:()=>[],
  getDb_:()=>({
    getSheetByName:name=>name === 'AUDIT_LOG' ? auditSheet : null
  }),
  findProjectRow_:()=>({data:{projectId:'P1',promoType:'REGULAR'}}),
  simpleV70ProjectSheet_:()=>({}),
  isProjectSimpleV70_:()=>true,
  readProjectSimpleV70_:()=>({
    rows:[{plu:'P1',targetOgm:321}],
    meta:{byPlu:{P1:{plu:'P1',targetOgm:321,targetOgmByBranch:{B1:321}}}},
    snapshotVersion:'NPLUS_SIMPLE_V74',
    reviewContextAvailable:false
  }),
  getPromoTypeOptionsInternalV2_:()=>{
    promoMasterReads++;
    throw new Error('Valid saved promo should not read the promo master');
  },
  isWorkflowStageValueV2_:()=>false,
  jsonSafeForClient_:value=>value,
  friendlyError_:(name,error)=>({success:false,message:error.message}),
  updateProjectRow_:()=>null,
  getCurrentUser_:()=> 'tester',
  readMasterSourceRowsV2_:(_ss,key)=>key === 'REKAP_TOKO' ? ['stores'] : [],
  parseRekapTokoV2_:()=>({
    'BR1||S1':{statusAreaToko:'AREA NASIONAL'},
    'BR1||S2':{statusAreaToko:'AREA TITIP'}
  }),
  getActiveBranchMapV2_:()=>({BRX:'BR1'})
};
vm.createContext(context);
vm.runInContext(functions.map(node=>source.slice(...node.range)).join('\n'),context);

const audit = context.readAuditLogForProject_(
  {getSheetByName:name=>name === 'AUDIT_LOG' ? auditSheet : null},
  'P1'
);
assert.equal(Array.from(audit,row=>row.recordId).join(','),'r1,r3,r5');
assert.deepEqual(auditRangeReads.filter(range=>range.width > 1)
  .map(({row,height,width})=>({row,height,width})),[
  {row:2,height:1,width:14},
  {row:4,height:1,width:14},
  {row:6,height:1,width:14}
]);
assert.ok(auditRangeReads.filter(range=>range.width > 1)
  .every(range=>range.height < auditRows.length - 1),
  'Only matched audit rows are read, not the full audit sheet');

const complete = [{distributionType:'NASIONAL'},{distributionType:'TITIP'}];
const untouched = context.recoverSimpleSnapshotClassificationV70_({},complete);
assert.equal(untouched.missing,0);
assert.equal(complete[0].distributionType,'NASIONAL');
assert.equal(complete[1].distributionType,'TITIP');

const legacy = [
  {branch:'BRX',kdStore:'S1',distributionType:''},
  {branch:'BR1',kdStore:'S2',distributionType:''},
  {branch:'BR1',kdStore:'NO_MATCH',distributionType:''}
];
const recovered = context.recoverSimpleSnapshotClassificationV70_({},legacy);
assert.equal(recovered.missing,1);
assert.equal(Array.from(legacy,row=>row.distributionType).join(','),
  'NASIONAL,TITIP,UNCLASSIFIED');
assert.equal(legacy[2].classificationSource,'REKAP TOKO: STORE_NOT_FOUND');

const loadedProject = context.loadProjectData('P1');
assert.equal(loadedProject.success,true,loadedProject.message);
assert.equal(loadedProject.projectTargetSummary.byPlu.P1.targetOgm,321);
assert.equal(promoMasterReads,0,
  'loading a valid historical promo does not read the unrelated promo master');

console.log('PASS: historical loads recover only missing classification and read only matching audit rows.');
