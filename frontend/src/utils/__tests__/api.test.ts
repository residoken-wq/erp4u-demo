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

async function loadApiModule() {
  const externalPkgs = new Set(['axios']);
  const antdStub = `export const message = { error: () => {}, warning: () => {} };`;

  const stubPlugin: esbuild.Plugin = {
    name: 'api-test-stubs',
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
    entryPoints: [path.join(frontendSrcDir, 'utils', 'api.ts')],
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
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

test('isRequestTimeoutError nhận diện đúng lỗi timeout đã được interceptor báo', async () => {
  const { isRequestTimeoutError } = await loadApiModule();

  assert.equal(isRequestTimeoutError({ code: 'ECONNABORTED' }), true);
  assert.equal(isRequestTimeoutError({ code: 'ETIMEDOUT' }), true);
});

test('isRequestTimeoutError trả false với 500, 403, lỗi mạng và lỗi khác', async () => {
  const { isRequestTimeoutError } = await loadApiModule();

  assert.equal(isRequestTimeoutError({ response: { status: 500 } }), false);
  assert.equal(isRequestTimeoutError({ code: 'ECONNABORTED', response: { status: 500 } }), false);
  assert.equal(isRequestTimeoutError({ response: { status: 403 } }), false);
  assert.equal(isRequestTimeoutError(new Error('Network Error')), false);
  assert.equal(isRequestTimeoutError({ code: 'ERR_NETWORK', message: 'Network Error' }), false);
  assert.equal(isRequestTimeoutError({ code: 'ERR_CANCELED' }), false);
  assert.equal(isRequestTimeoutError(null), false);
  assert.equal(isRequestTimeoutError(undefined), false);
});
