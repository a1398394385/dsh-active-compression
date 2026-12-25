import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const pkg = (name: string): string => `${repoRoot}packages/${name}/src/index.ts`;

export default defineConfig({
  base: './',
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
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      input: {
        main: resolve(repoRoot, 'apps/game/index.html'),
        terrain: resolve(repoRoot, 'apps/game/terrain.html'),
      },
    },
  },
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
});