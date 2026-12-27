import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import * as esbuild from 'esbuild';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frontendSrcDir = path.resolve(__dirname, '../..');

async function loadPrivateFileModule() {
  const errorMessages: string[] = [];
  const externalPkgs = new Set(['axios']);

  const antdStub = `
    export const message = {
      error: (msg) => { globalThis.__privateFileErrors?.push(String(msg)); },
    };
  `;

  const stubPlugin: esbuild.Plugin = {
    name: 'private-file-test-stubs',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (externalPkgs.has(args.path)) {
          return { path: pathToFileURL(require.resolve(args.path)).href, external: true };
        }
        if (args.path === 'antd') {
          return { path: 'antd-stub', namespace: 'stub' };
        }
        return null;
      });
      build.onLoad({ filter: /^antd-stub$/, namespace: 'stub' }, () => ({
        contents: antdStub,
        loader: 'js',
        resolveDir: frontendSrcDir,
      }));
    },
  };

  const result = await esbuild.build({
    entryPoints: [path.join(frontendSrcDir, 'utils', 'privateFile.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    define: {
      'import.meta.env.DEV': 'false',
      'import.meta.env.VITE_API_URL': '"http://localhost:3000/api"',
    },
    plugins: [stubPlugin],
  });

  const code = result.outputFiles[0].text;
  (globalThis as any).__privateFileErrors = errorMessages;
  const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  return { mod, errorMessages };
}

test('isPrivateFileUrl and isSignedFileUrl classify URLs accurately', async () => {
  const { mod } = await loadPrivateFileModule();

  assert.equal(mod.isPrivateFileUrl('/api/files/erp_doc.pdf'), true);
  assert.equal(mod.isPrivateFileUrl('/api/files/tenant_a/erp_doc.pdf'), true);
  assert.equal(mod.isPrivateFileUrl('  /api/files/tenant_a/erp_doc.pdf  '), true);

  assert.equal(mod.isPrivateFileUrl('/api/files/s/tenant_a/erp_doc.pdf?exp=123&sig=abc'), false);
  assert.equal(mod.isPrivateFileUrl('/api/files/'), false);
  assert.equal(mod.isPrivateFileUrl('/uploads/erp_doc.pdf'), false);
  assert.equal(mod.isPrivateFileUrl('https://example.com/file.pdf'), false);
  assert.equal(mod.isPrivateFileUrl(''), false);
  assert.equal(mod.isPrivateFileUrl(null), false);

  assert.equal(mod.isSignedFileUrl('/api/files/s/erp_doc.pdf?exp=1&sig=a'), true);
  assert.equal(mod.isSignedFileUrl('/api/files/erp_doc.pdf'), false);
});

test('openFileUrl signs private URLs, opens blank tab before await, and sets signed href', async () => {
  const { mod } = await loadPrivateFileModule();
  mod.clearPrivateFileCache();

  const events: string[] = [];
  const popup = {
    opener: 'parent' as unknown,
    closed: false,
    location: { href: '' },
    close() {
      this.closed = true;
      events.push('popup.close');
    },
  };

  let signCallArgs: any = null;
  const href = await mod.openFileUrl('/api/files/tenant_a/erp_invoice.pdf', {
    apiUrl: 'http://localhost:3000/api',
    sessionScope: 'session-1',
    openWindow: (u: string, target: string, features?: string) => {
      events.push(`open:${u}:${target}:${features ?? ''}`);
      return popup as any;
    },
    apiPost: async (endpoint: string, body: { url: string }) => {
      events.push(`sign:${endpoint}`);
      signCallArgs = { endpoint, body };
      return {
        data: {
          url: '/api/files/s/tenant_a/erp_invoice.pdf?exp=9999999999&sig=deadbeef',
          exp: 9999999999,
        },
      };
    },
  });

  assert.equal(events[0], 'open::_blank:');
  assert.equal(events[1], 'sign:/files/sign');
  assert.deepEqual(signCallArgs, {
    endpoint: '/files/sign',
    body: { url: '/api/files/tenant_a/erp_invoice.pdf' },
  });
  assert.equal(popup.opener, null);
  assert.equal(popup.closed, false);
  assert.equal(
    popup.location.href,
    'http://localhost:3000/api/files/s/tenant_a/erp_invoice.pdf?exp=9999999999&sig=deadbeef',
  );
  assert.equal(href, popup.location.href);
});

test('openFileUrl closes blank tab and reports error when signing fails', async () => {
  const { mod, errorMessages } = await loadPrivateFileModule();
  mod.clearPrivateFileCache();

  const popup = {
    opener: 'parent' as unknown,
    closed: false,
    location: { href: '' },
    close() {
      this.closed = true;
    },
  };

  const result = await mod.openFileUrl('/api/files/tenant_a/missing.pdf', {
    apiUrl: 'http://localhost:3000/api',
    sessionScope: 'session-err',
    openWindow: () => popup as any,
    apiPost: async () => {
      throw new Error('403 Forbidden');
    },
  });

  assert.equal(result, '');
  assert.equal(popup.closed, true);
  assert.equal(popup.location.href, '');
  assert.equal(errorMessages.length, 1);
  assert.match(errorMessages[0], /Không thể/);
});

test('openFileUrl keeps non-private URLs direct without calling /files/sign', async () => {
  const { mod } = await loadPrivateFileModule();
  mod.clearPrivateFileCache();

  const opened: Array<[string | undefined, string | undefined, string | undefined]> = [];
  let signCalled = false;

  const uploadHref = await mod.openFileUrl('/uploads/legacy_doc.pdf', {
    apiUrl: 'http://localhost:3000/api',
    openWindow: (u: string, t: string, f?: string) => {
      opened.push([u, t, f]);
      return null;
    },
    apiPost: async () => {
      signCalled = true;
      return { data: { url: '' } };
    },
  });

  const externalHref = await mod.openFileUrl('https://example.com/doc#page=2', {
    apiUrl: 'http://localhost:3000/api',
    openWindow: (u: string, t: string, f?: string) => {
      opened.push([u, t, f]);
      return null;
    },
  });

  assert.equal(signCalled, false);
  assert.equal(uploadHref, 'http://localhost:3000/uploads/legacy_doc.pdf');
  assert.equal(externalHref, 'https://example.com/doc%23page=2');
  assert.deepEqual(opened, [
    ['http://localhost:3000/uploads/legacy_doc.pdf', '_blank', 'noopener,noreferrer'],
    ['https://example.com/doc%23page=2', '_blank', 'noopener,noreferrer'],
  ]);
});

test('resolveFileHref caches signed URLs in memory below TTL and refreshes after expiry', async () => {
  const { mod } = await loadPrivateFileModule();
  mod.clearPrivateFileCache();

  let nowMs = 1_000_000;
  let calls = 0;

  const deps = {
    apiUrl: '/api',
    sessionScope: 'session-cache',
    now: () => nowMs,
    apiPost: async () => {
      calls += 1;
      const expSec = Math.floor((nowMs + 15 * 60 * 1000) / 1000);
      return {
        data: {
          url: `/api/files/s/erp_logo.png?exp=${expSec}&sig=sig${calls}`,
          exp: expSec,
        },
      };
    },
  };

  // Concurrent calls deduplicate into a single sign request
  const [a, b] = await Promise.all([
    mod.resolveFileHref('/api/files/erp_logo.png', deps),
    mod.resolveFileHref('/api/files/erp_logo.png', deps),
  ]);
  assert.equal(calls, 1);
  assert.equal(a, b);
  assert.equal(mod.getCachedFileHref('/api/files/erp_logo.png', deps), a);

  // Advance 5 minutes (< 10 min safe cache cap) -> still cached
  nowMs += 5 * 60 * 1000;
  const c = await mod.resolveFileHref('/api/files/erp_logo.png', deps);
  assert.equal(calls, 1);
  assert.equal(c, a);

  // Advance past 10 min cap -> re-signs
  nowMs += 6 * 60 * 1000;
  assert.equal(mod.getCachedFileHref('/api/files/erp_logo.png', deps), '');
  const d = await mod.resolveFileHref('/api/files/erp_logo.png', deps);
  assert.equal(calls, 2);
  assert.notEqual(d, a);
});

test('normalizeSignedUrlsForStorage strips signature query params back to canonical /api/files/<key>', async () => {
  const { mod } = await loadPrivateFileModule();

  const html =
    '<p><img src="http://localhost:3000/api/files/s/tenant_a/erp_img.png?exp=123&sig=abc"><img src="/api/files/s/erp_root.jpg?exp=456&sig=def"><img src="/uploads/pub.png"></p>';
  assert.equal(
    mod.normalizeSignedUrlsForStorage(`<img src="/api/files/s/demo'01.png?exp=1&amp;sig=abc"><img src='/api/files/s/demo.png?exp=2&sig=a'>`),
    `<img src="/api/files/demo'01.png"><img src='/api/files/demo.png'>`,
  );
  const normalized = mod.normalizeSignedUrlsForStorage(html, 'http://localhost:3000/api');
  assert.equal(
    normalized,
    '<p><img src="/api/files/tenant_a/erp_img.png"><img src="/api/files/erp_root.jpg"><img src="/uploads/pub.png"></p>',
  );
});
