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
  'select.ts',
  'ui-primitives.ts',
]);

function isTopLevelStemOrWorkspace(absPath) {
  const rel = path.relative(FRONTEND_SRC, absPath).replace(/\\/g, '/');
  if (TOP_LEVEL_STEMS.has(rel)) return true;
  if (rel.startsWith('workspace/') && rel.endsWith('.ts')) return true;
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

function resolveAppExports(appPath = path.join(FRONTEND_SRC, 'app.ts')) {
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

function applyTextEdits(text, edits) {
  const sorted = [...edits].sort((a, b) => b.start - a.start || b.end - a.end);
  let out = text;
  for (const edit of sorted) {
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  }
  return out;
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
      module: ts.ModuleKind.ESNext,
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

  const jsCode = result.outputText;
  const sf = ts.createSourceFile(filePath, jsCode, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
  const edits = [];
  const imports = [];
  const exportedNames = new Set();

  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt)) {
      const specifier = ts.isStringLiteral(stmt.moduleSpecifier) ? stmt.moduleSpecifier.text : '';
      const entry = { specifier, defaultName: null, namespaceName: null, named: [] };
      const clause = stmt.importClause;
      if (clause && !clause.isTypeOnly) {
        if (clause.name) entry.defaultName = clause.name.text;
        if (clause.namedBindings) {
          if (ts.isNamespaceImport(clause.namedBindings)) {
            entry.namespaceName = clause.namedBindings.name.text;
          } else if (ts.isNamedImports(clause.namedBindings)) {
            for (const el of clause.namedBindings.elements) {
              if (!el.isTypeOnly) {
                entry.named.push({
                  imported: el.propertyName ? el.propertyName.text : el.name.text,
                  local: el.name.text,
                });
              }
            }
          }
        }
        imports.push(entry);
      }
      edits.push({ start: stmt.getStart(sf), end: stmt.end, text: '' });
      continue;
    }

    if (ts.isExportDeclaration(stmt)) {
      if (stmt.exportClause && ts.isNamedExports(stmt.exportClause) && !stmt.moduleSpecifier) {
        const aliasLines = [];
        for (const el of stmt.exportClause.elements) {
          if (el.isTypeOnly) continue;
          const exported = el.name.text;
          const local = el.propertyName ? el.propertyName.text : exported;
          exportedNames.add(exported);
          if (captureExports && exported !== local) {
            aliasLines.push(`__exports__[${JSON.stringify(exported)}] = ${local};`);
          }
        }
        edits.push({ start: stmt.getStart(sf), end: stmt.end, text: aliasLines.join('\n') });
      } else {
        edits.push({ start: stmt.getStart(sf), end: stmt.end, text: '' });
      }
      continue;
    }

    if (ts.isExportAssignment(stmt)) {
      if (!stmt.isExportEquals) {
        const exprStart = stmt.expression.getStart(sf);
        edits.push({
          start: stmt.getStart(sf),
          end: exprStart,
          text: captureExports ? '__exports__.default = ' : '',
        });
      }
      continue;
    }

    const modifiers = ts.canHaveModifiers(stmt) ? ts.getModifiers(stmt) : null;
    if (modifiers && modifiers.length) {
      const exportMod = modifiers.find((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      const defaultMod = modifiers.find((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
      if (exportMod) {
        const removeEnd = defaultMod ? defaultMod.end : exportMod.end;
        const afterSpace = jsCode[removeEnd] === ' ' ? 1 : 0;
        edits.push({ start: exportMod.getStart(sf), end: removeEnd + afterSpace, text: '' });

        if (ts.isVariableStatement(stmt)) {
          for (const decl of stmt.declarationList.declarations) {
            if (ts.isIdentifier(decl.name)) exportedNames.add(decl.name.text);
          }
        } else if ((ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt)) && stmt.name) {
          if (defaultMod) {
            if (captureExports) {
              edits.push({ start: stmt.end, end: stmt.end, text: `\n__exports__.default = ${stmt.name.text};` });
            }
          } else {
            exportedNames.add(stmt.name.text);
          }
        } else if (defaultMod && captureExports) {
          edits.push({ start: stmt.getStart(sf), end: removeEnd + afterSpace, text: '__exports__.default = ' });
        }
      }
    }
  }

  let code = applyTextEdits(jsCode, edits);
  if (captureExports && exportedNames.size) {
    code += '\n' + [...exportedNames].map((n) => `__exports__[${JSON.stringify(n)}] = ${n};`).join('\n');
  }
  const out = { code, imports, exportedNames: [...exportedNames] };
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

  function loadSubModule(absPath) {
    const normPath = path.resolve(absPath);
    if (moduleCache.has(normPath)) return moduleCache.get(normPath);

    const parsed = normPath.endsWith('.vue')
      ? compileVueSfc(normPath)
      : transpileAndStripModule(fs.readFileSync(normPath, 'utf8'), normPath, { captureExports: true });

    const bindingLines = [];
    for (const imp of parsed.imports) {
      if (imp.specifier === 'vue') {
        for (const n of imp.named) {
          bindingLines.push(`const ${n.local} = Vue[${JSON.stringify(n.imported)}];`);
        }
        if (imp.defaultName) bindingLines.push(`const ${imp.defaultName} = Vue;`);
        if (imp.namespaceName) bindingLines.push(`const ${imp.namespaceName} = Vue;`);
        continue;
      }
      const depPath = resolveImportPath(normPath, imp.specifier);
      if (!depPath) continue;
      if (isTopLevelStemOrWorkspace(depPath)) {
        for (const n of imp.named) {
          if (n.local !== n.imported) {
            bindingLines.push(`const ${n.local} = ${n.imported};`);
          }
        }
        continue;
      }
      const depExports = loadSubModule(depPath);
      const slot = `__dep_${moduleCache.size}_${Math.random().toString(36).slice(2, 8)}`;
      sandbox[slot] = depExports;
      if (imp.defaultName) bindingLines.push(`const ${imp.defaultName} = globalThis[${JSON.stringify(slot)}].default;`);
      if (imp.namespaceName) bindingLines.push(`const ${imp.namespaceName} = globalThis[${JSON.stringify(slot)}];`);
      for (const n of imp.named) {
        bindingLines.push(`const ${n.local} = globalThis[${JSON.stringify(slot)}][${JSON.stringify(n.imported)}];`);
      }
    }

    const exportsObj = {};
    const expSlot = `__exp_${moduleCache.size}_${Math.random().toString(36).slice(2, 8)}`;
    sandbox[expSlot] = exportsObj;
    moduleCache.set(normPath, exportsObj);

    const wrapped = `(function(__exports__) {\n${bindingLines.join('\n')}\n${parsed.code}\n})(globalThis[${JSON.stringify(expSlot)}]);`;
    vm.runInContext(wrapped, sandbox, { filename: normPath });
    delete sandbox[expSlot];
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

  function loadTsFile(filePath, { preTransform, scoped = false } = {}) {
    const absPath = path.resolve(filePath);
    if (path.relative(FRONTEND_SRC, absPath).replace(/\\/g, '/') === 'app.ts') {
      const segments = resolveAppExports(absPath);
      const chunks = [];
      for (const seg of segments) {
        const src = fs.readFileSync(seg, 'utf8');
        const parsed = transpileAndStripModule(preTransform ? preTransform(src, seg) : src, seg);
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
    const parsed = transpileAndStripModule(preTransform ? preTransform(src, absPath) : src, absPath);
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
  resolveAppExports,
  transpileAndStripModule,
  compileVueSfc,
  createTsSandbox,
};
