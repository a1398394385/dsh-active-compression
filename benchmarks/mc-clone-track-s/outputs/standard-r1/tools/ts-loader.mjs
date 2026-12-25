import { pathToFileURL, fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import path from "node:path";
const root = process.cwd();
const aliases = {
  "@mc/core": path.join(root, "packages/core/src/index.ts"),
  "@mc/math": path.join(root, "packages/math/src/index.ts"),
  "@mc/world": path.join(root, "packages/world/src/index.ts"),
};
export async function resolve(specifier, context, nextResolve) {
  if (aliases[specifier]) {
    return { url: pathToFileURL(aliases[specifier]).href, shortCircuit: true };
  }
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL) {
    const parentPath = fileURLToPath(context.parentURL);
    const base = path.resolve(path.dirname(parentPath), specifier);
    for (const candidate of [base, base + ".ts", path.join(base, "index.ts")]) {
      if (existsSync(candidate) && candidate.endsWith(".ts")) {
        return { url: pathToFileURL(candidate).href, shortCircuit: true };
      }
    }
  }
  return nextResolve(specifier, context);
}
