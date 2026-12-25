import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('.', import.meta.url));
const pkgAlias = (name: string): string => root + `packages/${name}/src/index.ts`;

export default defineConfig({
  resolve: {
    alias: {
      '@mc/math': pkgAlias('math'),
      '@mc/core': pkgAlias('core'),
      '@mc/world': pkgAlias('world'),
      '@mc/entity': pkgAlias('entity'),
      '@mc/physics': pkgAlias('physics'),
      '@mc/render': pkgAlias('render'),
      '@mc/ui': pkgAlias('ui'),
      '@mc/audio': pkgAlias('audio'),
      '@mc/persist': pkgAlias('persist'),
      '@mc/net': pkgAlias('net'),
    },
  },
  test: {
    environment: 'node',
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      reportsDirectory: './coverage',
      include: ['packages/*/src/**/*.ts'],
    },
  },
});
