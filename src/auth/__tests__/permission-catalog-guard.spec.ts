import * as fs from 'fs';
import * as path from 'path';
import { PERMISSION_MODULES, ACTION_COLUMN, PermAction } from '../permission-catalog';

describe('RBAC Permission Catalog Code Guard (PERM-CODE1)', () => {
  const catalogModuleCodes = new Set(PERMISSION_MODULES.map((m) => m.code));
  const validActions = new Set<string>([...Object.keys(ACTION_COLUMN), ...Object.values(ACTION_COLUMN)]);

  function getSourceFiles(dir: string, fileList: string[] = []): string[] {
    const files = fs.readdirSync(dir);
    for (const file of files) {
      const fullPath = path.join(dir, file);
      const stat = fs.statSync(fullPath);
      if (stat.isDirectory()) {
        if (file !== 'node_modules' && file !== '__tests__' && file !== 'dist') {
          getSourceFiles(fullPath, fileList);
        }
      } else if (
        file.endsWith('.ts') &&
        !file.endsWith('.spec.ts') &&
        !file.endsWith('.int-spec.ts') &&
        !file.endsWith('.d.ts')
      ) {
        fileList.push(fullPath);
      }
    }
    return fileList;
  }

  interface PermissionOccurrence {
    file: string;
    line: number;
    type: string;
    module: string;
    action?: string;
  }

  const srcDir = path.resolve(__dirname, '../../');
  const sourceFiles = getSourceFiles(srcDir);
  const occurrences: PermissionOccurrence[] = [];

  for (const filePath of sourceFiles) {
    const relFile = path.relative(srcDir, filePath).replace(/\\/g, '/');
    const content = fs.readFileSync(filePath, 'utf-8');
    const lines = content.split('\n');

    lines.forEach((lineText, idx) => {
      const lineNum = idx + 1;

      // 1. @Perm('MODULE', 'action')
      const permMatches = lineText.matchAll(/@Perm\(\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]\s*\)/g);
      for (const m of permMatches) {
        occurrences.push({ file: relFile, line: lineNum, type: '@Perm', module: m[1], action: m[2] });
      }

      // 2. @RequirePermission('MODULE', 'action')
      const reqMatches = lineText.matchAll(/@RequirePermission\(\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]\s*\)/g);
      for (const m of reqMatches) {
        occurrences.push({ file: relFile, line: lineNum, type: '@RequirePermission', module: m[1], action: m[2] });
      }

      // 3. assertPermission(..., 'MODULE', 'action')
      const assertMatches = lineText.matchAll(/assertPermission\([^,]+,[^,]+,\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]/g);
      for (const m of assertMatches) {
        occurrences.push({ file: relFile, line: lineNum, type: 'assertPermission', module: m[1], action: m[2] });
      }

      // 4. hasPermission(user, permCache, 'MODULE', 'action')
      const hasPermMatches = lineText.matchAll(/hasPermission\([^,]+,\s*[^,]+,\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]/g);
      for (const m of hasPermMatches) {
        occurrences.push({ file: relFile, line: lineNum, type: 'hasPermission', module: m[1], action: m[2] });
      }
    });

    // 5. Multi-line @AnyPerm(...)
    const anyPermRegex = /@AnyPerm\s*\(([\s\S]*?)\)/g;
    let anyMatch;
    while ((anyMatch = anyPermRegex.exec(content)) !== null) {
      const lineNum = content.substring(0, anyMatch.index).split('\n').length;
      const pairs = anyMatch[1].matchAll(/\[\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]\s*\]/g);
      for (const p of pairs) {
        occurrences.push({ file: relFile, line: lineNum, type: '@AnyPerm', module: p[1], action: p[2] });
      }
    }

    // 6. Multi-line @RequireAnyPermission(...)
    const reqAnyRegex = /@RequireAnyPermission\s*\(([\s\S]*?)\)/g;
    let reqAnyMatch;
    while ((reqAnyMatch = reqAnyRegex.exec(content)) !== null) {
      const lineNum = content.substring(0, reqAnyMatch.index).split('\n').length;
      const pairs = reqAnyMatch[1].matchAll(/\[\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]\s*\]/g);
      for (const p of pairs) {
        occurrences.push({ file: relFile, line: lineNum, type: '@RequireAnyPermission', module: p[1], action: p[2] });
      }
    }

    // 7. Multi-line assertAnyPermission(..., [{ module: '...', action: '...' }])
    const assertAnyRegex = /assertAnyPermission\s*\([^,]+,[^,]+,\s*\[([\s\S]*?)\]/g;
    let assertAnyMatch;
    while ((assertAnyMatch = assertAnyRegex.exec(content)) !== null) {
      const lineNum = content.substring(0, assertAnyMatch.index).split('\n').length;
      const pairs = assertAnyMatch[1].matchAll(/module:\s*['"]([^'"]+)['"]\s*,\s*action:\s*['"]([^'"]+)['"]/g);
      for (const p of pairs) {
        occurrences.push({ file: relFile, line: lineNum, type: 'assertAnyPermission', module: p[1], action: p[2] });
      }
    }

    // 8. AuthOnly({ selfOr: { module: '...', action: '...' } })
    const authOnlyRegex = /AuthOnly\s*\(\s*\{[^}]*module:\s*['"]([^'"]+)['"][^}]*action:\s*['"]([^'"]+)['"]/g;
    let authOnlyMatch;
    while ((authOnlyMatch = authOnlyRegex.exec(content)) !== null) {
      const lineNum = content.substring(0, authOnlyMatch.index).split('\n').length;
      occurrences.push({ file: relFile, line: lineNum, type: 'AuthOnly.selfOr', module: authOnlyMatch[1], action: authOnlyMatch[2] });
    }
  }

  it('scanned files should contain permission checks', () => {
    expect(sourceFiles.length).toBeGreaterThan(50);
    expect(occurrences.length).toBeGreaterThan(300);
  });

  it('all permission module codes in backend source code must exist in permission-catalog.ts', () => {
    const invalidOccurrences: string[] = [];

    for (const occ of occurrences) {
      if (!catalogModuleCodes.has(occ.module)) {
        invalidOccurrences.push(
          `${occ.file}:${occ.line} [${occ.type}] Unknown module '${occ.module}' (action: ${occ.action})`,
        );
      }
    }

    if (invalidOccurrences.length > 0) {
      fail(
        `Phát hiện ${invalidOccurrences.length} mã module quyền KHÔNG CÓ trong catalog (src/auth/permission-catalog.ts):\n` +
          invalidOccurrences.join('\n') +
          `\n\nVui lòng sử dụng đúng mã module trong catalog hoặc đối soát lại API.`,
      );
    }
    expect(invalidOccurrences).toHaveLength(0);
  });

  it('all permission actions in backend source code must be valid PermAction', () => {
    const invalidActions: string[] = [];

    for (const occ of occurrences) {
      if (occ.action && !validActions.has(occ.action)) {
        invalidActions.push(
          `${occ.file}:${occ.line} [${occ.type}] Unknown action '${occ.action}' on module '${occ.module}'`,
        );
      }
    }

    expect(invalidActions).toHaveLength(0);
  });
});
