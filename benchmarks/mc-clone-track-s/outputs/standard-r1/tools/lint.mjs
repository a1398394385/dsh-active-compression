#!/usr/bin/env node
// 零依赖依赖边界、确定性与常量硬编码检查器（替代 eslint/madge，见 ADR-0004）。
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");

export const PACKAGE_DIRS = [
  "math",
  "core",
  "world",
  "entity",
  "physics",
  "render",
  "ui",
  "audio",
  "persist",
  "net",
];

export const DEP_DIRECTION = {
  math: [],
  core: ["math"],
  world: ["core", "math"],
  entity: ["world", "core", "math"],
  physics: ["world", "core", "math"],
  render: ["world", "core", "math"],
  ui: ["entity", "world", "core", "math"],
  persist: ["world", "core", "math"],
  audio: ["core", "math"],
  net: ["world", "core", "math"],
};

export const BROWSER_ALLOWED = new Set(["render", "ui"]);
export const DOM_GL_BLACKLIST = [
  "document.",
  "window.",
  "HTMLCanvasElement",
  "WebGL2RenderingContext",
  "requestAnimationFrame",
  "localStorage",
  "@mc/render",
  "@mc/ui",
];
const KNOWN_PACKAGES = new Set(PACKAGE_DIRS);
const SOURCE_EXT = /\.(ts|tsx|js|mjs)$/;
const TEST_PATH = /[\\/](test|tests)[\\/]|\.test\./;
const RANDOM_PATTERN = /\bMath\.random\s*\(/;

function stripComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist" || name === ".git") continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (SOURCE_EXT.test(name)) out.push(p);
  }
  return out;
}

function collectRealFiles(root) {
  const files = [];
  for (const pkg of PACKAGE_DIRS) {
    for (const f of walk(join(root, "packages", pkg, "src"))) {
      files.push({
        path: relative(root, f).split(sep).join("/"),
        abs: f,
        content: readFileSync(f, "utf8"),
        scope: "package",
        pkg,
      });
    }
  }
  for (const app of ["game", "tools"]) {
    for (const f of walk(join(root, "apps", app, "src"))) {
      files.push({
        path: relative(root, f).split(sep).join("/"),
        abs: f,
        content: readFileSync(f, "utf8"),
        scope: "app",
        app,
      });
    }
  }
  for (const f of walk(join(root, "tools"))) {
    files.push({
      path: relative(root, f).split(sep).join("/"),
      abs: f,
      content: readFileSync(f, "utf8"),
      scope: "tool",
    });
  }
  const rootConfig = join(root, "vitest.config.ts");
  if (existsSync(rootConfig)) {
    files.push({
      path: "vitest.config.ts",
      abs: rootConfig,
      content: readFileSync(rootConfig, "utf8"),
      scope: "tool",
    });
  }
  return files;
}

function extractImports(code) {
  const specs = [];
  const patterns = [
    /(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?["']([^"']+)["']/g,
    /import\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const re of patterns) {
    for (const m of code.matchAll(re)) specs.push(m[1]);
  }
  return specs;
}

export function lintFiles(files) {
  const violations = [];
  const add = (file, rule, message) => violations.push({ file: file.path, rule, message });
  const graph = Object.fromEntries(PACKAGE_DIRS.map((p) => [p, new Set()]));
  const packageFiles = files.filter((f) => f.scope === "package");

  for (const file of files) {
    if (file.scope === "tool" || file.scope === "config") continue;
    const code = stripComments(file.content);
    const imports = extractImports(code);
    for (const spec of imports) {
      if (spec.startsWith("@mc/")) {
        const target = spec.slice(4).split("/")[0];
        if (!KNOWN_PACKAGES.has(target)) {
          add(file, "未解析导入", `未解析导入 ${spec}`);
          continue;
        }
        if (file.scope === "package") {
          graph[file.pkg].add(target);
          if (!DEP_DIRECTION[file.pkg].includes(target)) {
            add(
              file,
              "依赖方向违规",
              `依赖方向违规: ${file.pkg} -> @mc/${target}（允许: ${DEP_DIRECTION[file.pkg].join(", ") || "无"}）`,
            );
          }
        }
      } else if (spec.startsWith(".")) {
        if (file.scope === "package") {
          const base = join(dirname(file.abs), spec);
          const pkgRoot = join(ROOT, "packages", file.pkg, "src");
          const rel = relative(pkgRoot, resolve(base));
          if (rel.startsWith("..") || rel === "") {
            if (spec.includes("../..")) {
              add(file, "相对路径越界", `相对路径越界: ${spec}（跨包导入必须使用 @mc/* 包名）`);
            }
          }
        } else if (spec.includes("../..")) {
          add(file, "相对路径越界", `相对路径越界: ${spec}`);
        }
      }
    }

    if (RANDOM_PATTERN.test(code)) {
      add(file, "确定性违规", "确定性违规: 禁止使用 Math.random()，请注入 seeded RNG");
    }

    if (file.scope === "package" && !BROWSER_ALLOWED.has(file.pkg)) {
      for (const token of DOM_GL_BLACKLIST) {
        if (code.includes(token)) {
          add(file, "边界违规", `边界违规: 逻辑包 ${file.pkg} 不得出现 ${token}`);
        }
      }
    }

    const isConstants = file.path.endsWith("packages/core/src/constants.ts");
    if (!isConstants && !TEST_PATH.test(file.path)) {
      const lines = code.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const ln = lines[i];
        if (/(?<![\w.$])-?\b(?:384|320|-64)\b/.test(ln)) {
          add(file, "常量硬编码违规", `常量硬编码违规: 第 ${i + 1} 行出现世界尺度字面量，请从 @mc/core 引用常量`);
        }
      }
    }
  }

  const color = {};
  for (const p of PACKAGE_DIRS) color[p] = 0;
  const dfs = (node, stack) => {
    color[node] = 1;
    stack.push(node);
    for (const next of [...graph[node]].sort()) {
      if (color[next] === 1) {
        const idx = stack.indexOf(next);
        const cycle = [...stack.slice(idx), next].join(" -> ");
        violations.push({ file: `@mc/${next}`, rule: "循环依赖", message: `循环依赖: ${cycle}` });
      } else if (color[next] === 0) {
        dfs(next, stack);
      }
    }
    stack.pop();
    color[node] = 2;
  };
  for (const p of PACKAGE_DIRS) if (color[p] === 0) dfs(p, []);

  return {
    violations,
    scanned: files.length,
    packageFiles: packageFiles.length,
    depsCovered: Object.keys(DEP_DIRECTION).length,
    graphEdges: PACKAGE_DIRS.reduce((n, p) => n + graph[p].size, 0),
  };
}

function runSelfTest() {
  const injected = [
    {
      path: "packages/world/src/__selftest__.ts",
      scope: "package",
      pkg: "world",
      content: 'import { Renderer } from "@mc/render";\nexport const injected = Renderer;\n',
    },
    {
      path: "packages/core/src/__selftest__.ts",
      scope: "package",
      pkg: "core",
      content: "export const injected = () => Math.random();\n",
    },
  ];
  const result = lintFiles(injected);
  const caught = result.violations.length >= 2 &&
    result.violations.some((v) => v.rule === "依赖方向违规") &&
    result.violations.some((v) => v.rule === "确定性违规");
  if (!caught) {
    console.error("自测失败：注入的违规未被捕获");
    process.exit(1);
  }
  console.log("自测通过：注入的 2 项违规均被捕获");
}

const selfTest = process.argv.includes("--self-test");
if (selfTest) {
  runSelfTest();
  process.exit(0);
}

const files = collectRealFiles(ROOT);
const result = lintFiles(files);
console.log(
  `扫描源文件: ${result.scanned} 个（packages/apps 源码 ${result.packageFiles} 个，含 tools/配置）；依赖方向表覆盖 ${result.depsCovered} 个包，${result.graphEdges} 条实际跨包依赖边`,
);
if (result.violations.length > 0) {
  for (const v of result.violations) {
    console.error(`✗ ${v.file}: [${v.rule}] ${v.message}`);
  }
  console.error(`Lint 失败：${result.violations.length} 项违规`);
  process.exit(1);
}
console.log(`✓ Lint 通过：0 违规（违规 0 项），扫描文件 ${result.scanned} 个`);
