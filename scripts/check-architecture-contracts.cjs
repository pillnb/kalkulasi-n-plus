const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const espree = require('espree');
const eslintScope = require('eslint-scope');
const {inventory, scriptSource, walk, isFunction, memberName} = require('./audit-architecture.cjs');
const {loadFrontend} = require('./lib/frontend-characterization.cjs');
const renames = require('../docs/architecture-renames.json');
const inverse = Object.fromEntries(Object.entries(renames).map(([before,after])=>[after,before]));
const hash = value => crypto.createHash('sha256').update(String(value).replace(/\r\n/g,'\n')).digest('hex');
const fixturePath = 'scripts/fixtures/architecture-contracts.json';
const capture = process.argv[2] === '--capture';
// Byte-for-byte identity was the contract of the original refactoring task.
// Feature changes intentionally alter UI and persistence. Keep that historical
// proof available explicitly; normal runs enforce structural/API invariants and
// pair them with the behavioral suites.
const legacySnapshot = process.argv.includes('--legacy-snapshot');
const root = capture ? '.refactor-baseline/architecture-v1' : '.';
const html = fs.readFileSync(root+'/Index.html','utf8');
const source = scriptSource(html).source;
const ast = espree.parse(source,{ecmaVersion:2022,range:true});
const runtimeStyleTemplateIds = [
  'productReviewBoardStyleV57Source',
  'productReviewWorkbenchStyleV58Source',
  'saveProgressStyleV65Source'
];
function normalizeCss(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g,'')
    .replace(/([^{}]+)\{\s*\}/g,'')
    .replace(/\s+/g,' ')
    .trim();
}
function markupContract(markup) {
  const withoutRuntimeStyleTemplates = markup.replace(
    new RegExp(
      "<template\\b(?=[^>]*\\bid=[\"'](?:" +
        runtimeStyleTemplateIds.join('|') +
        ")[\"'])[^>]*>[\\s\\S]*?<\\/template\\s*>",
      'gi'
    ),
    ''
  );
  return withoutRuntimeStyleTemplates
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi,'')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi,'')
    .replace(/<!--[\s\S]*?-->/g,'')
    .replace(/\s+/g,' ')
    .trim();
}
function styleContract(markup, script) {
  const runtimeStyles = {};
  const runtimeTemplates = new RegExp(
    "<template\\s+id=[\"'](" +
      runtimeStyleTemplateIds.join('|') +
      ")[\"'][^>]*>\\s*<style\\b[^>]*>([\\s\\S]*?)<\\/style\\s*>\\s*<\\/template\\s*>",
    'gi'
  );
  let templateMatch;
  while ((templateMatch=runtimeTemplates.exec(markup))) {
    runtimeStyles[templateMatch[1].replace(/Source$/,'')] =
      normalizeCss(templateMatch[2]);
  }

  const generatedStyleAssignments =
    /style\.id\s*=\s*(['"])([^'"]+)\1;[\s\S]*?style\.textContent\s*=\s*`([\s\S]*?)`/g;
  let assignmentMatch;
  while ((assignmentMatch=generatedStyleAssignments.exec(script))) {
    runtimeStyles[assignmentMatch[2]] = normalizeCss(assignmentMatch[3]);
  }

  const markupWithoutRuntimeStyleTemplates = markup.replace(
    new RegExp(
      "<template\\b(?=[^>]*\\bid=[\"'](?:" +
        runtimeStyleTemplateIds.join('|') +
        ")[\"'])[^>]*>[\\s\\S]*?<\\/template\\s*>",
      'gi'
    ),
    ''
  );
  const pageStyles = [];
  for (const match of markupWithoutRuntimeStyleTemplates.matchAll(
    /<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi
  )) {
    const css = normalizeCss(match[1]);
    if (css) pageStyles.push(css);
  }
  return {pageStyles, runtimeStyles};
}
function canonical(node) {
  if (Array.isArray(node)) return node.map(canonical);
  if (!node || typeof node !== 'object') return node;
  const result = {};
  for (const [key,value] of Object.entries(node)) {
    if (['range','loc','raw','start','end'].includes(key)) continue;
    if (
      node.type==='AssignmentExpression' &&
      memberName(node.left)==='style.textContent' &&
      key==='right'
    ) {
      result[key] = {type:'RuntimeStylePayload'};
      continue;
    }
    result[key] = node.type==='Identifier' && key==='name' ? (inverse[value] || value) : canonical(value);
  }
  return result;
}
function functionName(node,parent) {
  let name = node.id?.name || (parent?.type==='AssignmentExpression' ? memberName(parent.left) :
    parent?.type==='VariableDeclarator' ? memberName(parent.id) : '<callback>');
  name = inverse[name] || name;
  name = name.replace(/^historicalProjectWorkflow\./,'window.').replace('runHistoricalConsolidation','runConsolidation');
  if (name==='stageExporters.downloadStandard') name='window.downloadStageExcelV13_';
  return name;
}
const parents = new Map();
walk(ast,(node,parent)=>parents.set(node,parent));
const functions = [];
const functionNodes = [];
walk(ast,(node,parent)=>{
  if (!isFunction(node)) return;
  // Scope containers change when their contained implementations move or disappear.
  if (parent?.type==='CallExpression' && parent.callee===node) return;
  const name = functionName(node,parent);
  const component = parent?.type==='AssignmentExpression' && /^(historicalProjectWorkflow|stageExporters)\./.test(memberName(parent.left));
  functions.push({name,component:!!component,params:node.params.map(p=>source.slice(...p.range)),async:!!node.async,
    body:hash(JSON.stringify(canonical(node.body)))});
  functionNodes.push(node);
});
const app = loadFrontend(html);
const actual = {
  markup:hash(markupContract(html)),
  styles:styleContract(html,source),
  backend:hash(fs.readFileSync(root+'/Code.js')),
  calculation:hash(fs.readFileSync(root+'/CalculationCore.js')),
  globals:Object.keys(app.context).filter(key=>typeof app.context[key]==='function').sort(),
  events:[], functions
};
walk(ast,node=>{
  if (node.type==='CallExpression' && /\.(addEventListener|observe)$/.test(memberName(node.callee))) {
    actual.events.push(hash(JSON.stringify(canonical(node))));
  }
});
if (capture) {
  fs.writeFileSync(fixturePath,JSON.stringify(actual,null,2)+'\n');
  console.log('Captured current-working-tree architecture contracts.');
} else {
  const expected = JSON.parse(fs.readFileSync(fixturePath,'utf8'));
  for (const key of legacySnapshot ? ['markup','styles','backend','calculation','globals','events'] : []) {
    assert.deepEqual(actual[key],expected[key],key+' contract changed');
  }
  for (const name of expected.globals) {
    assert.ok(actual.globals.includes(name),'Public API removed: '+name);
  }
  // Only these active bodies are structurally composed; the other differences
  // are removed private functions/callbacks, already proven unreachable by scope.
  const changed = new Set(['window.runConsolidation','window.finalizeReviewed','window.markSndNotNeeded',
    'window.confirmResumeBranch','window.finalizeProjectNow','window.renderFinalizationView',
    'window.renderResumeBranchView','window.downloadStageExcelV13_','window.sortProductReviewRowsV22_',
    'window.uploadSndFeedbackFile','window.runSndMatch','window.runSndProcess','window.renderSndFeedbackView',
    'window.renderReviewTable','ensureStyle57','ensureStyle58_','ensureSaveProgressUiV65_']);
  [
    'c2Issue57','buildSummary57','boardHtml57','window.openReviewBoardMatrixV57_',
    'table58_','renderMatrixV28_','collectSimpleRowV70_'
  ].forEach(name=>changed.add(name));
  function changedOwners(node) {
    const owners = [];
    for (let parent=parents.get(node); parent; parent=parents.get(parent)) {
      if (isFunction(parent)) owners.push(functionName(parent,parents.get(parent)));
    }
    return owners.filter(name=>changed.has(name));
  }
  let identical = 0;
  for (let index=0; legacySnapshot && index<actual.functions.length; index++) {
    const fn = actual.functions[index];
    if (changed.has(fn.name) && !fn.component) continue;
    const composedOwners = changedOwners(functionNodes[index]);
    if (fn.name==='<callback>' && composedOwners.length) continue;
    const matched = expected.functions.some(old=>old.name===fn.name &&
      old.body===fn.body && old.async===fn.async &&
      JSON.stringify(old.params)===JSON.stringify(fn.params));
    if (!matched) {
      const prior = expected.functions.find(old=>old.name===fn.name);
      assert.fail(
      'Unexpected function change: '+fn.name +
      (prior ? ' (baseline body '+prior.body+', current body '+fn.body+
        '; composed owners '+composedOwners.join(', ')+
        '; source '+source.slice(...functionNodes[index].range).slice(0,180)+')'
        : ' (missing baseline function)')
      );
    }
    identical++;
  }
  const audit = inventory();
  const knownLayeredHandlers = new Set([
    'confirmAllRemainingProjectV38_','confirmResetSession','renderProjectsList',
    'resumeProject','saveProjectManually','selectMultiProductV84_','selectReviewProductV58_'
  ]);
  for (const file of audit.files) {
    const repeatedNames = Object.keys(file.repeatedGlobals);
    assert.deepEqual(repeatedNames.filter(name=>!knownLayeredHandlers.has(name)),[],file.file+' has unexpected repeated global definitions');
    const expectedRepeated = file.file==='Index.html'?[...knownLayeredHandlers]:[];
    assert.deepEqual(repeatedNames.sort(),expectedRepeated.sort(),file.file+' historical handler layering changed');
  }
  const frontend = audit.files[0];
  const knownLayerCaptures = new Set([
    'sessionWorkflowV55_','productReviewBoardV57_','resumeProject',
    'saveProjectManually','selectReviewProductV58_','selectMultiProductV84_',
    'confirmAllRemainingProjectV38_','confirmResetSession'
  ]);
  assert.ok(frontend.captures.every(item=>knownLayerCaptures.has(item.target)),
    'An unknown public function is captured by a compatibility layer');
  const scopes = eslintScope.analyze(ast,{ecmaVersion:2022,sourceType:'script',optimistic:true});
  const unusedPrivate = scopes.scopes.filter(s=>s.type!=='global').flatMap(s=>s.variables.filter(variable=>
    variable.defs.some(def=>def.type==='FunctionName'&&def.node.type==='FunctionDeclaration')&&variable.references.length===0).map(v=>v.name));
  assert.deepEqual(unusedPrivate,[],'Unreferenced private functions remain');
  const styleInitializers = new Set([
    'ensureStyle57',
    'ensureStyle58_',
    'ensureSaveProgressUiV65_'
  ]);
  for (const name of styleInitializers) {
    let initializer;
    walk(ast,node=>{
      if (
        node.type==='FunctionDeclaration' &&
        functionName(node,parents.get(node))===name
      ) {
        initializer = node;
      }
    });
    assert.ok(initializer,'Missing generated style initializer: '+name);

    let insertsBeforeBodyStyles = false;
    walk(initializer,node=>{
      if (
        node.type==='CallExpression' &&
        memberName(node.callee)==='document.head.insertBefore' &&
        node.arguments[0]?.type==='Identifier' &&
        node.arguments[0].name==='style' &&
        node.arguments[1]?.type==='CallExpression' &&
        memberName(node.arguments[1].callee)==='document.getElementById' &&
        node.arguments[1].arguments[0]?.value==='productReviewV16Styles'
      ) {
        insertsBeforeBodyStyles = true;
      }
    });
    assert.ok(
      insertsBeforeBodyStyles,
      name+' must insert generated CSS before the original body styles'
    );
  }
  console.log(legacySnapshot
    ? `PASS: ${identical} unchanged function bodies/contracts and historical snapshot identity.`
    : 'PASS: public API compatibility, unique globals, explicit component composition, referenced private functions and stylesheet precedence.');
}
