import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import test from 'node:test';
import { PERMISSION_MODULES } from '../../../../src/auth/permission-catalog.ts';

// 1. Đọc trực tiếp file src/auth/permission-catalog.ts bằng readFileSync như helpArticles.test.ts
const catalogUrl = new URL('../../../../src/auth/permission-catalog.ts', import.meta.url);
const catalogSource = readFileSync(catalogUrl, 'utf8');

// Trích xuất mã module từ file catalog vừa đọc
const catalogModuleMatch = catalogSource.match(/PERMISSION_MODULES:\s*PermissionModule\[\]\s*=\s*\[([\s\S]*?)\];/);
assert.ok(catalogModuleMatch, 'Không thể đọc danh mục PERMISSION_MODULES từ src/auth/permission-catalog.ts');

const catalogCodesFromFile = new Set<string>();
for (const match of catalogModuleMatch[1].matchAll(/code:\s*['"]([^'"]+)['"]/g)) {
  catalogCodesFromFile.add(match[1]);
}

// Đối chiếu với danh mục import runtime
const importedCatalogCodes = new Set<string>(PERMISSION_MODULES.map((m) => m.code));

function getSourceFiles(dir: string, fileList: string[] = []): string[] {
  const entries = readdirSync(dir);
  for (const entry of entries) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      if (entry !== 'node_modules' && entry !== '__tests__' && entry !== 'dist' && entry !== 'build') {
        getSourceFiles(fullPath, fileList);
      }
    } else if (
      (entry.endsWith('.ts') || entry.endsWith('.tsx')) &&
      !entry.includes('.test.') &&
      !entry.includes('.spec.') &&
      !entry.endsWith('.d.ts')
    ) {
      fileList.push(fullPath);
    }
  }
  return fileList;
}

interface FrontendPermFinding {
  file: string;
  line: number;
  module: string;
  call: string;
}

const frontendSrcDir = resolve(new URL('../../', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'));
const sourceFiles = getSourceFiles(frontendSrcDir);

const findings: FrontendPermFinding[] = [];

for (const filePath of sourceFiles) {
  const relFile = relative(frontendSrcDir, filePath).replace(/\\/g, '/');
  const content = readFileSync(filePath, 'utf8');
  const lines = content.split('\n');

  lines.forEach((lineText, idx) => {
    const lineNum = idx + 1;

    // usePermission('MODULE') or usePermission(['M1', 'M2'])
    const usePermMatches = lineText.matchAll(/usePermission\s*\(\s*(\[[^\]]+\]|['"][A-Za-z0-9_]+['"])/g);
    for (const m of usePermMatches) {
      const rawArg = m[1];
      if (rawArg.startsWith('[')) {
        for (const item of rawArg.matchAll(/['"]([A-Za-z0-9_]+)['"]/g)) {
          findings.push({ file: relFile, line: lineNum, module: item[1], call: m[0] });
        }
      } else {
        findings.push({ file: relFile, line: lineNum, module: rawArg.replace(/['"]/g, ''), call: m[0] });
      }
    }

    // hasPermission(user, 'MODULE', ...)
    const hasPermMatches = lineText.matchAll(/hasPermission\s*\([^,]+,\s*['"]([A-Za-z0-9_]+)['"]/g);
    for (const m of hasPermMatches) {
      findings.push({ file: relFile, line: lineNum, module: m[1], call: m[0] });
    }

    // hasPerm('MODULE')
    const hasPermShortMatches = lineText.matchAll(/\bhasPerm\s*\(\s*['"]([A-Za-z0-9_]+)['"]/g);
    for (const m of hasPermShortMatches) {
      findings.push({ file: relFile, line: lineNum, module: m[1], call: m[0] });
    }

    // checkPermission('MODULE', ...) or checkPermission(['M1', 'M2'], ...)
    const checkPermMatches = lineText.matchAll(/checkPermission\s*\(\s*(\[[^\]]+\]|['"][A-Za-z0-9_]+['"])/g);
    for (const m of checkPermMatches) {
      const rawArg = m[1];
      if (rawArg.startsWith('[')) {
        for (const item of rawArg.matchAll(/['"]([A-Za-z0-9_]+)['"]/g)) {
          findings.push({ file: relFile, line: lineNum, module: item[1], call: m[0] });
        }
      } else {
        findings.push({ file: relFile, line: lineNum, module: rawArg.replace(/['"]/g, ''), call: m[0] });
      }
    }

    // getPermissionFlags('MODULE') or getPermissionFlags(['M1', 'M2'])
    const getFlagsMatches = lineText.matchAll(/getPermissionFlags\s*\(\s*(\[[^\]]+\]|['"][A-Za-z0-9_]+['"])/g);
    for (const m of getFlagsMatches) {
      const rawArg = m[1];
      if (rawArg.startsWith('[')) {
        for (const item of rawArg.matchAll(/['"]([A-Za-z0-9_]+)['"]/g)) {
          findings.push({ file: relFile, line: lineNum, module: item[1], call: m[0] });
        }
      } else {
        findings.push({ file: relFile, line: lineNum, module: rawArg.replace(/['"]/g, ''), call: m[0] });
      }
    }
  });
}

test('Permission catalog codes loaded and matched between readFileSync and import', () => {
  assert.ok(catalogCodesFromFile.size >= 20, 'Catalog phải có ít nhất 20 modules');
  assert.equal(catalogCodesFromFile.size, importedCatalogCodes.size, 'Mã đọc từ file phải khớp import');
  for (const code of catalogCodesFromFile) {
    assert.ok(importedCatalogCodes.has(code), `Import thiếu mã ${code}`);
  }
});

test('Frontend source files scanned contain permission checks', () => {
  assert.ok(sourceFiles.length > 30, 'Phải quét được ít nhất 30 file nguồn frontend');
  assert.ok(findings.length > 50, 'Phải tìm thấy ít nhất 50 lời gọi kiểm quyền trong frontend');
});

test('All permission module literals in frontend source exist in permission-catalog.ts (PERM-CODE1)', () => {
  const invalidFindings = findings.filter((f) => !catalogCodesFromFile.has(f.module));

  if (invalidFindings.length > 0) {
    const errorDetails = invalidFindings
      .map((f) => `  - ${f.file}:${f.line} -> module '${f.module}' trong '${f.call}'`)
      .join('\n');
    assert.fail(
      `Phát hiện ${invalidFindings.length} lời gọi kiểm quyền dùng mã module KHÔNG CÓ trong catalog:\n${errorDetails}\n\nVui lòng sửa frontend theo đúng mã module trong catalog.`,
    );
  }

  assert.equal(invalidFindings.length, 0);
});

test('Regression guard correctly detects unknown module literals (DESIGN, CASHFLOW)', () => {
  assert.strictEqual(catalogCodesFromFile.has('DESIGN'), false, 'DESIGN không được có trong catalog');
  assert.strictEqual(catalogCodesFromFile.has('CASHFLOW'), false, 'CASHFLOW không được có trong catalog');
});
