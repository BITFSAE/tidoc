'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const FRONTEND_DIR = path.join(ROOT, 'frontend');
const FRONTEND_SRC = path.join(FRONTEND_DIR, 'src');
const TS_DIR = path.join(FRONTEND_DIR, 'node_modules', 'typescript');
const JSDOM_DIR = path.join(FRONTEND_DIR, 'node_modules', 'jsdom');
const VUE_RUNTIME_PATH = path.join(FRONTEND_DIR, 'node_modules', 'vue', 'dist', 'vue.runtime.global.prod.js');
const COMPILER_SFC_DIR = path.join(FRONTEND_DIR, 'node_modules', '@vue', 'compiler-sfc');
const CACHE_DIR = path.join(FRONTEND_DIR, 'node_modules', '.cache', 'tidoc-ts-vm');

let cachedTs = null;
let cachedJsdom = null;
let cachedSfc = null;
let cachedVueCode = null;
let cachedVersions = null;

function getVersionsKey() {
  if (!cachedVersions) {
    let tsVer = '0';
    let sfcVer = '0';
    try { tsVer = JSON.parse(fs.readFileSync(path.join(TS_DIR, 'package.json'), 'utf8')).version; } catch {}
    try { sfcVer = JSON.parse(fs.readFileSync(path.join(COMPILER_SFC_DIR, 'package.json'), 'utf8')).version; } catch {}
    cachedVersions = hashKey([tsVer, sfcVer, fs.readFileSync(__filename, 'utf8')]);
  }
  return cachedVersions;
}

function readCache(key) {
  const file = path.join(CACHE_DIR, `${key}.json`);
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeCache(key, value) {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    const file = path.join(CACHE_DIR, `${key}.json`);
    const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value), 'utf8');
    fs.renameSync(tmp, file);
  } catch {
    // Cache write failures are non-fatal.
  }
}

function hashKey(parts) {
  return crypto.createHash('sha1').update(parts.join('\0')).digest('hex');
}

function getTs() {
  if (!cachedTs) cachedTs = require(TS_DIR);
  return cachedTs;
}

function getJsdom() {
  if (!cachedJsdom) cachedJsdom = require(JSDOM_DIR).JSDOM;
  return cachedJsdom;
}

function getCompilerSfc() {
  if (!cachedSfc) cachedSfc = require(COMPILER_SFC_DIR);
  return cachedSfc;
}

function getVueRuntimeCode() {
  if (!cachedVueCode) cachedVueCode = fs.readFileSync(VUE_RUNTIME_PATH, 'utf8');
  return cachedVueCode;
}

const TOP_LEVEL_STEMS = new Set([
  'api.ts',
  'app.ts',
  'adapter-ui.ts',
  'bindle-ui.ts',
  'hub-ui.ts',
  'main.ts',
  'payment-ai-ui.ts',
  'qr-ticket.ts',
  'railway-ui.ts',
  'schema-form.ts',
  'ui-primitives.ts',
]);

function isTopLevelStemOrWorkspace(absPath) {
  const rel = path.relative(FRONTEND_SRC, absPath).replace(/\\/g, '/');
  if (TOP_LEVEL_STEMS.has(rel)) return true;
  if (/^workspace\/[^/]+\.ts$/.test(rel)) return true;
  return false;
}

function resolveImportPath(fromFile, specifier) {
  if (!specifier.startsWith('.')) return null;
  const base = path.resolve(path.dirname(fromFile), specifier);
  for (const candidate of [base, base + '.ts', base + '.tsx', base + '.vue', path.join(base, 'index.ts')]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function resolveAppExports(appPath) {
  const src = fs.readFileSync(appPath, 'utf8');
  const cacheKey = hashKey(['app-exports', getVersionsKey(), appPath, src]);
  const cached = readCache(cacheKey);
  if (cached) return cached;

  const ts = getTs();
  const sf = ts.createSourceFile(appPath, src, ts.ScriptTarget.ES2022, true);
  const files = [];
  for (const stmt of sf.statements) {
    if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
      const resolved = resolveImportPath(appPath, stmt.moduleSpecifier.text);
      if (resolved) files.push(resolved);
    }
  }
  writeCache(cacheKey, files);
  return files;
}

function transpileAndStripModule(sourceText, filePath, { captureExports = false, useCache = true } = {}) {
  const cacheKey = useCache
    ? hashKey(['ts', getVersionsKey(), captureExports ? '1' : '0', filePath, sourceText])
    : null;
  if (cacheKey) {
    const cached = readCache(cacheKey);
    if (cached) return cached;
  }

  const ts = getTs();
  const result = ts.transpileModule(sourceText, {
    fileName: filePath,
    compilerOptions: {
      module: captureExports ? ts.ModuleKind.CommonJS : ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.Preserve,
    },
    reportDiagnostics: true,
  });
  const errors = (result.diagnostics || []).filter((d) => d.category === ts.DiagnosticCategory.Error);
  if (errors.length) {
    const msg = errors.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')).join('\n');
    throw new Error(`TypeScript transpile error in ${filePath}: ${msg}`);
  }

  const out = { code: result.outputText, imports: [] };
  if (!captureExports) {
    // Only the entry scripts share test globals. Keep dependencies in their own
    // CommonJS scopes so TypeScript handles aliases, re-exports and live reads.
    const sf = ts.createSourceFile(filePath, out.code, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
    const statements = [];
    for (const stmt of sf.statements) {
      if (ts.isImportDeclaration(stmt)) {
        const clause = stmt.importClause;
        const names = clause?.namedBindings;
        out.imports.push({
          specifier: stmt.moduleSpecifier.text,
          defaultName: clause?.name?.text,
          namespaceName: names?.name?.text,
          named: (names?.elements || []).map(({ name, propertyName }) => ({
            local: name.text, imported: (propertyName ?? name).text,
          })),
        });
      } else if (!ts.isExportDeclaration(stmt)) {
        statements.push(stmt.getText(sf).replace(/^export (?:default )?/, ''));
      }
    }
    out.code = statements.join('\n');
  }
  if (cacheKey) writeCache(cacheKey, out);
  return out;
}

function compileVueSfc(filePath) {
  const src = fs.readFileSync(filePath, 'utf8');
  const cacheKey = hashKey(['vue', getVersionsKey(), filePath, src]);
  const cached = readCache(cacheKey);
  if (cached) return cached;

  const sfc = getCompilerSfc();
  const { descriptor, errors } = sfc.parse(src, { filename: filePath });
  if (errors && errors.length) {
    throw new Error(`Vue SFC parse error in ${filePath}: ${errors.map((e) => e.message).join('; ')}`);
  }
  const id = crypto.createHash('md5').update(filePath).digest('hex').slice(0, 8);
  let tsSource = '';
  if (descriptor.script || descriptor.scriptSetup) {
    const compiled = sfc.compileScript(descriptor, {
      id,
      inlineTemplate: true,
      templateOptions: { compilerOptions: { mode: 'module' } },
    });
    tsSource = compiled.content;
  } else if (descriptor.template) {
    const tpl = sfc.compileTemplate({
      source: descriptor.template.content,
      filename: filePath,
      id,
    });
    tsSource = `${tpl.code}\nexport default { render };`;
  } else {
    tsSource = 'export default {};';
  }
  const out = transpileAndStripModule(tsSource, filePath + '.ts', { captureExports: true, useCache: false });
  writeCache(cacheKey, out);
  return out;
}

function createTsSandbox(extraGlobals = {}, { prelude = '', html = '<!doctype html><html><body><div id="modalRoot"></div><div id="toastRoot"></div></body></html>' } = {}) {
  const JSDOM = getJsdom();
  const jsdom = new JSDOM(html, { url: 'http://localhost/' });
  const domWin = jsdom.window;
  domWin.HTMLCanvasElement.prototype.getContext = () => null;

  if (typeof domWin.matchMedia !== 'function') {
    domWin.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  }
  if (!domWin.navigator.clipboard) {
    Object.defineProperty(domWin.navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async () => {} },
    });
  }

  const extraWindow = extraGlobals && extraGlobals.window ? extraGlobals.window : null;
  const restGlobals = { ...extraGlobals };
  delete restGlobals.window;

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    requestAnimationFrame: (cb) => setTimeout(cb, 0),
    cancelAnimationFrame: (id) => clearTimeout(id),
    URL,
    URLSearchParams,
    performance: globalThis.performance || { now: () => Date.now() },
    process,
    document: domWin.document,
    Document: domWin.Document,
    ShadowRoot: domWin.ShadowRoot,
    DocumentFragment: domWin.DocumentFragment,
    Element: domWin.Element,
    HTMLElement: domWin.HTMLElement,
    HTMLInputElement: domWin.HTMLInputElement,
    HTMLSelectElement: domWin.HTMLSelectElement,
    HTMLTextAreaElement: domWin.HTMLTextAreaElement,
    HTMLButtonElement: domWin.HTMLButtonElement,
    SVGElement: domWin.SVGElement,
    MathMLElement: class MathMLElement {},
    Node: domWin.Node,
    Event: domWin.Event,
    CustomEvent: domWin.CustomEvent,
    MouseEvent: domWin.MouseEvent,
    KeyboardEvent: domWin.KeyboardEvent,
    MutationObserver: domWin.MutationObserver,
    getComputedStyle: domWin.getComputedStyle.bind(domWin),
    navigator: domWin.navigator,
    localStorage: domWin.localStorage,
    location: domWin.location,
    matchMedia: domWin.matchMedia.bind(domWin),
    addEventListener() {},
    removeEventListener() {},
    innerWidth: 1024,
    innerHeight: 768,
    jsdom,
    ...restGlobals,
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  if (extraWindow) Object.assign(sandbox, extraWindow);
  vm.createContext(sandbox);

  if (prelude) {
    vm.runInContext(prelude, sandbox, { filename: '<prelude>' });
  }

  // Inject Vue runtime inside the same VM realm so reactive/createApp share sandbox.document.
  if (!sandbox.Vue && fs.existsSync(VUE_RUNTIME_PATH)) {
    vm.runInContext(getVueRuntimeCode(), sandbox, { filename: 'vue.runtime.global.prod.js' });
  }

  const moduleCache = new Map();
  // Global lexical bindings (const/let) are not properties of the sandbox.
  const globals = new Proxy(sandbox, {
    get(target, key) {
      if (typeof key !== 'string' || !/^[a-zA-Z_$][\w$]*$/.test(key)) return target[key];
      return vm.runInContext(`typeof ${key} === 'undefined' ? undefined : ${key}`, sandbox);
    },
  });

  function loadSubModule(absPath) {
    const normPath = path.resolve(absPath);
    if (moduleCache.has(normPath)) return moduleCache.get(normPath);

    const parsed = normPath.endsWith('.vue')
      ? compileVueSfc(normPath)
      : transpileAndStripModule(fs.readFileSync(normPath, 'utf8'), normPath, { captureExports: true });

    const exportsObj = {};
    moduleCache.set(normPath, exportsObj);
    function importModule(specifier) {
      if (specifier === 'vue') return sandbox.Vue;
      const dep = resolveImportPath(normPath, specifier);
      if (!dep) throw new Error(`Unknown import ${specifier} in ${normPath}`);
      return isTopLevelStemOrWorkspace(dep) ? globals : loadSubModule(dep);
    }
    const evaluate = vm.runInContext(`(function(require, exports) {\n${parsed.code}\n})`, sandbox, { filename: normPath });
    evaluate(importModule, exportsObj);
    return exportsObj;
  }

  function bindSubImportsToSandbox(imports, fromFile) {
    const vueNeeded = [];
    for (const imp of imports) {
      if (imp.specifier === 'vue') {
        for (const n of imp.named) vueNeeded.push(n);
        continue;
      }
      const depPath = resolveImportPath(fromFile, imp.specifier);
      if (!depPath || isTopLevelStemOrWorkspace(depPath)) continue;
      const depExports = loadSubModule(depPath);
      if (imp.defaultName) sandbox[imp.defaultName] = depExports.default;
      if (imp.namespaceName) sandbox[imp.namespaceName] = depExports;
      for (const n of imp.named) {
        if (n.imported in depExports) {
          sandbox[n.local] = depExports[n.imported];
        }
      }
    }
    if (sandbox.Vue && vueNeeded.length) {
      for (const n of vueNeeded) {
        if (!(n.local in sandbox) && n.imported in sandbox.Vue) {
          sandbox[n.local] = sandbox.Vue[n.imported];
        }
      }
    }
  }

  function loadTsFile(filePath, { scoped = false } = {}) {
    const absPath = path.resolve(filePath);
    if (path.relative(FRONTEND_SRC, absPath).replace(/\\/g, '/') === 'app.ts') {
      const segments = resolveAppExports(absPath);
      const chunks = [];
      for (const seg of segments) {
        const src = fs.readFileSync(seg, 'utf8');
        const parsed = transpileAndStripModule(src, seg);
        bindSubImportsToSandbox(parsed.imports, seg);
        chunks.push(`// --- ${path.basename(seg)} ---\n${parsed.code}`);
      }
      const combined = chunks.join('\n');
      vm.runInContext(combined, sandbox, { filename: absPath });
      return;
    }

    if (scoped) {
      const exp = loadSubModule(absPath);
      for (const [k, v] of Object.entries(exp)) {
        if (k !== 'default') sandbox[k] = v;
      }
      return exp;
    }

    const src = fs.readFileSync(absPath, 'utf8');
    const parsed = transpileAndStripModule(src, absPath);
    bindSubImportsToSandbox(parsed.imports, absPath);
    vm.runInContext(parsed.code, sandbox, { filename: absPath });
  }

  return {
    sandbox,
    jsdom,
    loadTsFile,
    loadSubModule,
    run(code, filename = '<test>') {
      return vm.runInContext(code, sandbox, { filename });
    },
  };
}

module.exports = {
  ROOT,
  FRONTEND_DIR,
  FRONTEND_SRC,
  TS_DIR,
  JSDOM_DIR,
  VUE_RUNTIME_PATH,
  transpileAndStripModule,
  compileVueSfc,
  createTsSandbox,
};
