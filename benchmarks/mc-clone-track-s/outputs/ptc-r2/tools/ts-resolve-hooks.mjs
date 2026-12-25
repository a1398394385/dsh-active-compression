import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
export async function resolve(specifier, context, nextResolve) {
  try { return await nextResolve(specifier, context); } catch (error) {
    if ((specifier.startsWith('./') || specifier.startsWith('../') || specifier.startsWith('/')) && context.parentURL) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [new URL(base.href + '.ts'), new URL(base.href + '/index.ts')]) {
        if (existsSync(fileURLToPath(candidate))) return { url: candidate.href, shortCircuit: true };
      }
    }
    throw error;
  }
}
