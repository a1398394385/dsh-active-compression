import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const pkg = (name: string) =>
  fileURLToPath(new URL(`../../packages/${name}/src/index.ts`, import.meta.url));

export default defineConfig({
  root,
  base: "./",
  resolve: {
    alias: {
      "@mc/math": pkg("math"),
      "@mc/core": pkg("core"),
      "@mc/world": pkg("world"),
      "@mc/entity": pkg("entity"),
      "@mc/physics": pkg("physics"),
      "@mc/render": pkg("render"),
      "@mc/ui": pkg("ui"),
      "@mc/audio": pkg("audio"),
      "@mc/persist": pkg("persist"),
      "@mc/net": pkg("net"),
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
    target: "es2022",
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
  },
});

