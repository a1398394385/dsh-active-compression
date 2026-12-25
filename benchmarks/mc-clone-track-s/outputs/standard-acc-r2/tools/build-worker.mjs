#!/usr/bin/env node
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');

export async function buildWorkerBundle(outfile = resolve(root, '.build/worker-gen.mjs')) {
  const require = createRequire(import.meta.url);
  const viteEntry = require.resolve('vite');
  const viteRequire = createRequire(viteEntry);
  const esbuild = viteRequire('esbuild');
  mkdirSync(resolve(root, '.build'), { recursive: true });
  await esbuild.build({
    entryPoints: [resolve(root, 'packages/world/src/gen/workerEntry.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    outfile,
    tsconfig: resolve(root, 'tsconfig.base.json'),
    logLevel: 'silent',
  });
  return outfile;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const outfile = await buildWorkerBundle();
  console.log(outfile);
}
