const vm = require('node:vm');

function loadFrontend(html) {
  const tasks = [], trace = [], nodes = new Map();
  const context = { console:{log() {},info() {},warn() {},error() {}},
    document:{ readyState:'loading', addEventListener() {}, getElementById() { return null; },
      querySelector() { return null; }, querySelectorAll() { return []; } },
    setTimeout(fn) { tasks.push(fn); return tasks.length; }, clearTimeout() {},
    setInterval() {}, clearInterval() {}, addEventListener() {}
  };
  context.window = context;
  vm.createContext(context);
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (!/\bsrc\s*=/.test(match[1])) vm.runInContext(match[2], context);
  }
  const state = vm.runInContext('state', context);
  // Rendering/timer behavior has its own dashboard suite. This RPC/export
  // characterization must not await an animation frame on a frozen fake clock.
  if(context.yieldDashboardV76_) context.yieldDashboardV76_=async()=>{};
  context.showStatus = (...args) => trace.push(['status', ...args]);
  context.showConfirm = async (...args) => { trace.push(['confirm', ...args]); return context.confirmed; };
  context.appConfirmV2_ = context.showConfirm;
  context.switchView = view => trace.push(['navigate',view]);
  context.confirmed = true;
  context.callServer = async (name, args) => {
    trace.push(['rpc', name, args]);
    if (context.rejectRpc) throw new Error('Characterized server failure');
    if (context.readSuccess && name==='getResumeBranchSummary') return {
      success:true,title:'Resume',items:[{plu:'P',desc:'Product'}],
      national:[{branch:'B',values:{P:5}}],titip:[],grandTotal:{P:5}
    };
    if (context.readSuccess && name==='getFinalizationStatus') return {
      success:true,ok:false,checklist:[{key:'review',label:'Review',met:false,blocking:true,
        detail:'Pending review',actionKey:'review',actionLabel:'Open review'}]
    };
    return {success:false,message:'Characterized server response'};
  };
  function runner(success = () => {}, failure = () => {}) {
    return new Proxy({}, {get(_, name) {
      if (name === 'withSuccessHandler') return fn => runner(fn, failure);
      if (name === 'withFailureHandler') return fn => runner(success, fn);
      return (...args) => {
        trace.push(['google', name, args]);
        if (context.rejectRpc) failure(new Error('Characterized server failure'));
        else success({success:false,message:'Characterized server response'});
      };
    }});
  }
  context.google = {script:{run:runner()}};
  context.XLSX = { utils:{
    book_new:() => ({sheets:[]}), aoa_to_sheet:rows => ({rows}),
    book_append_sheet:(book,sheet,name) => book.sheets.push({name,rows:sheet.rows}),
    encode_cell:({r,c}) => r + ':' + c,
    encode_range:range => JSON.stringify(range)
  }, writeFile:(book,name) => trace.push(['xlsx',name,book]) };
  function addNode(id, extra = {}) {
    const node = Object.assign({innerHTML:'',textContent:'',value:'',disabled:false,style:{},dataset:{},
      classList:{add() {},remove() {},toggle() {},contains() { return false; }},
      setAttribute() {},removeAttribute() {},querySelectorAll() { return []; },
      querySelector() { return null; }},extra);
    nodes.set(id,node); return node;
  }
  context.document.getElementById = id => nodes.get(id) || null;
  return {context,state,tasks,trace,nodes,addNode};
}

async function characterize(html) {
  const results = [];
  const operations = ['runConsolidation','uploadSndFeedbackFile','runSndMatch','runSndProcess',
    'renderSndFeedbackView','markSndNotNeeded','finalizeReviewed','renderResumeBranchView',
    'confirmResumeBranch','renderFinalizationView','finalizeProjectNow'];
  for (const name of operations) for (const variant of ['no-project','ready','dirty','saving','cancel','server-error','read-success']) {
    const app = loadFrontend(html), {context,state} = app;
    Object.assign(state, {currentProjectId:variant==='no-project'?'':'PROJECT',isDirty:variant==='dirty',
      saveInProgress:variant==='saving',currentProjectMeta:{consolidationStatus:'COMPLETED'},
      rows:[{id:'R1',branchCode:'B',plu:'P',base:{kdStore:'S'},nCalculated:5,nFinal:5,status:'NORMAL',reviewStatus:'RESOLVED'}]});
    context.confirmed = variant !== 'cancel'; context.rejectRpc = variant === 'server-error';
    context.readSuccess = variant === 'read-success';
    for (const id of ['finalizationChecklist','finalizationReasons','btnFinalizeProject','resumeBranchTableContainer','resumeBranchMeta',
      'sndFeedbackFileNasional','sndFeedbackFileTitip']) app.addNode(id);
    let error = '';
    try { await context[name]('NASIONAL'); await Promise.resolve(); } catch (err) { error = err.message; }
    results.push({name,variant,error,trace:app.trace,timers:app.tasks.length,
      nodes:[...app.nodes].map(([id,node])=>[id,node.innerHTML,node.textContent,node.disabled]),
      flags:{dirty:state.isDirty,saving:state.saveInProgress,finalizing:state.finalizationBusyV47}});
  }
  for (const stage of ['CALCULATION','ALL','NAS_TITIP','RESUME','UNKNOWN']) {
    for (const hasRows of [false,true]) {
      const app = loadFrontend(html), {context,state} = app;
      const row = {id:'R1',branchCode:'B',plu:'P',desc:'Product',base:{kdStore:'S',rangeSales:'HIGH'},
        distributionType:'NASIONAL',nCalculated:5,nFinal:5,status:'NORMAL',reviewStatus:'RESOLVED'};
      Object.assign(state,{currentProjectId:'PROJECT',currentProjectMeta:{promoName:'Promo',consolidationStatus:'COMPLETED'},
        rows:hasRows?[row]:[],branchRows:hasRows?{B:[row]}:{}});
      await context.downloadStageExcelV13_(stage);
      results.push({stage,hasRows,trace:app.trace});
    }
  }
  const sort = loadFrontend(html);
  sort.state.rows = []; sort.state.reviewAreaMode = 'NASIONAL';
  for (const key of ['nFinal','nFinal','kdStore','kdStore']) {
    sort.context.sortProductReviewRowsV22_('P',key);
    results.push({sort:key,value:JSON.parse(JSON.stringify(sort.state.productReviewRowSortV22)),timers:sort.tasks.length});
  }
  return JSON.parse(JSON.stringify(results));
}
module.exports = {loadFrontend,characterize};
