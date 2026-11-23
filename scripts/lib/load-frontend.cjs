// Load original script scopes without coupling a behavioral test to a Git revision.
const vm = require('node:vm');
function loadFrontend(html) {
  const context = {
    console,
    document:{readyState:'loading',addEventListener() {},getElementById() {return null;},
      querySelector() {return null;},querySelectorAll() {return [];}},
    setTimeout() {},setInterval() {},clearTimeout() {},clearInterval() {},addEventListener() {}
  };
  context.window = context;
  vm.createContext(context);
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (!/\bsrc\s*=/.test(match[1])) vm.runInContext(match[2],context);
  }
  return context;
}
module.exports = {loadFrontend};
