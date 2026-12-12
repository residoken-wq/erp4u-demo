import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchRoutePattern, normalizeRoutePath } from './fe-route-check.mjs';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const ROUTE_PROPS = new Set(['path', 'fallbackPath', 'route', 'href', 'to']);
const IGNORED_PROPS = new Set([
  'evidence',
  'verifiedAt',
  'updatedAt',
  'estimatedReadTime',
  'id',
  'legacyId',
  'youtubeId',
  'videoUrl',
  'thumbnailUrl',
  'image',
]);
const ASSET_EXT_RE = /\.(?:ts|tsx|js|mjs|cjs|json|csv|png|jpg|jpeg|webp|svg|gif|pdf|md|css|scss)$/i;
const HTTP_VERB_PREFIX_RE = /\b(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+$/i;
const EXTERNAL_PROTO_RE = /^(?:https?:|mailto:|tel:|\/\/|#)/i;

function normalizeRoutePatternRaw(rawPattern) {
  let clean = String(rawPattern ?? '').trim();
  if (!clean.startsWith('/')) clean = '/' + clean;
  clean = clean.replace(/\/+/g, '/');
  if (clean.length > 1 && clean.endsWith('/')) {
    clean = clean.slice(0, -1);
  }
  return clean || '/';
}

function joinRoutePaths(parentPath, childPath) {
  const child = String(childPath ?? '').trim();
  if (!child) return normalizeRoutePatternRaw(parentPath || '/');
  if (child.startsWith('/')) return normalizeRoutePatternRaw(child);
  const base = !parentPath || parentPath === '/' ? '' : normalizeRoutePatternRaw(parentPath);
  return normalizeRoutePatternRaw(`${base}/${child}`);
}

function expandOptionalSegments(routePath) {
  const norm = normalizeRoutePatternRaw(routePath);
  const segs = norm.split('/').filter(Boolean);
  let variants = [[]];
  for (const seg of segs) {
    if (seg.endsWith('?') && seg.length > 1) {
      const requiredSeg = seg.slice(0, -1);
      variants = [
        ...variants,
        ...variants.map((v) => [...v, requiredSeg]),
      ];
    } else {
      variants = variants.map((v) => [...v, seg]);
    }
  }
  return [...new Set(variants.map((v) => normalizeRoutePath('/' + v.join('/'))))];
}

function collectEnabledFlags(sourceFile) {
  const flags = new Map();
  function visit(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && /_ENABLED$/.test(node.name.text)) {
      const init = node.initializer;
      if (init) {
        if (init.kind === ts.SyntaxKind.TrueKeyword) {
          flags.set(node.name.text, true);
        } else if (init.kind === ts.SyntaxKind.FalseKeyword) {
          flags.set(node.name.text, false);
        } else if (
          ts.isPrefixUnaryExpression(init) &&
          init.operator === ts.SyntaxKind.ExclamationToken
        ) {
          if (init.operand.kind === ts.SyntaxKind.TrueKeyword) flags.set(node.name.text, false);
          if (init.operand.kind === ts.SyntaxKind.FalseKeyword) flags.set(node.name.text, true);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return flags;
}

function evalFlagExpr(expr, flags) {
  if (!expr) return null;
  if (ts.isParenthesizedExpression(expr)) {
    return evalFlagExpr(expr.expression, flags);
  }
  if (ts.isIdentifier(expr) && flags.has(expr.text)) {
    return { value: flags.get(expr.text), flag: expr.text };
  }
  if (ts.isPrefixUnaryExpression(expr) && expr.operator === ts.SyntaxKind.ExclamationToken) {
    const inner = evalFlagExpr(expr.operand, flags);
    if (inner) return { value: !inner.value, flag: inner.flag };
    return null;
  }
  if (ts.isBinaryExpression(expr)) {
    if (expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      const left = evalFlagExpr(expr.left, flags);
      if (left && left.value === false) return left;
      const right = evalFlagExpr(expr.right, flags);
      if (right && right.value === false) return right;
      if (left && right && left.value === true && right.value === true) return left;
      return null;
    }
    if (expr.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
      const left = evalFlagExpr(expr.left, flags);
      const right = evalFlagExpr(expr.right, flags);
      if (left && left.value === false && right && right.value === false) return left;
      return null;
    }
  }
  return null;
}

function getJsxAttr(openingEl, attrName) {
  for (const prop of openingEl.attributes.properties) {
    if (ts.isJsxAttribute(prop) && prop.name.text === attrName) {
      return prop;
    }
  }
  return null;
}

function readJsxAttrString(attr) {
  if (!attr || !attr.initializer) return null;
  if (ts.isStringLiteral(attr.initializer)) return attr.initializer.text;
  if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
    const expr = attr.initializer.expression;
    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
      return expr.text;
    }
  }
  return null;
}

function isRouteJsxElement(node) {
  if (ts.isJsxSelfClosingElement(node)) {
    return ts.isIdentifier(node.tagName) && node.tagName.text === 'Route';
  }
  if (ts.isJsxElement(node)) {
    return ts.isIdentifier(node.openingElement.tagName) && node.openingElement.tagName.text === 'Route';
  }
  return false;
}

function hasDirectChildRoute(jsxElement) {
  let found = false;
  function check(node) {
    if (found) return;
    if (isRouteJsxElement(node)) {
      found = true;
      return;
    }
    ts.forEachChild(node, check);
  }
  for (const child of jsxElement.children) {
    check(child);
    if (found) break;
  }
  return found;
}

/**
 * Extract declared React Router routes from App.tsx, including nested routes,
 * :param segments, optional :param? segments, and routes guarded by *_ENABLED = false.
 */
export function extractFrontendRoutes(source, filePath = 'frontend/src/App.tsx') {
  const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const flags = collectEnabledFlags(sourceFile);
  const rawEntries = [];

  function visit(node, parentPath, disabledByFlag) {
    if (isRouteJsxElement(node)) {
      const opening = ts.isJsxSelfClosingElement(node) ? node : node.openingElement;
      const pathAttr = getJsxAttr(opening, 'path');
      const indexAttr = getJsxAttr(opening, 'index');
      const elementAttr = getJsxAttr(opening, 'element');
      const rawPath = readJsxAttrString(pathAttr);

      if (rawPath === '*') {
        for (const prop of opening.attributes.properties) {
          visit(prop, '', disabledByFlag);
        }
        if (ts.isJsxElement(node)) {
          for (const child of node.children) {
            visit(child, parentPath, disabledByFlag);
          }
        }
        return;
      }

      const { line } = sourceFile.getLineAndCharacterOfPosition(opening.getStart(sourceFile));
      let nextParentPath = parentPath;
      let resolvedPath = null;

      if (rawPath !== null) {
        resolvedPath = joinRoutePaths(parentPath, rawPath);
        nextParentPath = resolvedPath;
      } else if (indexAttr) {
        resolvedPath = parentPath || '/';
      }

      const isLeafOrHasElement =
        Boolean(elementAttr) ||
        Boolean(indexAttr) ||
        ts.isJsxSelfClosingElement(node) ||
        !hasDirectChildRoute(node);

      if (resolvedPath !== null && isLeafOrHasElement) {
        for (const expanded of expandOptionalSegments(resolvedPath)) {
          rawEntries.push({
            path: expanded,
            rawPath: rawPath ?? resolvedPath,
            line: line + 1,
            disabledByFlag,
          });
        }
      }

      for (const prop of opening.attributes.properties) {
        visit(prop, '', disabledByFlag);
      }
      if (ts.isJsxElement(node)) {
        for (const child of node.children) {
          visit(child, nextParentPath, disabledByFlag);
        }
      }
      return;
    }

    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      visit(node.left, parentPath, disabledByFlag);
      const evalLeft = evalFlagExpr(node.left, flags);
      const nextDisabled = disabledByFlag || (evalLeft && evalLeft.value === false ? evalLeft.flag : null);
      visit(node.right, parentPath, nextDisabled);
      return;
    }

    if (ts.isConditionalExpression(node)) {
      visit(node.condition, parentPath, disabledByFlag);
      const evalCond = evalFlagExpr(node.condition, flags);
      const trueDisabled = disabledByFlag || (evalCond && evalCond.value === false ? evalCond.flag : null);
      const falseDisabled = disabledByFlag || (evalCond && evalCond.value === true ? evalCond.flag : null);
      visit(node.whenTrue, parentPath, trueDisabled);
      visit(node.whenFalse, parentPath, falseDisabled);
      return;
    }

    ts.forEachChild(node, (child) => visit(child, parentPath, disabledByFlag));
  }

  visit(sourceFile, '', null);

  const activeByPath = new Map();
  const hiddenByPath = new Map();

  for (const entry of rawEntries) {
    if (!entry.disabledByFlag) {
      if (!activeByPath.has(entry.path)) {
        activeByPath.set(entry.path, {
          path: entry.path,
          rawPath: entry.rawPath,
          line: entry.line,
        });
      }
      hiddenByPath.delete(entry.path);
    } else if (!activeByPath.has(entry.path) && !hiddenByPath.has(entry.path)) {
      hiddenByPath.set(entry.path, {
        path: entry.path,
        rawPath: entry.rawPath,
        line: entry.line,
        flag: entry.disabledByFlag,
      });
    }
  }

  return {
    activeRoutes: [...activeByPath.values()],
    hiddenRoutes: [...hiddenByPath.values()],
    flags: Object.fromEntries(flags),
  };
}

function getPropertyAssignmentName(prop) {
  if (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) {
    return prop.name.text;
  }
  return null;
}

function isInsideIgnoredProperty(node) {
  let curr = node.parent;
  while (curr) {
    if (ts.isPropertyAssignment(curr)) {
      const name = getPropertyAssignmentName(curr);
      if (name && IGNORED_PROPS.has(name)) return true;
    }
    curr = curr.parent;
  }
  return false;
}

function getDirectRoutePropertyName(node) {
  const parent = node.parent;
  if (!parent) return null;
  if (ts.isPropertyAssignment(parent) && parent.initializer === node) {
    const name = getPropertyAssignmentName(parent);
    return name && ROUTE_PROPS.has(name) ? name : null;
  }
  if (ts.isJsxAttribute(parent) && parent.initializer === node) {
    return ROUTE_PROPS.has(parent.name.text) ? parent.name.text : null;
  }
  if (
    ts.isJsxExpression(parent) &&
    parent.expression === node &&
    parent.parent &&
    ts.isJsxAttribute(parent.parent) &&
    ROUTE_PROPS.has(parent.parent.name.text)
  ) {
    return parent.parent.name.text;
  }
  return null;
}

function isValidCandidateLink(raw) {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/')) return false;
  if (EXTERNAL_PROTO_RE.test(trimmed)) return false;
  const pathOnly = trimmed.split(/[?#]/)[0];
  if (ASSET_EXT_RE.test(pathOnly)) return false;
  return true;
}

function extractLinksFromTextChunk(text, baseLine, filePath, out) {
  const lines = text.split(/\r?\n/);
  for (let offset = 0; offset < lines.length; offset++) {
    const lineText = lines[offset];
    const lineNum = baseLine + offset;
    const claimedRanges = [];

    const claim = (start, end) => {
      if (claimedRanges.some(([s, e]) => start < e && end > s)) return false;
      claimedRanges.push([start, end]);
      return true;
    };

    // 1. Markdown links: [label](/path)
    for (const m of lineText.matchAll(/\]\((\/[^)\s]+)\)/g)) {
      const raw = m[1];
      const start = m.index + 2;
      const end = start + raw.length;
      if (isValidCandidateLink(raw) && claim(start, end)) {
        out.push({
          file: filePath,
          line: lineNum,
          kind: 'markdown',
          raw,
          path: normalizeRoutePath(raw),
        });
      }
    }

    // 2. HTML/JSX href="/path" or to="/path" inside strings
    for (const m of lineText.matchAll(/\b(href|to)\s*=\s*(['"])(\/[^'"\s]+)\2/gi)) {
      const kind = m[1].toLowerCase();
      const raw = m[3];
      const start = m.index + m[0].indexOf(raw);
      const end = start + raw.length;
      if (isValidCandidateLink(raw) && claim(start, end)) {
        out.push({
          file: filePath,
          line: lineNum,
          kind,
          raw,
          path: normalizeRoutePath(raw),
        });
      }
    }

    // 3. Inline "route: /path"
    for (const m of lineText.matchAll(/\broute\s*:\s*(['"`]?)(\/[a-zA-Z0-9_:-]+(?:\/[a-zA-Z0-9_:-]+)*(?:\?[^\s'"`)]*)?)\1/gi)) {
      const raw = m[2];
      const start = m.index + m[0].indexOf(raw);
      const end = start + raw.length;
      if (isValidCandidateLink(raw) && claim(start, end)) {
        out.push({
          file: filePath,
          line: lineNum,
          kind: 'route',
          raw,
          path: normalizeRoutePath(raw),
        });
      }
    }

    // 4. Inline route mentions in prose: (/orders), Mở /login, `/planning`
    for (const m of lineText.matchAll(/(^|[\s(\[`'"=:])(\/[a-z][a-z0-9-]*(?:\/(?::[a-zA-Z0-9_]+|[a-z0-9-]+))*(?:\?[^\s)\]`'"]*)?)/g)) {
      const raw = m[2];
      const start = m.index + m[1].length;
      const end = start + raw.length;
      const before = lineText.slice(0, start);
      if (HTTP_VERB_PREFIX_RE.test(before)) continue;
      if (isValidCandidateLink(raw) && claim(start, end)) {
        out.push({
          file: filePath,
          line: lineNum,
          kind: 'text',
          raw,
          path: normalizeRoutePath(raw),
        });
      }
    }
  }
}

function templateExprToRouteString(templateExpr) {
  let result = templateExpr.head.text;
  for (const span of templateExpr.templateSpans) {
    if (result.includes('?') || result.includes('#')) break;
    result += ':param' + span.literal.text;
  }
  return result;
}

/**
 * Scan a Knowledge Hub TS/TSX file and extract internal frontend links
 * from structured properties (path, fallbackPath, route, href, to),
 * markdown links, HTML href/to attributes, and inline prose mentions.
 */
export function extractHelpLinksFromSource(source, filePath = 'unknown.ts') {
  const scriptKind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, scriptKind);
  const links = [];

  function visit(node) {
    if (
      ts.isImportDeclaration(node) ||
      ts.isExportDeclaration(node) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node)
    ) {
      return;
    }

    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (isInsideIgnoredProperty(node)) return;
      const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
      const baseLine = line + 1;
      const directProp = getDirectRoutePropertyName(node);

      if (directProp) {
        const raw = node.text.trim();
        if (isValidCandidateLink(raw)) {
          links.push({
            file: filePath,
            line: baseLine,
            kind: directProp,
            raw,
            path: normalizeRoutePath(raw),
          });
        }
        return;
      }

      extractLinksFromTextChunk(node.text, baseLine, filePath, links);
      return;
    }

    if (ts.isTemplateExpression(node)) {
      if (isInsideIgnoredProperty(node)) return;
      const directProp = getDirectRoutePropertyName(node);
      if (directProp) {
        const raw = templateExprToRouteString(node).trim();
        if (isValidCandidateLink(raw)) {
          const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
          links.push({
            file: filePath,
            line: line + 1,
            kind: directProp,
            raw: node.getText(sourceFile),
            path: normalizeRoutePath(raw),
          });
        }
        return;
      }

      const headPos = sourceFile.getLineAndCharacterOfPosition(node.head.getStart(sourceFile));
      extractLinksFromTextChunk(node.head.text, headPos.line + 1, filePath, links);
      for (const span of node.templateSpans) {
        const litPos = sourceFile.getLineAndCharacterOfPosition(span.literal.getStart(sourceFile));
        extractLinksFromTextChunk(span.literal.text, litPos.line + 1, filePath, links);
        visit(span.expression);
      }
      return;
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return links;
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
    const linkPath = entry?.path ?? entry?.link;
    if (!linkPath || !entry?.reason) {
      throw new Error(`Allowlist entry #${idx + 1} must specify path and reason`);
    }
    return {
      path: normalizeRoutePath(linkPath),
      reason: String(entry.reason),
    };
  });
}

export function collectHelpFiles(helpDir, out = []) {
  if (!existsSync(helpDir)) return out;
  const entries = readdirSync(helpDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const fullPath = join(helpDir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules' || entry.name === 'dist') {
        continue;
      }
      collectHelpFiles(fullPath, out);
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(fullPath);
    }
  }
  return out;
}

export function checkHelpLinks(links, { activeRoutes, hiddenRoutes = [], allowlist = [] }) {
  const matched = [];
  const allowlisted = [];
  const hidden = [];
  const unmatched = [];

  for (const link of links) {
    const activeMatch = activeRoutes.find((r) =>
      matchRoutePattern('GET', link.path, 'GET', r.path),
    );
    if (activeMatch) {
      matched.push({ ...link, matchedRoute: activeMatch });
      continue;
    }

    const hiddenMatch = hiddenRoutes.find((r) =>
      matchRoutePattern('GET', link.path, 'GET', r.path),
    );
    const allowMatch = allowlist.find((a) =>
      matchRoutePattern('GET', link.path, 'GET', a.path),
    );

    if (allowMatch) {
      allowlisted.push({
        ...link,
        allowlistEntry: allowMatch,
        ...(hiddenMatch ? { hiddenRoute: hiddenMatch } : {}),
      });
      continue;
    }

    if (hiddenMatch) {
      hidden.push({ ...link, hiddenRoute: hiddenMatch });
      continue;
    }

    unmatched.push(link);
  }

  return {
    totalLinks: links.length,
    matched,
    allowlisted,
    hidden,
    unmatched,
  };
}

export function runKhLinkCheck(options = {}) {
  const rootDir = resolve(options.rootDir || process.cwd());
  const appPath = options.appPath || join(rootDir, 'frontend', 'src', 'App.tsx');
  const helpDir = options.helpDir || join(rootDir, 'frontend', 'src', 'data', 'help');
  const allowlistPath =
    options.allowlistPath || join(rootDir, 'scripts', 'kh-link-check.allow.json');

  const routeInfo = options.routeInfo || extractFrontendRoutes(readFileSync(appPath, 'utf8'), appPath);
  const allowlist = options.allowlist || loadAllowlist(allowlistPath);
  const files = collectHelpFiles(helpDir);

  const links = [];
  for (const absPath of files) {
    const relPath = relative(rootDir, absPath).replace(/\\/g, '/');
    const source = readFileSync(absPath, 'utf8');
    links.push(...extractHelpLinksFromSource(source, relPath));
  }

  const checkResult = checkHelpLinks(links, {
    activeRoutes: routeInfo.activeRoutes,
    hiddenRoutes: routeInfo.hiddenRoutes,
    allowlist,
  });

  return {
    ...checkResult,
    filesScanned: files.length,
    activeRoutesCount: routeInfo.activeRoutes.length,
    hiddenRoutesCount: routeInfo.hiddenRoutes.length,
    activeRoutes: routeInfo.activeRoutes,
    hiddenRoutes: routeInfo.hiddenRoutes,
  };
}

function main() {
  const rootDir = resolve(fileURLToPath(new URL('../', import.meta.url)));
  const result = runKhLinkCheck({ rootDir });

  if (result.hidden.length > 0) {
    console.error(`Route đang ẩn (tắt bởi cờ *_ENABLED = false) (${result.hidden.length}):`);
    for (const item of result.hidden) {
      console.error(
        `  [HIDDEN] ${item.path} (cờ ${item.hiddenRoute.flag} = false) (${item.file}:${item.line})`,
      );
    }
  }

  if (result.unmatched.length > 0) {
    console.error(`Link nội bộ không khớp route nào (${result.unmatched.length}):`);
    for (const item of result.unmatched) {
      console.error(`  [FAIL] ${item.path} [${item.kind}] (${item.file}:${item.line})`);
    }
  }

  console.log(
    `kh-link-check: total=${result.totalLinks} (${result.filesScanned} files, ${result.activeRoutesCount} active routes, ${result.hiddenRoutesCount} hidden routes), ` +
      `matched=${result.matched.length}, allowlist=${result.allowlisted.length}, ` +
      `hidden=${result.hidden.length}, unmatched=${result.unmatched.length}`,
  );

  if (result.hidden.length > 0 || result.unmatched.length > 0) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
