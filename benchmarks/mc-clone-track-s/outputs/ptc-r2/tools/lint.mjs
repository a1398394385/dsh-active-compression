#!/usr/bin/env node
// 零依赖静态检查器：依赖方向、DOM/GL 边界、Math.random 禁用、硬编码世界高度与包级环检测。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = resolve(process.cwd());
const PACKAGES = ['math', 'core', 'world', 'entity', 'physics', 'render', 'ui', 'audio', 'persist', 'net'];
const LOGIC_PACKAGES = new Set(['math', 'core', 'world', 'entity', 'physics', 'persist', 'net', 'audio']);
const ALLOWED_DEPS = {
  math: [],
  core: ['math'],
  world: ['core', 'math'],
  entity: ['world', 'core', 'math'],
  physics: ['world', 'core', 'math'],
  render: ['world', 'core', 'math'],
  ui: ['entity', 'world', 'core', 'math'],
  persist: ['world', 'core', 'math'],
  audio: ['core', 'math'],
  net: ['world', 'core', 'math'],
};
const DOM_GL_BLACKLIST = [
  'document.',
  'window.',
  'HTMLCanvasElement',
  'WebGL2RenderingContext',
  'requestAnimationFrame',
  'localStorage',
  '@mc/render',
  '@mc/ui',
];
const DOM_GL_TOKEN_CHECK = DOM_GL_BLACKLIST.filter((token) => !token.startsWith('@mc/'));
const HARDCODED_WORLD_HEIGHT_RE = /(?<![\w.])(?:384|-64|320)(?![\w.])/g;
const MATH_RANDOM_RE = /Math\.random\s*\(/g;

function walkTs(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === '.git' || name === 'coverage') continue;
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) walkTs(full, out);
    else if (/\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

function stripComments(code) {
  let out = '';
  let i = 0;
  let quote = null;
  while (i < code.length) {
    const ch = code[i];
    const next = code[i + 1];
    if (quote) {
      out += ch;
      if (ch === '\\') { out += next ?? ''; i += 2; continue; }
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '/' && next === '/') { while (i < code.length && code[i] !== '\n') i++; continue; }
    if (ch === '/' && next === '*') { i += 2; while (i < code.length && !(code[i] === '*' && code[i + 1] === '/')) i++; i += 2; continue; }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    out += ch;
    i++;
  }
  return out;
}

function findMcImports(code) {
  const result = [];
  const re = /(?:from\s*|import\s*\(\s*)['"](@mc\/[a-z0-9_-]+)['"]/g;
  let match;
  while ((match = re.exec(code)) !== null) result.push(match[1]);
  return result;
}

function packageOf(relPath) {
  const match = /^packages\/([^/]+)\//.exec(relPath.replace(/\\/g, '/'));
  return match ? match[1] : null;
}

function analyzeFile(relPath, rawContent, options = {}) {
  const violations = [];
  const code = stripComments(rawContent);
  const norm = relPath.replace(/\\/g, '/');
  const pkg = packageOf(norm);
  const isSrc = norm.includes('/src/');
  const isApps = norm.startsWith('apps/');
  const isConstants = norm.endsWith('packages/core/src/constants.ts');

  if (MATH_RANDOM_RE.test(code)) {
    MATH_RANDOM_RE.lastIndex = 0;
    violations.push({ type: '确定性违规', message: `${norm}: 禁止使用 Math.random()，请使用注入的 seeded RNG` });
  }
  if (!isSrc) return violations;

  if (pkg) {
    const imports = findMcImports(code);
    for (const spec of imports) {
      const dep = spec.slice('@mc/'.length);
      const allowed = ALLOWED_DEPS[pkg] ?? [];
      if (!allowed.includes(dep)) {
        violations.push({ type: '依赖方向违规', message: `${norm}: 包 ${pkg} 不允许依赖 ${spec}` });
      }
    }
  }
  if (pkg && LOGIC_PACKAGES.has(pkg)) {
    for (const token of DOM_GL_TOKEN_CHECK) {
      if (code.includes(token)) {
        violations.push({ type: '边界违规', message: `${norm}: 逻辑包 ${pkg} 禁止使用 DOM/GL 标识符 "${token}"` });
      }
    }
  }
  if ((pkg || isApps) && !isConstants) {
    const matches = code.match(HARDCODED_WORLD_HEIGHT_RE);
    if (matches && matches.length > 0) {
      violations.push({ type: '常量违规', message: `${norm}: 硬编码世界高度常量 ${matches[0]}（必须从 @mc/core 导入）` });
    }
  }
  return violations;
}

function collectPackageGraph(files) {
  const graph = Object.fromEntries(PACKAGES.map((p) => [p, new Set()]));
  for (const { rel, raw } of files) {
    const pkg = packageOf(rel);
    if (!pkg || !rel.replace(/\\/g, '/').includes('/src/')) continue;
    for (const spec of findMcImports(stripComments(raw))) {
      const dep = spec.slice('@mc/'.length);
      if (graph[pkg] && dep !== pkg) graph[pkg].add(dep);
    }
  }
  return graph;
}

function findCycle(graph) {
  const state = new Map();
  const stack = [];
  let cycle = null;
  const visit = (node) => {
    if (cycle) return;
    if (state.get(node) === 1) {
      const start = stack.indexOf(node);
      cycle = [...stack.slice(start), node].join(' → ');
      return;
    }
    if (state.get(node) === 2) return;
    state.set(node, 1);
    stack.push(node);
    for (const dep of graph[node] ?? []) visit(dep);
    stack.pop();
    state.set(node, 2);
  };
  for (const node of PACKAGES) visit(node);
  return cycle;
}

function collectFiles() {
  const targets = [
    ...walkTs(join(ROOT, 'packages')),
    ...walkTs(join(ROOT, 'apps', 'game', 'src')),
    ...walkTs(join(ROOT, 'apps', 'tools', 'src')),
  ];
  const viteConfig = join(ROOT, 'apps', 'game', 'vite.config.ts');
  if (existsSync(viteConfig)) targets.push(viteConfig);
  return [...new Set(targets)].sort();
}

function runSelfTest() {
  const injected = analyzeFile(
    'packages/world/src/__selftest__.ts',
    'import { Renderer } from "@mc/render";\nexport const pick = () => Math.random();\n'
  );
  const hasDep = injected.some((v) => v.type === '依赖方向违规');
  const hasRandom = injected.some((v) => v.type === '确定性违规');
  if (hasDep && hasRandom && injected.length === 2) {
    console.log('自测通过：注入的 2 项违规均被捕获');
    return true;
  }
  console.error(`自测失败：捕获 ${injected.length} 项违规 (${injected.map((v) => v.type).join(', ')})`);
  return false;
}

const selfTest = process.argv.includes('--self-test');
if (selfTest && !runSelfTest()) process.exit(1);

const files = collectFiles();
const allViolations = [];
const records = [];
for (const full of files) {
  const rel = relative(ROOT, full).replace(/\\/g, '/');
  const raw = readFileSync(full, 'utf8');
  records.push({ rel, raw });
  allViolations.push(...analyzeFile(rel, raw));
}
const graph = collectPackageGraph(records);
const cycle = findCycle(graph);
if (cycle) allViolations.push({ type: '循环依赖违规', message: `检测到包级环依赖: ${cycle}` });

console.log(
  `规则面：依赖方向表 ${PACKAGES.length} 包 / DOM-GL 黑名单 ${DOM_GL_BLACKLIST.length} 项 [${DOM_GL_BLACKLIST.join(', ')}] / Math.random 禁用 / 环依赖 DFS`
);
console.log(`扫描源文件 ${files.length} 个`);
if (allViolations.length > 0) {
  for (const v of allViolations) console.log(`  x [${v.type}] ${v.message}`);
  console.error(`lint 失败：违规 ${allViolations.length} 项`);
  process.exit(1);
}
console.log('lint 通过：违规 0 项');
