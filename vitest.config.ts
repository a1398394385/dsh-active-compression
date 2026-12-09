import ts from 'typescript'
import { defineConfig } from 'vitest/config'

const decoratorSyntax = /^\s*@[A-Za-z_$][\w$]*/m
const vitestExecArgv = process.allowedNodeEnvironmentFlags.has('--webstorage') ? ['--no-webstorage'] : []

function standardDecoratorPlugin() {
  return {
    name: 'dsh-standard-decorators',
    enforce: 'pre' as const,
    transform(code: string, id: string) {
      const file = id.split('?', 1)[0]!
      if (!/\.[cm]?tsx?$/.test(file) || !decoratorSyntax.test(code)) return
      const result = ts.transpileModule(code, {
        fileName: file,
        compilerOptions: {
          target: ts.ScriptTarget.ES2024,
          module: ts.ModuleKind.ESNext,
          jsx: file.endsWith('x') ? ts.JsxEmit.ReactJSX : undefined,
          sourceMap: true,
        },
      })
      return {
        code: result.outputText.replace(/\n?\/\/# sourceMappingURL=.*$/u, '\n'),
        map: result.sourceMapText,
      }
    },
  }
}

export default defineConfig({
  plugins: [standardDecoratorPlugin()],
  test: {
    execArgv: vitestExecArgv,
    environment: 'node',
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          include: ['tests/**/*.spec.ts'],
          exclude: ['tests/**/*.client.spec.*'],
          environment: 'node',
        },
      },
      {
        extends: true,
        resolve: {
          alias: [
            {
              find: /^(@deepseek-ai\/dsh-(?!client-ui-primitives)[^/]+)\/client$/,
              replacement: '$1/src/client/index.ts',
            },
            {
              find: '@deepseek-ai/dsh-client-ui-primitives',
              replacement: new URL('./tests/ui-primitives-stub.tsx', import.meta.url).pathname,
            },
            {
              find: '@deepseek-ai/dsh-client-test-runtime',
              replacement: new URL('./tests/client-test-runtime-stub.ts', import.meta.url).pathname,
            },
            {
              find: 'dsh-active-compression/remote',
              replacement: new URL('./lib/typert.remote-client.js', import.meta.url).pathname,
            },
          ],
        },
        test: {
          name: 'client',
          include: ['tests/**/*.client.spec.tsx', 'tests/**/*.client.spec.ts'],
          environment: 'jsdom',
          server: {
            deps: {
              inline: [/@deepseek-ai[+/]dsh-/],
            },
          },
        },
      },
    ],
  },
})
