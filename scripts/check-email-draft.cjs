const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {loadFrontend} = require('./lib/load-frontend.cjs');

const html = fs.readFileSync('Index.html', 'utf8');
const manifest = JSON.parse(fs.readFileSync('appsscript.json', 'utf8'));
const app = loadFrontend(html);
const state = vm.runInContext('state', app);
app.XLSX = {
  utils:{
    book_new:()=>({sheets:[]}),
    aoa_to_sheet:rows=>({rows}),
    book_append_sheet:(book,sheet,name)=>book.sheets.push({name,rows:sheet.rows})
  },
  write:workbook=>{
    app.__lastWorkbook = workbook;
    return 'dGVzdA==';
  }
};

const project = {projectId:'P-EMAIL',promoName:'Promo Test',periodStart:'2026-11-01',periodEnd:'2026-11-30'};
const rows = [
  {branchCode:'B1',base:{kdStore:'S-H',namaStore:'High Store',rangeSales:'HIGH'},plu:'P1',desc:'High Item',
    distributionType:'NASIONAL',calculationWindowStart:'2026-10-01',calculationWindowEnd:'2026-10-10',nFinal:11},
  {branchCode:'B1',base:{kdStore:'S-M',namaStore:'Middle Store',rangeSales:'MIDDLE'},plu:'P2',desc:'Middle Item',
    distributionType:'NASIONAL',calculationWindowStart:'2026-10-11',calculationWindowEnd:'2026-10-20',nFinal:12},
  {branchCode:'B1',base:{kdStore:'S-L',namaStore:'Low Store',rangeSales:'LOW'},plu:'P3',desc:'Low Item',
    distributionType:'NASIONAL',calculationWindowStart:'2026-10-21',calculationWindowEnd:'2026-10-30',nFinal:13},
  {branchCode:'B2',base:{kdStore:'S-T',namaStore:'Titip Store',rangeSales:'HIGH'},plu:'P4',desc:'Titip Item',
    distributionType:'TITIP',calculationWindowStart:'2026-10-01',calculationWindowEnd:'2026-10-15',nFinal:14}
];
state.currentProjectId = project.projectId;
state.currentProjectMeta = project;

const plan = app.emailAttachmentPlanV17_(rows, project);
assert.equal(plan.length, 4);
assert.equal(JSON.stringify(plan.map(item=>item.label)),JSON.stringify([
  'NASIONAL HIGH','NASIONAL MIDDLE','NASIONAL LOW','TITIP ALL'
]));
const files = plan.map(item=>app.buildEmailAttachmentV17_(item,project));
assert.equal(files.length,4);
assert.match(files[0].name,/NASIONAL_HIGH/);
assert.match(files[1].name,/NASIONAL_MIDDLE/);
assert.match(files[2].name,/NASIONAL_LOW/);
assert.match(files[3].name,/TITIP_ALL/);
assert.equal(app.__lastWorkbook.sheets[0].rows[1].at(-1),14,'export workbook uses the final N+ value');
const emptyPlan = app.emailAttachmentPlanV17_([],project);
assert.equal(emptyPlan.length,4,'all four category files are included');
assert.ok(emptyPlan.every(item=>item.rowCount===0),'categories without rows remain empty');
assert.equal(app.buildEmailAttachmentV17_(emptyPlan[0],project).workbook.sheets[0].rows.length,1,'empty category workbook is blank');

assert.equal(manifest.webapp.executeAs,'USER_ACCESSING');
assert.equal(manifest.webapp.access,'ANYONE');
assert.ok(manifest.oauthScopes.includes('https://www.googleapis.com/auth/gmail.compose'));
assert.match(html,/callServer\('createFinalEmailDraft'/);
assert.match(html,/Penerima masih kosong dan email belum dikirim/);
assert.doesNotMatch(html,/accounts\.google\.com\/gsi\/client|gmail\.googleapis\.com|EMAIL_DRAFT_OAUTH_CLIENT_ID/);
assert.doesNotMatch(html,/\bMailApp\.sendEmail\b|\bGmailApp\.sendEmail\b/);

const backend = {console,Logger:{log(){}}};
vm.createContext(backend);
const code = fs.readFileSync('Code.js','utf8');
vm.runInContext(code,backend);
let capturedDraft;
backend.getDb_ = ()=>({});
backend.findProjectRow_ = ()=>({data:{projectStage:'IN_PROGRESS',status:'IN_PROGRESS'}});
backend.Utilities = {
  base64Decode:value=>Array.from(Buffer.from(value,'base64')),
  newBlob:(bytes,mime,name)=>({bytes,mime,name})
};
backend.GmailApp = {
  createDraft:(recipient,subject,body,options)=>{
    capturedDraft={recipient,subject,body,options};
    return{getMessageId:()=>'<draft-message-id>'};
  }
};
backend.Session = {getActiveUser:()=>({getEmail:()=> 'user@example.com'})};
backend.friendlyError_ = (where,error)=>({success:false,message:error.message});
const draftResult = backend.createFinalEmailDraft('P-EMAIL','Subject','Body',
  files.map(file=>({name:file.name,base64:file.base64})));
assert.equal(draftResult.success,true);
assert.equal(draftResult.attachmentCount,4);
assert.equal(draftResult.mailbox,'user@example.com');
assert.equal(capturedDraft.recipient,'','draft recipient remains empty');
assert.equal(capturedDraft.options.attachments.length,4);
assert.match(draftResult.draftUrl,/authuser=user%40example\.com#drafts\?compose=/);
backend.findProjectRow_ = ()=>({data:{projectStage:'IN_PROGRESS'}});
const inProgressResult = backend.createFinalEmailDraft('P-EMAIL','Subject','Body',
  files.map(file=>({name:file.name,base64:file.base64})));
assert.equal(inProgressResult.success,true,'draft creation is allowed for non-final projects');
backend.findProjectRow_ = ()=>null;
assert.match(backend.createFinalEmailDraft('P-EMAIL','Subject','Body',
  files.map(file=>({name:file.name,base64:file.base64}))).message,/tidak ditemukan/);
assert.match(code,/GmailApp\.createDraft\('', subject\.trim\(\), body\.trim\(\)/);

console.log('PASS: four N+ Final attachments, empty-category workbooks, Apps Script user execution, non-final project drafts, and native Gmail draft creation.');
