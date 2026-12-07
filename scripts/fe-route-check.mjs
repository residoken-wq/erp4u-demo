import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete']);
const VALID_DYNAMIC_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'ALL']);
const QUERY_IDENT_RE = /^(query|qs|queryString|search|params)$/i;

/**
 * Fallback / cloud-only add-on prefixes not hosted in erp4u-demo core:
 * - /ai, /chatbot: src/common/packages/package.registry.ts (PACKAGE_MODULES.AI) & frontend/src/config/packages.ts (ROUTE_ADDONS)
 * - /alerts: frontend/src/config/packages.ts (ROUTE_ADDONS['/alerts'])
 * - /designs: src/common/packages/package.registry.ts (PACKAGE_MODULES.DESIGN) & frontend/src/config/packages.ts (ROUTE_ADDONS['/designs'])
 * - /social, /tiktok, /zns: src/common/packages/package.registry.ts (PACKAGE_MODULES.MARKETING) & frontend/src/config/packages.ts (ADDON_LABELS.OMNICHANNEL)
 * - /website: src/common/packages/package.registry.ts (PACKAGE_MODULES.WEBSITE)
 * - /auth/activate: cloud-only tenant activation endpoint (frontend/src/pages/ActivatePage.tsx:56, hosted in erp4u-cloud)
 */
export const DEFAULT_ADDON_PREFIXES = [
  '/ai',
  '/alerts',
  '/auth/activate',
  '/chatbot',
  '/designs',
  '/social',
  '/tiktok',
  '/website',
  '/zns',
];

// Modules / FE routes that appear in PACKAGE_MODULES or ROUTE_ADDONS but are backed by core controllers or are FE-only paths.
const CORE_OR_FE_ONLY_NAMES = new Set([
  'marketing',
  'analytics',
  'print-production',
  'ai-dashboard',
  'website-products',
]);

export function normalizeRoutePath(rawUrl) {
  let clean = String(rawUrl ?? '').trim();
  const qIdx = clean.indexOf('?');
  if (qIdx !== -1) clean = clean.slice(0, qIdx);
  const hIdx = clean.indexOf('#');
  if (hIdx !== -1) clean = clean.slice(0, hIdx);
  if (!clean.startsWith('/')) clean = '/' + clean;
  clean = clean.replace(/\/+/g, '/');
  if (clean.length > 1 && clean.endsWith('/')) {
    clean = clean.slice(0, -1);
  }
  return clean || '/';
}

function isQueryStringLiteralOrTemplate(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text.startsWith('?');
  }
  if (ts.isTemplateExpression(node)) {
    return node.head.text.startsWith('?');
  }
  return false;
}

function isEmptyStringLiteral(node) {
  return (
    (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
    node.text === ''
  );
}

function isTrailingQueryExpression(expr) {
  if (ts.isIdentifier(expr)) {
    return QUERY_IDENT_RE.test(expr.text);
  }
  if (ts.isPropertyAccessExpression(expr)) {
    return QUERY_IDENT_RE.test(expr.name.text);
  }
  if (ts.isConditionalExpression(expr)) {
    const tQuery = isQueryStringLiteralOrTemplate(expr.whenTrue);
    const fQuery = isQueryStringLiteralOrTemplate(expr.whenFalse);
    return (
      (tQuery && (isEmptyStringLiteral(expr.whenFalse) || fQuery)) ||
      (fQuery && (isEmptyStringLiteral(expr.whenTrue) || tQuery))
    );
  }
  if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
    return isQueryStringLiteralOrTemplate(expr.right);
  }
  return false;
}

function extractTemplateUrl(templateExpr) {
  let result = templateExpr.head.text;
  const spans = templateExpr.templateSpans;
  for (let i = 0; i < spans.length; i++) {
    if (result.includes('?') || result.includes('#')) {
      break;
    }
    const span = spans[i];
    const isLast = i === spans.length - 1;
    if (
      isLast &&
      result.length > 0 &&
      !result.endsWith('/') &&
      span.literal.text === '' &&
      isTrailingQueryExpression(span.expression)
    ) {
      break;
    }
    result += ':param' + span.literal.text;
  }
  return result;
}

export function extractApiCallsFromSource(source, filePath = 'unknown.ts') {
  const scriptKind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
  const calls = [];

  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === 'api'
    ) {
      const propName = node.expression.name.text.toLowerCase();
      if (HTTP_METHODS.has(propName)) {
        const method = propName.toUpperCase();
        const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
        const arg0 = node.arguments[0];

        if (!arg0) {
          calls.push({
            file: filePath,
            line: line + 1,
            method,
            kind: 'dynamic',
            raw: '',
            path: null,
          });
        } else if (ts.isStringLiteral(arg0) || ts.isNoSubstitutionTemplateLiteral(arg0)) {
          calls.push({
            file: filePath,
            line: line + 1,
            method,
            kind: 'literal',
            raw: arg0.text,
            path: normalizeRoutePath(arg0.text),
          });
        } else if (ts.isTemplateExpression(arg0)) {
          const rawUrl = extractTemplateUrl(arg0);
          calls.push({
            file: filePath,
            line: line + 1,
            method,
            kind: 'template',
            raw: arg0.getText(sourceFile),
            path: normalizeRoutePath(rawUrl),
          });
        } else {
          calls.push({
            file: filePath,
            line: line + 1,
            method,
            kind: 'dynamic',
            raw: arg0.getText(sourceFile),
            path: null,
          });
        }
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return calls;
}

export function matchRoutePattern(callMethod, callPath, targetMethod, targetPath) {
  if (targetMethod !== 'ALL' && targetMethod !== callMethod) {
    return false;
  }
  const callSegs = normalizeRoutePath(callPath).split('/').filter(Boolean);
  const targetSegs = normalizeRoutePath(targetPath).split('/').filter(Boolean);
  if (callSegs.length !== targetSegs.length) {
    return false;
  }
  for (let i = 0; i < targetSegs.length; i++) {
    const tSeg = targetSegs[i];
    const cSeg = callSegs[i];
    if (tSeg.startsWith(':')) {
      continue;
    }
    // Đoạn động ở frontend (id, mã…) không được khớp với đoạn cố định của backend.
    if (cSeg.startsWith(':')) {
      return false;
    }
    if (tSeg !== cSeg) {
      return false;
    }
  }
  return true;
}

export function isAddonPath(callPath, addonPrefixes) {
  const norm = normalizeRoutePath(callPath);
  return addonPrefixes.some((prefix) => {
    const p = normalizeRoutePath(prefix);
    return norm === p || norm.startsWith(p + '/');
  });
}

export function loadAddonPrefixes(rootDir) {
  const prefixes = new Set(['/auth/activate']);

  // 1. Read cloud add-on module names from src/common/packages/package.registry.ts (PACKAGE_MODULES)
  const registryPath = join(rootDir, 'src', 'common', 'packages', 'package.registry.ts');
  if (existsSync(registryPath)) {
    const content = readFileSync(registryPath, 'utf8');
    const sf = ts.createSourceFile(registryPath, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const addonPkgNames = new Set(['DESIGN', 'MARKETING', 'WEBSITE', 'AI']);
    function visitRegistry(node) {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'PACKAGE_MODULES') {
        if (node.initializer && ts.isObjectLiteralExpression(node.initializer)) {
          for (const prop of node.initializer.properties) {
            if (!ts.isPropertyAssignment(prop)) continue;
            const keyText = prop.name.getText(sf);
            const matchedPkg = [...addonPkgNames].find((k) => keyText.includes(`PackageKey.${k}`));
            if (!matchedPkg || !ts.isArrayLiteralExpression(prop.initializer)) continue;
            for (const el of prop.initializer.elements) {
              if (ts.isStringLiteral(el) && !CORE_OR_FE_ONLY_NAMES.has(el.text)) {
                prefixes.add('/' + el.text);
              }
            }
          }
        }
      }
      ts.forEachChild(node, visitRegistry);
    }
    visitRegistry(sf);
  }

  // 2. Read ROUTE_ADDONS prefixes from frontend/src/config/packages.ts
  const fePkgPath = join(rootDir, 'frontend', 'src', 'config', 'packages.ts');
  if (existsSync(fePkgPath)) {
    const content = readFileSync(fePkgPath, 'utf8');
    const sf = ts.createSourceFile(fePkgPath, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    function visitFePkg(node) {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'ROUTE_ADDONS') {
        if (node.initializer && ts.isObjectLiteralExpression(node.initializer)) {
          for (const prop of node.initializer.properties) {
            if (!ts.isPropertyAssignment(prop) || !ts.isStringLiteral(prop.name)) continue;
            const firstSeg = prop.name.text.split('/').filter(Boolean)[0];
            if (firstSeg && !CORE_OR_FE_ONLY_NAMES.has(firstSeg)) {
              prefixes.add('/' + firstSeg);
            }
          }
        }
      }
      ts.forEachChild(node, visitFePkg);
    }
    visitFePkg(sf);
  }

  if (prefixes.size <= 1) {
    return [...DEFAULT_ADDON_PREFIXES];
  }
  return [...prefixes].sort();
}

let tsNodeRegistered = false;

export function loadBackendRoutes(rootDir) {
  if (!tsNodeRegistered) {
    require('ts-node').register({
      transpileOnly: true,
      project: join(rootDir, 'tsconfig.json'),
    });
    tsNodeRegistered = true;
  }
  const { generateRbacInventory } = require(join(rootDir, 'src', 'auth', 'rbac-inventory.ts'));
  return generateRbacInventory({ srcDir: join(rootDir, 'src') }).map((item) => ({
    method: item.method,
    path: normalizeRoutePath(item.path),
    file: item.file,
  }));
}

export function parseRouteSpec(spec) {
  const trimmed = String(spec ?? '').trim();
  const match = /^([A-Za-z]+)\s+(\S+)$/.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid route spec "${spec}": expected "<METHOD> <path>"`);
  }
  const method = match[1].toUpperCase();
  if (!VALID_DYNAMIC_METHODS.has(method)) {
    throw new Error(`Invalid HTTP method "${method}" in route spec "${spec}"`);
  }
  return {
    method,
    path: normalizeRoutePath(match[2]),
    raw: trimmed,
  };
}

function normalizeSourceLoc(source) {
  return String(source ?? '').trim().replace(/\\/g, '/');
}

function splitSourceLoc(source) {
  const norm = normalizeSourceLoc(source);
  const lastColon = norm.lastIndexOf(':');
  if (lastColon <= 0) {
    return { file: norm, line: 0 };
  }
  const maybeLine = Number(norm.slice(lastColon + 1));
  if (Number.isInteger(maybeLine) && maybeLine > 0) {
    return { file: norm.slice(0, lastColon), line: maybeLine };
  }
  return { file: norm, line: 0 };
}

function normalizeDynamicEntry(item, idx = 0) {
  if (!item?.source || !Array.isArray(item?.routes) || item.routes.length === 0) {
    throw new Error(`Dynamic allowlist entry #${idx + 1} must specify source and non-empty routes`);
  }
  return {
    source: normalizeSourceLoc(item.source),
    routes: item.routes.map((r) => (typeof r === 'string' ? parseRouteSpec(r) : {
      method: String(r.method).toUpperCase(),
      path: normalizeRoutePath(r.path),
      raw: `${String(r.method).toUpperCase()} ${normalizeRoutePath(r.path)}`,
    })),
    ...(item.reason ? { reason: String(item.reason) } : {}),
  };
}

export function loadAllowlist(allowlistPath) {
  if (!existsSync(allowlistPath)) {
    return [];
  }
  const raw = JSON.parse(readFileSync(allowlistPath, 'utf8'));
  const entries = Array.isArray(raw) ? raw : raw?.entries;
  if (!Array.isArray(entries)) {
    throw new Error(`Invalid allowlist format in ${allowlistPath}: expected { entries: [...] }`);
  }
  return entries.map((entry, idx) => {
    if (!entry?.method || !entry?.path || !entry?.reason) {
      throw new Error(`Allowlist entry #${idx + 1} must specify method, path, and reason`);
    }
    return {
      method: String(entry.method).toUpperCase(),
      path: normalizeRoutePath(entry.path),
      reason: String(entry.reason),
    };
  });
}

export function loadDynamicAllowlist(allowlistPath) {
  if (!existsSync(allowlistPath)) {
    return [];
  }
  const raw = JSON.parse(readFileSync(allowlistPath, 'utf8'));
  if (Array.isArray(raw) || raw?.dynamic === undefined) {
    return [];
  }
  const items = Array.isArray(raw.dynamic)
    ? raw.dynamic
    : raw.dynamic && typeof raw.dynamic === 'object'
      ? [raw.dynamic]
      : null;
  if (!items) {
    throw new Error(`Invalid dynamic format in ${allowlistPath}: expected dynamic array or object`);
  }
  return items.map((item, idx) => normalizeDynamicEntry(item, idx));
}

export function collectFrontendFiles(frontendSrcDir, out = []) {
  if (!existsSync(frontendSrcDir)) return out;
  const entries = readdirSync(frontendSrcDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const fullPath = join(frontendSrcDir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules' || entry.name === 'dist') {
        continue;
      }
      collectFrontendFiles(fullPath, out);
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(fullPath);
    }
  }
  return out;
}

export function checkFrontendCalls(calls, { routes, addonPrefixes, allowlist, dynamic = [] }) {
  const matched = [];
  const addon = [];
  const allowlisted = [];
  const dynamicResolved = [];
  const unanalyzable = [];
  const unmatched = [];

  const normalizedDynamic = dynamic.map((item, idx) => normalizeDynamicEntry(item, idx));
  const dynamicBySource = new Map();

  for (const dyn of normalizedDynamic) {
    const { file, line } = splitSourceLoc(dyn.source);
    const verifiedRoutes = dyn.routes.map((spec) => {
      const coreMatch = routes.find((r) =>
        matchRoutePattern(spec.method, spec.path, r.method, r.path),
      );
      if (coreMatch) {
        return { ...spec, status: 'core', matchedRoute: coreMatch };
      }
      if (isAddonPath(spec.path, addonPrefixes)) {
        return { ...spec, status: 'addon' };
      }
      unmatched.push({
        file,
        line,
        method: spec.method,
        path: spec.path,
        kind: 'dynamic-declared',
        raw: spec.raw,
        source: dyn.source,
      });
      return { ...spec, status: 'unmatched' };
    });

    const list = dynamicBySource.get(dyn.source) || [];
    list.push({ ...dyn, verifiedRoutes });
    dynamicBySource.set(dyn.source, list);
  }

  for (const call of calls) {
    if (call.kind === 'dynamic' || call.path === null) {
      const sourceKey = `${normalizeSourceLoc(call.file)}:${call.line}`;
      const dynEntries = dynamicBySource.get(sourceKey) || [];
      const matchingEntry = dynEntries.find((entry) =>
        entry.verifiedRoutes.some((vr) => vr.method === 'ALL' || vr.method === call.method),
      );
      if (matchingEntry) {
        dynamicResolved.push({ ...call, dynamicEntry: matchingEntry });
      } else {
        unanalyzable.push(call);
      }
      continue;
    }

    const coreMatch = routes.find((r) =>
      matchRoutePattern(call.method, call.path, r.method, r.path),
    );
    if (coreMatch) {
      matched.push({ ...call, matchedRoute: coreMatch });
      continue;
    }

    if (isAddonPath(call.path, addonPrefixes)) {
      addon.push(call);
      continue;
    }

    const allowMatch = allowlist.find((a) =>
      matchRoutePattern(call.method, call.path, a.method, a.path),
    );
    if (allowMatch) {
      allowlisted.push({ ...call, allowlistEntry: allowMatch });
      continue;
    }

    unmatched.push(call);
  }

  return {
    totalCalls: calls.length,
    matched,
    addon,
    allowlisted,
    dynamic: dynamicResolved,
    unanalyzable,
    unmatched,
  };
}

export function runRouteCheck(options = {}) {
  const rootDir = resolve(options.rootDir || process.cwd());
  const frontendSrcDir = options.frontendSrcDir || join(rootDir, 'frontend', 'src');
  const allowlistPath =
    options.allowlistPath || join(rootDir, 'scripts', 'fe-route-check.allow.json');

  const routes = options.routes || loadBackendRoutes(rootDir);
  const addonPrefixes = options.addonPrefixes || loadAddonPrefixes(rootDir);
  const allowlist = options.allowlist || loadAllowlist(allowlistPath);
  const dynamic = options.dynamic || loadDynamicAllowlist(allowlistPath);

  const files = collectFrontendFiles(frontendSrcDir);
  const calls = [];
  for (const absPath of files) {
    const relPath = relative(rootDir, absPath).replace(/\\/g, '/');
    const source = readFileSync(absPath, 'utf8');
    calls.push(...extractApiCallsFromSource(source, relPath));
  }

  return {
    ...checkFrontendCalls(calls, { routes, addonPrefixes, allowlist, dynamic }),
    filesScanned: files.length,
    backendRoutesCount: routes.length,
    addonPrefixes,
  };
}

function main() {
  const rootDir = resolve(fileURLToPath(new URL('../', import.meta.url)));
  const result = runRouteCheck({ rootDir });

  if (result.unanalyzable.length > 0) {
    console.warn(`Warnings (${result.unanalyzable.length} unanalyzable dynamic URLs):`);
    for (const item of result.unanalyzable) {
      console.warn(`  [WARN] ${item.method} ${item.raw} (${item.file}:${item.line})`);
    }
  }

  if (result.unmatched.length > 0) {
    console.error(`Unmatched frontend API calls (${result.unmatched.length}):`);
    for (const item of result.unmatched) {
      console.error(`  [FAIL] ${item.method} ${item.path} (${item.file}:${item.line})`);
    }
  }

  console.log(
    `fe-route-check: scanned=${result.totalCalls} (${result.filesScanned} files, ${result.backendRoutesCount} core routes), ` +
      `matched=${result.matched.length}, addon=${result.addon.length}, ` +
      `allowlist=${result.allowlisted.length}, dynamic=${result.dynamic.length}, ` +
      `unanalyzable=${result.unanalyzable.length}, unmatched=${result.unmatched.length}`,
  );

  if (result.unmatched.length > 0) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
