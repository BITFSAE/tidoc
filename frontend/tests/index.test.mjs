import fs from 'node:fs';
import path from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer, fetchModule, moduleRunnerTransform } from 'vite';
import { ModuleRunner } from 'vite/module-runner';
import { setupDomEnvironment } from './support/domEnv.mjs';

const testsDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(testsDir, '..');

setupDomEnvironment();

const server = await createServer({
  configFile: path.resolve(rootDir, 'vite.test.config.ts'),
});

const env = server.environments.client;
const runner = new ModuleRunner({
  root: rootDir,
  hmr: false,
  transport: {
    async invoke(payload) {
      if (payload.type === 'custom' && payload.event === 'vite:invoke') {
        const { name, data } = payload.data;
        if (name === 'fetchModule') {
          const [url, importer, opts] = data;
          if (typeof url === 'string') {
            const cleanUrl = url.replace(/^\/@id\//, '');
            if (cleanUrl.startsWith('node:')) {
              return { result: { externalize: cleanUrl, type: 'builtin' } };
            }
          }
          const res = await fetchModule(env, url, importer, opts);
          if ('code' in res) {
            const transformed = await moduleRunnerTransform(res.code, null, res.url, res.code);
            return { result: { ...res, code: transformed.code } };
          }
          return { result: res };
        }
      }
      return { result: null };
    },
  },
});

const runBench = process.argv.includes('--bench');
const targetSuffix = runBench ? '.bench.ts' : '.test.ts';

const testFiles = fs
  .readdirSync(testsDir)
  .filter((name) => name.endsWith(targetSuffix))
  .sort();

for (const file of testFiles) {
  await runner.import(`/tests/${file}`);
}

after(async () => {
  await runner.close();
  await server.close();
});
