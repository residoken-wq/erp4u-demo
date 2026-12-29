import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
export const FRONTEND_ROOT = resolve(__dirname, '..');

const VALUE_TAKING_FLAGS = new Set([
  '--test-name-pattern',
  '--test-skip-pattern',
  '--test-reporter',
  '--test-reporter-destination',
  '--test-shard',
  '--test-concurrency',
  '--test-timeout',
]);

function toPosixPath(p) {
  return p.replace(/\\/g, '/');
}

export function readNodeTestFiles(rootDir = FRONTEND_ROOT) {
  const pkgPath = resolve(rootDir, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  if (!Array.isArray(pkg.nodeTestFiles) || pkg.nodeTestFiles.length === 0) {
    throw new Error('frontend/package.json must define a non-empty "nodeTestFiles" array.');
  }
  for (const entry of pkg.nodeTestFiles) {
    if (typeof entry !== 'string' || entry.trim() === '') {
      throw new Error('Every entry in "nodeTestFiles" must be a non-empty string.');
    }
  }
  return pkg.nodeTestFiles;
}

export function collectSrcTestFiles(srcDir, rootDir = FRONTEND_ROOT) {
  const found = [];
  if (!existsSync(srcDir)) {
    return found;
  }

  function walk(dir) {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = resolve(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
        found.push(toPosixPath(relative(rootDir, fullPath)));
      }
    }
  }

  walk(srcDir);
  found.sort();
  return found;
}

export function validateNodeTestFiles(rootDir = FRONTEND_ROOT, registeredFiles = readNodeTestFiles(rootDir)) {
  const seen = new Set();
  const duplicateFiles = [];
  const missingFiles = [];

  for (const rawFile of registeredFiles) {
    const normalized = toPosixPath(rawFile);
    if (seen.has(normalized)) {
      duplicateFiles.push(normalized);
    }
    seen.add(normalized);

    const absPath = resolve(rootDir, normalized);
    if (!existsSync(absPath) || !statSync(absPath).isFile()) {
      missingFiles.push(normalized);
    }
  }

  const srcTestFiles = collectSrcTestFiles(resolve(rootDir, 'src'), rootDir);
  const unregisteredFiles = srcTestFiles.filter((file) => !seen.has(file));

  return {
    ok: duplicateFiles.length === 0 && missingFiles.length === 0 && unregisteredFiles.length === 0,
    duplicateFiles,
    missingFiles,
    unregisteredFiles,
  };
}

export function parseRunnerArgs(rawArgs, registeredFiles, rootDir = FRONTEND_ROOT) {
  let checkOnly = false;
  const flagArgs = [];
  const filterArgs = [];

  for (let i = 0; i < rawArgs.length; i += 1) {
    const arg = rawArgs[i];
    if (arg === '--check') {
      checkOnly = true;
      continue;
    }
    if (arg === '--') {
      continue;
    }
    if (arg.startsWith('-')) {
      flagArgs.push(arg);
      if (VALUE_TAKING_FLAGS.has(arg) && i + 1 < rawArgs.length) {
        i += 1;
        flagArgs.push(rawArgs[i]);
      }
      continue;
    }
    filterArgs.push(arg);
  }

  if (filterArgs.length === 0) {
    return {
      checkOnly,
      hasFilters: false,
      flagArgs,
      selectedFiles: registeredFiles,
    };
  }

  const registeredSet = new Set(registeredFiles.map(toPosixPath));
  const selected = [];
  const selectedSet = new Set();

  const addFile = (file) => {
    const norm = toPosixPath(file);
    if (!selectedSet.has(norm)) {
      selectedSet.add(norm);
      selected.push(norm);
    }
  };

  for (const rawFilter of filterArgs) {
    const normFilter = toPosixPath(rawFilter).replace(/^\.\//, '').replace(/^frontend\//, '');
    const absCandidate = resolve(rootDir, normFilter);
    if (registeredSet.has(normFilter) || (existsSync(absCandidate) && statSync(absCandidate).isFile())) {
      addFile(normFilter);
      continue;
    }

    const partialMatches = registeredFiles.filter((file) => toPosixPath(file).includes(normFilter));
    if (partialMatches.length === 0) {
      throw new Error(`No registered or existing test file matches filter "${rawFilter}".`);
    }
    for (const match of partialMatches) {
      addFile(match);
    }
  }

  return {
    checkOnly,
    hasFilters: true,
    flagArgs,
    selectedFiles: selected,
  };
}

export async function runNodeTests({
  rootDir = FRONTEND_ROOT,
  rawArgs = process.argv.slice(2),
  spawnFn = spawn,
  execPath = process.execPath,
} = {}) {
  const registeredFiles = readNodeTestFiles(rootDir);
  const { checkOnly, hasFilters, flagArgs, selectedFiles } = parseRunnerArgs(rawArgs, registeredFiles, rootDir);

  if (!hasFilters || checkOnly) {
    const validation = validateNodeTestFiles(rootDir, registeredFiles);
    if (!validation.ok) {
      if (validation.duplicateFiles.length > 0) {
        console.error('Duplicate entries in package.json "nodeTestFiles":');
        for (const file of validation.duplicateFiles) {
          console.error(`  - ${file}`);
        }
      }
      if (validation.missingFiles.length > 0) {
        console.error('Missing files listed in package.json "nodeTestFiles":');
        for (const file of validation.missingFiles) {
          console.error(`  - ${file}`);
        }
      }
      if (validation.unregisteredFiles.length > 0) {
        console.error('Unregistered *.test.ts files in src/ (add them to package.json "nodeTestFiles"):');
        for (const file of validation.unregisteredFiles) {
          console.error(`  - ${file}`);
        }
      }
      return 1;
    }

    if (checkOnly) {
      console.log(`OK: ${registeredFiles.length} frontend test files verified.`);
      return 0;
    }
  }

  const nodeArgs = ['--experimental-transform-types', '--test', ...flagArgs, ...selectedFiles];

  return new Promise((resolveExit) => {
    const child = spawnFn(execPath, nodeArgs, {
      stdio: 'inherit',
      cwd: rootDir,
    });

    child.on('error', (error) => {
      console.error('Failed to start frontend test runner:', error);
      resolveExit(1);
    });

    child.on('exit', (code, signal) => {
      if (typeof code === 'number') {
        resolveExit(code);
        return;
      }
      if (signal) {
        console.error(`Frontend test runner terminated by signal ${signal}`);
      }
      resolveExit(1);
    });
  });
}

function isDirectEntry() {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url;
  } catch {
    return pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
  }
}

if (isDirectEntry()) {
  runNodeTests()
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
