const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {loadFrontend}=require('./lib/load-frontend.cjs');

(async()=>{
  const html=fs.readFileSync('Index.html','utf8');
  const app=loadFrontend(html),state=vm.runInContext('state',app);
  const books=[],messages=[];
  const errors=[];
  app.console={log(){},info(){},warn(){},error(...args){errors.push(args);}};
  app.showStatus=(message,level)=>messages.push({message,level});
  app.markProjectDirty=()=>{state.isDirty=true;};
  app.yieldDashboardV76_=async()=>{};
  app.callServer=async()=>{throw new Error('Active Resume must not request saved server data');};
  app.XLSX={utils:{book_new:()=>({sheets:[]}),aoa_to_sheet:rows=>({rows}),
    book_append_sheet:(book,sheet,name)=>book.sheets.push({name,...sheet})},
    writeFile:(book,name)=>books.push({book,name})};
  state.currentProjectId='SND_EXPORT';state.currentProjectMeta={promoName:'Promo'};
  state.rows=[
    {id:'N',branchCode:'B',base:{kdStore:'N_STORE',namaStore:'National Store',rangeSales:'HIGH'},
      plu:'P',desc:'Product',distributionType:'NASIONAL',nCalculated:7,nAdjusted:9,nAfterReview:9,nFinal:9,
      targetOgm:20,c2:1,status:'ADJUSTED',reviewStatus:'RESOLVED'},
    {id:'T',branchCode:'T',base:{kdStore:'WH_STORE',namaStore:'Warehouse Store',rangeSales:'HIGH'},
      plu:'P',desc:'Product',distributionType:'TITIP',nCalculated:12,nAdjusted:12,nAfterReview:12,nFinal:12,
      targetOgm:20,c2:1,status:'NORMAL',reviewStatus:''}
  ];
  app.sessionWorkflowV55_.start();
  state.sessionWorkflow.consolidation={status:'COMPLETED'};
  state.currentProjectMeta.consolidationStatus='COMPLETED';
  state.sessionWorkflow.snd.byArea={
    NASIONAL:[{feedbackArea:'NASIONAL',branch:'B',plu:'P',sndAction:'Setting N+',matchStatus:'PENDING'}],
    TITIP:[{feedbackArea:'TITIP',branch:'T',plu:'P',sndAction:'Alokasi WH',matchStatus:'PENDING'}]
  };
  for(const area of ['NASIONAL','TITIP']){
    app.sessionWorkflowV55_.matchSnd(area);app.sessionWorkflowV55_.processSnd(area);
  }
  assert.equal(state.rows[1].nFinal,0);
  assert.equal(state.rows[1].nAfterSND,0);
  assert.equal(state.rows[1].nCalculated,12,'SND never overwrites the Before baseline');
  assert.equal(app.finalCellValueV79_(state.rows[1]),'');
  assert.equal(app.activeFinalValueV79_(state.rows[1]),0);
  assert.ok(state.isDirty,'No save required before export');
  const preview=app.sessionWorkflowV56_.buildResume();
  await app.downloadStageExcelV13_('RESUME');
  assert.equal(books.length,1);
  const resume=books[0].book.sheets[0].rows;
  assert.equal(resume.find(row=>row[0]==='GRAND TOTAL')[1],preview.grandTotal.P);
  assert.equal(preview.grandTotal.P,9);
  state.rows[0].reviewStatus='PENDING';state.rows[0].status='NEED REVIEW';
  await app.downloadStageExcelV13_('RESUME');
  assert.equal(books.length,1,'Real pending reviews still prevent Resume download');
  assert.equal(errors.length,1);
  state.rows[0].reviewStatus='RESOLVED';state.rows[0].status='ADJUSTED';
  messages.length=0;
  await app.runDashboardActionV76_('ALL');
  await app.runDashboardActionV76_('NAS_TITIP');
  assert.equal(books.length,4);
  const all=books[1].book.sheets[0].rows;
  assert.equal(all.find(row=>row.includes('WH_STORE')).at(-1),'','ALL exports blank WH final');
  assert.equal(all.find(row=>row.includes('N_STORE')).at(-1),9,'ALL exports adjusted final, not calculation baseline');
  const titip=books.find(entry=>/_TITIP_/.test(entry.name)).book.sheets[0].rows;
  assert.equal(titip.find(row=>row.includes('WH_STORE')).at(-1),'');
  assert.match(html,/id="btnDownloadFromReview"[^>]+toggleReviewExportV79_/);
  assert.match(html,/runDashboardActionV76_\('ALL',this\)/);
  assert.match(html,/runDashboardActionV76_\('NAS_TITIP',this\)/);
  assert.ok(!messages.some(item=>item.level==='danger'));
  const nodes={allSummaryPanel:{innerHTML:'',dataset:{},addEventListener(){}},
    calculationBranchDetail:{innerHTML:'',dataset:{},addEventListener(){}}};
  app.document.getElementById=id=>nodes[id]||null;
  state.branchRows={T:[state.rows[1]]};state.consolidationAllBranchV27='T';
  app.renderAllSummaryPanel();app.renderCalculationBranchDetailV4_('T');
  for(const id of Object.keys(nodes)){
    const body=nodes[id].innerHTML.split('<tbody>')[1].split('</tbody>')[0];
    const row=body.split('</tr>')[0];
    const finalCell=row.slice(row.lastIndexOf('<td')).replace(/<[^>]*>/g,'').trim();
    assert.equal(finalCell,'',id+' must render a blank WH Final cell');
  }
  console.log('PASS: unsaved active Resume download matches preview, readiness gates remain, Review exports share Consolidation handlers, SND final/blank WH exports preserve Before.');
})().catch(error=>{console.error(error);process.exitCode=1;});
