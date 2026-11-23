const fs = require('node:fs');
const crypto = require('node:crypto');
const espree = require('espree');
const scope = require('eslint-scope');

function scriptSource(html) {
  let cursor = 0, result = '', count = 0;
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (/\bsrc\s*=/.test(match[1])) continue;
    const start = match.index + match[0].indexOf('>') + 1;
    result += html.slice(cursor, start).replace(/[^\r\n]/g, ' ') + match[2];
    cursor = start + match[2].length; count++;
  }
  return { source:result + html.slice(cursor).replace(/[^\r\n]/g, ' '), count };
}
function walk(node, visitor, parent = null) {
  if (!node || typeof node !== 'object' || !node.type) return;
  visitor(node, parent);
  for (const [key, value] of Object.entries(node)) {
    if (['loc', 'range', 'tokens', 'comments'].includes(key)) continue;
    if (Array.isArray(value)) value.forEach(child => walk(child, visitor, node));
    else if (value && value.type) walk(value, visitor, node);
  }
}
const isFunction = node => /^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(node?.type);
function memberName(node) {
  if (node?.type === 'Identifier') return node.name;
  if (node?.type === 'MemberExpression') {
    const key = node.computed ? node.property.value : node.property.name;
    return memberName(node.object) + '.' + (key === undefined ? '[dynamic]' : key);
  }
  return '';
}
function digest(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function audit(source, file) {
  const ast = espree.parse(source, { ecmaVersion:2022, sourceType:'script', range:true, loc:true });
  const scopes = scope.analyze(ast, { ecmaVersion:2022, sourceType:'script', optimistic:true });
  const references = new Map(scopes.scopes.flatMap(item=>item.references.map(ref=>[ref.identifier,ref])));
  const globalDeclarations = new Set(scopes.globalScope.variables.flatMap(variable => variable.defs.map(def => def.node)));
  const parents = new Map(), functions = [], globals = [], captures = [], events = [], writes = [];
  walk(ast, (node, parent) => parents.set(node, parent));
  function enclosing(node) {
    while (node && !isFunction(node)) node = parents.get(node);
    return node ? 'line:' + node.loc.start.line : 'initialization';
  }
  walk(ast, (node, parent) => {
    const line = node.loc.start.line;
    if (isFunction(node)) {
      const name = node.id?.name || (parent?.type === 'AssignmentExpression' ? memberName(parent.left) :
        parent?.type === 'VariableDeclarator' ? memberName(parent.id) : parent?.type === 'Property' ? memberName(parent.key) : '<callback>');
      const calls = new Set(), effects = new Set();
      // Nested function bodies have their own inventory entry, not their caller's effects.
      function inspect(child) {
        if (!child || typeof child !== 'object' || (child !== node && isFunction(child))) return;
        if (child.type === 'CallExpression') {
          const call = memberName(child.callee); if (call) calls.add(call);
          if (/document\.|\.innerHTML|\.appendChild|\.addEventListener|^setTimeout|^setInterval|^callServer|google\.|SpreadsheetApp\.|DriveApp\.|PropertiesService\.|\.setValues|\.setProperty/.test(call)) effects.add(call);
        }
        if (child.type === 'AssignmentExpression') {
          const target = memberName(child.left);
          if (/^(state\.|window\.)|\.(innerHTML|textContent|onclick|onchange|oninput|disabled)$/.test(target)) effects.add('write:' + target);
        }
        for (const [key, value] of Object.entries(child)) {
          if (['loc', 'range'].includes(key)) continue;
          if (Array.isArray(value)) value.forEach(inspect); else if (value?.type) inspect(value);
        }
      }
      inspect(node);
      functions.push({ name, line, endLine:node.loc.end.line, scope:enclosing(parent),
        params:node.params.map(param => source.slice(...param.range)), async:!!node.async,
        calls:[...calls], effects:[...effects], bodyHash:digest(source.slice(...node.body.range).replace(/\r\n/g,'\n')) });
      if (globalDeclarations.has(node)) globals.push({name:node.id.name,line,kind:'declaration'});
    }
    if (node.type === 'AssignmentExpression') {
      const name = memberName(node.left);
      if (/^window\.[^.]+$/.test(name) && (isFunction(node.right) || node.right.type === 'Identifier')) globals.push({name:name.slice(7),line,kind:'export'});
      if (node.left.type==='Identifier' && (isFunction(node.right) || node.right.type==='Identifier')) {
        const binding = references.get(node.left)?.resolved;
        if (!binding || binding.scope.type==='global') globals.push({name,line,kind:'global-assignment'});
      }
      if (name.startsWith('state.')) writes.push({name,line,owner:enclosing(node)});
    }
    if (node.type === 'VariableDeclarator' && node.init?.type === 'MemberExpression' && node.init.object.name === 'window') {
      captures.push({name:memberName(node.id),target:memberName(node.init).slice(7),line,scope:enclosing(node)});
    }
    if (node.type === 'CallExpression' && /\.(addEventListener|observe)$/.test(memberName(node.callee))) {
      events.push({line,owner:enclosing(node),call:source.slice(...node.range)});
    }
  });
  const group = (entries, key) => Object.groupBy(entries, key);
  const repeated = Object.fromEntries(Object.entries(group(globals, entry => entry.name)).filter(([,items])=>items.length>1));
  const identicalBodies = Object.values(group(functions, entry => entry.bodyHash)).filter(items=>items.length>1)
    .map(items => items.map(({name,line,scope})=>({name,line,scope})));
  const scopedNameRepeats = Object.fromEntries(Object.entries(group(functions.filter(f=>f.name!=='<callback>'), f=>f.name)).filter(([,items])=>items.length>1)
    .map(([name,items])=>[name,items.map(({line,scope})=>({line,scope}))]));
  return {file,sha256:digest(source),lines:source.split('\n').length,functionCount:functions.length,
    namedFunctionCount:functions.filter(f=>f.name!=='<callback>').length,globalDefinitions:globals,
    repeatedGlobals:repeated,captures,events,stateWrites:writes,identicalBodies,scopedNameRepeats,functions};
}
function inventory(root = '.') {
  const html = fs.readFileSync(root + '/Index.html','utf8');
  const frontend = scriptSource(html);
  return { inlineScripts:frontend.count, files:[audit(frontend.source,'Index.html'),
    audit(fs.readFileSync(root+'/Code.js','utf8'),'Code.js'),
    audit(fs.readFileSync(root+'/CalculationCore.js','utf8'),'CalculationCore.js')] };
}
if (require.main === module) {
  const result = inventory(process.argv[2] || '.');
  if (process.argv[3]) fs.writeFileSync(process.argv[3], JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify({ inlineScripts:result.inlineScripts, files:result.files.map(file=>({
    file:file.file,functions:file.functionCount,namedFunctions:file.namedFunctionCount,
    repeatedGlobals:Object.keys(file.repeatedGlobals),captures:file.captures,
    eventRegistrations:file.events.length,identicalBodyGroups:file.identicalBodies.length
  })) },null,2));
}
module.exports = { inventory, audit, scriptSource, walk, isFunction, memberName };
