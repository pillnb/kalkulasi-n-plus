const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {performance} = require('node:perf_hooks');

const dependency = process.env.NPLUS_SHEETJS_PATH;
assert.ok(dependency, 'Set NPLUS_SHEETJS_PATH to the dashboard’s SheetJS 0.18.5 build.');
const XLSX = require(path.resolve(dependency));
const source = fs.readFileSync('Index.html','utf8');
assert.ok(!source.includes('<'+'?'),'Raw scriptlet opening sequence must never appear in Index.html');
const scripts = [...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(match=>match[1]);
const zipCode = source.match(/<textarea id="excelReviewZipSource" hidden>([\s\S]*?)<\/textarea>/i)[1]
  .replace(/&lt;/g,'<').replace(/&amp;/g,'&');
const templateCode = scripts.find(script=>script.includes('function excelReviewTemplateEngine_'));
const workbookCode = source.slice(source.indexOf('  function excelReviewWorkbookEngine_'),source.indexOf('  function excelReviewWorkerMain_'));
const sandbox={XLSX, Uint8Array, ArrayBuffer, setImmediate, clearImmediate, setTimeout, clearTimeout, performance};
sandbox.self=sandbox;
vm.createContext(sandbox);
for(const code of [zipCode,templateCode,workbookCode]) vm.runInContext(code,sandbox);

function fixture(products,stores){
  return {
    currentProjectId:'FIXTURE', currentProjectMeta:{promoType:'TTM'},
    rows:Array.from({length:products*stores},(_,index)=>{
      const store=Math.floor(index/products), p=index%products;
      return {id:'record-'+index,plu:String(p+100),branchCode:'BR'+(store%10),
        base:{kdStore:'S'+store,namaStore:'Store '+store,rangeSales:'HIGH',jenis:'REGULAR',spd:12,hk:7},
        desc:'Product '+p+' & test',distributionType:store%4?'NASIONAL':'TITIP',
        nFinal:index===0||index===2?0:5,nCalculated:5,isWhAllocation:index===0,c2:12,
        asq:index%7?2:0,contAsqPct:.05,targetQtyToko:120,targetQtyCabang:10000,targetOgm:3000,nPlusContrib:6,matrixNPlus:6};
    })
  };
}
const sizes={small:[3,100],medium:[15,1000],operational:[36,2724],stress:[50,3000]};
const size=process.argv[2]||'small';
assert.ok(sizes[size],'Use small, medium, operational, or stress.');
const sourceRows=fixture(...sizes[size]);
const report=()=>{};
const metrics={};
const engine=sandbox.excelReviewWorkbookEngine_(sourceRows,XLSX,report,metrics);

const roundTripOpts={type:'array',sheets:['ALL','_SYSTEM_META'],cellFormula:true,cellText:false,cellHTML:false};
const address=(row,column)=>XLSX.utils.encode_cell({r:row,c:column});

(async()=>{
  const start=performance.now();
  let stamp=start;
  const data=engine.dataset();
  metrics.indexMs=performance.now()-stamp;
  stamp=performance.now();
  const wb=engine.build(data);
  metrics.buildMs=performance.now()-stamp;
  const bytes=await sandbox.excelReviewTemplateEngine_(XLSX,sandbox.JSZip)(wb,data,report,metrics,
    emit=>engine.branchFormulas(wb,data,emit));
  metrics.bytes=bytes.byteLength;
  if(process.env.NPLUS_EXCEL_OUTPUT)fs.writeFileSync(process.env.NPLUS_EXCEL_OUTPUT,Buffer.from(bytes));
  metrics.exportMs=performance.now()-start;
  metrics.heapAfterExportMiB=Math.round(process.memoryUsage().heapUsed/2**20);
  stamp=performance.now();
  const uploaded=await sandbox.readExcelReviewSheets_(bytes,XLSX,sandbox.JSZip,metrics);
  metrics.importReadMs=performance.now()-stamp;
  stamp=performance.now();
  const importData=engine.dataset(true);
  assert.equal(importData.groups.size,0);
  const unchanged=engine.read(uploaded,importData);
  assert.equal(unchanged.changes.length,0);
  assert.equal(unchanged.conflicts.length,0);
  metrics.importValidateMs=performance.now()-stamp;
  console.log(JSON.stringify({size,products:sizes[size][0],stores:sizes[size][1],...metrics}));

  if(size!=='small'){
    const sheet=uploaded.Sheets.ALL, range=XLSX.utils.decode_range(sheet['!ref']);
    let edited=0;
    for(let row=11;row<=range.e.r&&edited<2500;row++){
      for(let column=9;column<9+sizes[size][0]&&edited<2500;column++){
        const cell=sheet[address(row,column)];
        if(typeof cell?.v!=='number')continue;
        cell.v+=3;edited++;
      }
    }
    assert.equal(engine.read(uploaded,data).changes.length,2500);
    console.log('PASS: 2,500 heterogeneous cells mapped and validated.');
    return;
  }
  if(process.env.NPLUS_EXCEL_UPLOAD){
    const native=await sandbox.readExcelReviewSheets_(fs.readFileSync(process.env.NPLUS_EXCEL_UPLOAD),XLSX,sandbox.JSZip,{});
    const imported=engine.read(native,importData);
    assert.equal(imported.changes.length,1);
    assert.equal(imported.changes[0].next,20);
    console.log('PASS: Excel desktop saved formula cache accepted.');
  }
  const full=XLSX.read(bytes,{type:'array',cellFormula:true});
  assert.deepEqual(full.SheetNames.slice(0,5),['Target','ALL','NAS','TITIP','RESUME BRANCH']);
  assert.deepEqual(full.Workbook.Sheets.map(item=>item.Hidden),[0,0,0,0,0,1,1]);
  assert.match(full.Sheets.NAS.Q12.f,/^MATCH\(/);
  assert.match(full.Sheets.NAS.N12.f,/^INDEX\(ALL!.*_SYSTEM_META!/);
  assert.match(full.Sheets.TITIP.O12.f,/^INDEX\(ALL!.*_SYSTEM_META!/);
  assert.match(full.Sheets._SYSTEM_META.I2.f,/^MATCH\(/);
  assert.ok(Object.values(full.Sheets['RESUME BRANCH']).some(cell=>cell.f?.startsWith('SUMIF(')));
  assert.ok(Object.values(full.Sheets._BRANCH_CALC).some(cell=>cell.f?.includes('MEDIAN(')));
  const zip=await sandbox.JSZip.loadAsync(bytes);
  const allXml=await zip.file('xl/worksheets/sheet2.xml').async('string');
  for(const markup of ['<sheetViews>','<autoFilter','<dataValidations','<mergeCells'])assert.ok(allXml.includes(markup),markup);
  assert.ok(zip.file('xl/styles.xml'));
  for(const item of Object.keys(zip.files))assert.ok(!item.includes('externalLink'));

  const row=data.stores.findIndex(store=>store.s==='S1')+11;
  const key=address(row,9);
  assert.equal(full.Sheets.ALL.L12.v,0);
  function upload(){return XLSX.read(bytes,roundTripOpts);}
  let changed=upload();
  changed.Sheets.ALL[key]={t:'n',v:40};
  assert.equal(engine.read(changed,data).changes[0].next,40);
  changed.Sheets.ALL[key]={t:'n',v:40,f:'20+20'};
  assert.equal(engine.read(changed,data).changes.length,1);
  changed.Sheets.ALL[key]={t:'n',f:'20+20'};
  assert.throws(()=>engine.read(changed,data),/formula belum dihitung/);
  changed.Sheets.ALL[key]={t:'n',v:-1};
  assert.throws(()=>engine.read(changed,data),/tidak valid/);
  delete changed.Sheets.ALL[key];
  assert.throws(()=>engine.read(changed,data),/tidak valid/);
  changed=upload();
  changed.Sheets.ALL.J12={t:'n',v:10};
  assert.throws(()=>engine.read(changed,data),/WH/);
  const withoutCache=allXml.replace(new RegExp('<c r="'+key+'"[^>]*>[\\s\\S]*?<\\/c>'),
    '<c r="'+key+'"><f>20+20</f></c>');
  zip.file('xl/worksheets/sheet2.xml',withoutCache);
  const invalidFile=await zip.generateAsync({type:'arraybuffer',compression:'DEFLATE'});
  const invalidUpload=await sandbox.readExcelReviewSheets_(invalidFile,XLSX,sandbox.JSZip,{});
  assert.throws(()=>engine.read(invalidUpload,data),/formula belum dihitung/);
  changed=upload();
  for(let col=0;col<=13;col++)changed.Sheets.ALL[address(12,col)]=changed.Sheets.ALL[address(11,col)];
  assert.throws(()=>engine.read(changed,data),/duplikat/);
  changed=upload();
  changed.Sheets._SYSTEM_META.B1.v='another project';
  assert.throws(()=>engine.read(changed,data),/bukan hasil export/);
  changed=upload();
  for(let c=0;c<=13;c++){
    const a=address(11,c), b=address(12,c), ws=changed.Sheets.ALL;
    [ws[a],ws[b]]=[ws[b],ws[a]];
  }
  assert.equal(engine.read(changed,data).changes.length,0);
  for(let r=10;r<111;r++){
    const a=address(r,9), b=address(r,10), ws=changed.Sheets.ALL;
    [ws[a],ws[b]]=[ws[b],ws[a]];
  }
  assert.equal(engine.read(changed,data).changes.length,0);
  changed=upload();changed.Sheets.ALL[key]={t:'n',v:40};
  const updatedRows={...sourceRows,rows:sourceRows.rows.map(record=>record.id==='record-3'?{...record,nFinal:33}:record)};
  const updatedEngine=sandbox.excelReviewWorkbookEngine_(updatedRows,XLSX,report,{});
  const updatedData=updatedEngine.dataset();
  assert.equal(updatedEngine.read(changed,updatedData).conflicts.length,1);
  assert.equal(updatedEngine.read(upload(),updatedData).kept,1);
  const sparseRows={...sourceRows,rows:sourceRows.rows.slice(1)};
  const sparseEngine=sandbox.excelReviewWorkbookEngine_(sparseRows,XLSX,report,{});
  const sparse=sparseEngine.dataset();
  const sparseBook=sparseEngine.build(sparse);
  assert.equal(sparseEngine.read(sparseBook,sparse).changes.length,0);
  sparseBook.Sheets.ALL[address(11,9+sparse.products.findIndex(product=>product.p==='100'))]={t:'n',v:10};
  assert.throws(()=>sparseEngine.read(sparseBook,sparse),/tidak tersedia/);
  console.log('PASS: Visible and hidden sheets, linked formulas, styling, zero/WH, sorted rows and columns, validation and three-way conflict.');
})().catch(error=>{console.error(error);process.exitCode=1;});
