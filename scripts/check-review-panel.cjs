const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {loadFrontend}=require('./lib/load-frontend.cjs');
const source=fs.readFileSync('Index.html','utf8');
const app=loadFrontend(source);
const state=vm.runInContext('state',app);
const row={id:'R1',branchCode:'BKS',base:{kdStore:'S1',namaStore:'Store 1'},plu:'100',
  desc:'Product',distributionType:'NASIONAL',targetOgm:10,targetQtyCabang:10,c2:1,
  nCalculated:12,nFinal:12,status:'NEED REVIEW',reviewStatus:'PENDING',staticFlags:[]};
state.rows=[row];state.auditLog=[];state.currentProjectId='P';state.reviewAreaMode='NASIONAL';
state.reviewTargetMasterV36={projectId:'P',loaded:true,byPlu:{100:{targetOgm:10,targetOgmByBranch:{BKS:10}}}};
app.productReviewWorkbenchV58_.summary();
state.reviewBoardV58.displayProjectV85='P';
state.reviewBoardV58.displayRowsV85=state.rows;
state.reviewBoardV58.visibleProductsV85={'100':true};
state.reviewBoardV58.selectedPlu='100';
const summary=app.productReviewWorkbenchV58_.summary();
let html=app.productReviewWorkbenchV58_.renderHtml(summary);
assert.match(html,/--rw58-side-width:42%/);
assert.match(html,/role="separator"[^>]*aria-orientation="vertical"/);
assert.match(html,/aria-valuemin="30" aria-valuemax="65"/);
assert.match(html,/onkeydown="keyReviewPanelResizeV77_\(event\)"/);

// Inspect the actual nesting: all detail content scrolls; actions stay outside it.
const stack=[];let footerSeen=false,headSeen=false,bodySeen=false;
for(const match of html.matchAll(/<(\/)?([a-z][a-z0-9]*)\b([^>]*)>/gi)){
  const [,closing,tag,attrs]=match;
  if(closing){assert.equal(stack.pop()?.tag,tag,`Unbalanced ${tag}`);continue;}
  const cls=(attrs.match(/\bclass="([^"]*)"/)||[])[1]||'';
  if(['input','br','hr','img'].includes(tag))continue;
  const inside=stack.some(el=>el.cls.split(' ').includes('rw58-detail-scroll'));
  if(cls==='rw58-detail-head'){assert.ok(inside);headSeen=true;}
  if(cls==='rw58-body'){assert.ok(inside);bodySeen=true;}
  if(cls==='rw58-sticky'){
    assert.equal(inside,false,'Footer must not overlay the scrollable records');
    assert.equal(stack.at(-1).cls,'rw58-detail');footerSeen=true;
  }
  stack.push({tag,cls});
}
assert.equal(stack.length,0);assert.ok(headSeen&&bodySeen&&footerSeen);

const properties={},attributes={},classes=new Set();
const layout={style:{setProperty:(key,value)=>properties[key]=value},
  classList:{add:key=>classes.add(key),remove:key=>classes.delete(key)},
  getBoundingClientRect:()=>({right:1000,width:1000})};
let captured=null;
const handle={closest:()=>layout,focus(){},setAttribute:(key,value)=>attributes[key]=value,
  setPointerCapture:id=>{captured=id;},hasPointerCapture:id=>captured===id,
  releasePointerCapture:()=>{captured=null;}};
const input={value:42},output={textContent:''};
const scroll={scrollTop:250},draft={value:'17'},selection={R1:true};
state.reviewBoardV58.allSelected={'100':selection};
let redraws=0;
const container={querySelector:selector=>({'.rw58-layout':layout,'.rw58-width-control input':input,
  '.rw58-width-control output':output,'.rw58-resizer':handle,'.rw58-detail-scroll':scroll}[selector]||null),
  set innerHTML(value){redraws++;}};
app.document.getElementById=id=>id==='productReviewContainerV16'?container:null;
app.setReviewPanelWidthV77_(55);
assert.equal(properties['--rw58-side-width'],'55%');assert.equal(input.value,55);
assert.equal(output.textContent,'Side 55% / Main 45%');assert.equal(attributes['aria-valuenow'],'55');
app.setReviewPanelWidthV77_(100);assert.equal(state.reviewBoardV58.panelWidth,65);
app.setReviewPanelWidthV77_(-1);assert.equal(state.reviewBoardV58.panelWidth,30);
app.setReviewPanelWidthV77_('invalid');assert.equal(state.reviewBoardV58.panelWidth,42);
function event(extra={}){return{currentTarget:handle,pointerId:7,button:0,preventDefault(){},...extra};}
app.startReviewPanelResizeV77_(event());assert.equal(captured,7);assert.ok(classes.has('resizing'));
app.moveReviewPanelResizeV77_(event({clientX:395}));assert.equal(state.reviewBoardV58.panelWidth,60);
app.moveReviewPanelResizeV77_(event({pointerId:8,clientX:100}));assert.equal(state.reviewBoardV58.panelWidth,60);
app.endReviewPanelResizeV77_(event());assert.equal(captured,null);assert.equal(classes.has('resizing'),false);
app.moveReviewPanelResizeV77_(event({clientX:100}));assert.equal(state.reviewBoardV58.panelWidth,60);
app.keyReviewPanelResizeV77_(event({key:'ArrowRight'}));assert.equal(state.reviewBoardV58.panelWidth,58);
app.keyReviewPanelResizeV77_(event({key:'ArrowLeft'}));assert.equal(state.reviewBoardV58.panelWidth,60);
app.keyReviewPanelResizeV77_(event({key:'Home'}));assert.equal(state.reviewBoardV58.panelWidth,30);
app.keyReviewPanelResizeV77_(event({key:'End'}));assert.equal(state.reviewBoardV58.panelWidth,65);
assert.equal(redraws,0,'Resizing must not redraw controls or rows');
assert.equal(scroll.scrollTop,250);assert.equal(draft.value,'17');
assert.equal(state.reviewBoardV58.allSelected['100'],selection);
state.reviewBoardV58.panelOpen=false;
app.startReviewPanelResizeV77_(event());assert.equal(captured,null);
html=app.productReviewWorkbenchV58_.renderHtml(summary);
assert.match(html,/panel-closed/);assert.match(html,/--rw58-side-width:65%/);
assert.match(html,/panel-closed/);
assert.match(html,/aria-valuenow="65"/);
state.reviewBoardV58.panelOpen=true;
html=app.productReviewWorkbenchV58_.renderHtml(summary);
assert.match(html,/--rw58-side-width:65%/);
console.log('PASS: scroll-content/footer nesting, resize slider/drag/keyboard, bounds, panel reopen and no rerender during resize.');
