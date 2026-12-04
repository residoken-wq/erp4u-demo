import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = process.cwd();
const helpTopicsPath = resolve(root, 'frontend/src/data/help/helpTopicsData.ts');
const content = readFileSync(helpTopicsPath, 'utf8');

const pilotIds = ['GS-001', 'SAL-006', 'PRD-001'];
let totalChecked = 0;
let totalPassed = 0;
let hasError = false;

console.log('=== VERIFYING EVIDENCE FOR PILOT ARTICLES (GS-001, SAL-006, PRD-001) ===\n');

for (const id of pilotIds) {
  // Regex to extract evidence array for article
  const articleRegex = new RegExp(`id:\\s*['"]${id}['"][\\s\\S]*?evidence:\\s*\\[([\\s\\S]*?)\\]`);
  const match = content.match(articleRegex);
  if (!match) {
    console.error(`[ERROR] Article ${id} not found or missing evidence array`);
    hasError = true;
    continue;
  }

  const rawEvidence = match[1];
  const references = Array.from(rawEvidence.matchAll(/['"]([^'"]+)['"]/g), m => m[1]);
  console.log(`--- Article ${id} (${references.length} evidence references) ---`);

  for (const ref of references) {
    totalChecked++;
    const [relPath, lineStr] = ref.split(':');
    const lineNum = parseInt(lineStr, 10);
    const fullPath = resolve(root, relPath);

    if (!existsSync(fullPath)) {
      console.error(`  [FAIL] File does not exist: ${relPath} (in ${ref})`);
      hasError = true;
      continue;
    }

    const fileContent = readFileSync(fullPath, 'utf8');
    const lines = fileContent.split(/\r?\n/);
    if (lineNum < 1 || lineNum > lines.length) {
      console.error(`  [FAIL] Line ${lineNum} out of range (1..${lines.length}) in ${relPath}`);
      hasError = true;
      continue;
    }

    const lineText = lines[lineNum - 1].trim();
    totalPassed++;
    console.log(`  [PASS] ${ref} -> "${lineText.slice(0, 70)}"`);
  }
  console.log('');
}

console.log(`Summary: ${totalPassed}/${totalChecked} evidence references verified.`);
if (hasError) {
  console.error('\nVerification FAILED: Some references are missing or out of range.');
  process.exit(1);
} else {
  console.log('\nVerification PASSED: All evidence references exist and point to valid lines.');
}
