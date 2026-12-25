import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const pkg = (name: string) => fileURLToPath(new URL(`./packages/${name}/src/index.ts`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@mc/math': pkg('math'),
      '@mc/core': pkg('core'),
      '@mc/world': pkg('world'),
      '@mc/entity': pkg('entity'),
      '@mc/physics': pkg('physics'),
      '@mc/render': pkg('render'),
      '@mc/ui': pkg('ui'),
      '@mc/audio': pkg('audio'),
      '@mc/persist': pkg('persist'),
      '@mc/net': pkg('net'),
    },
  },
  test: {
    pool: 'forks',
    maxWorkers: 1,
    fileParallelism: false,
    include: ['packages/*/test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      reportsDirectory: './coverage',
      include: ['packages/*/src/**/*.ts'],
    },
  },
});
