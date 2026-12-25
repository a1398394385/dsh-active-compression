#!/usr/bin/env node
/**
 * 零依赖边界检查器：依赖方向、逻辑包 DOM/GL 黑名单、Math.random 禁用、包级环依赖 DFS。
 * 用法：node tools/lint.mjs [--self-test]
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const selfTest = process.argv.includes('--self-test');

const PACKAGES = ['math', 'core', 'world', 'entity', 'physics', 'render', 'ui', 'audio', 'persist', 'net'];

const DEPENDENCY_DIRECTIONS = {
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

const LOGIC_PACKAGES = new Set(['math', 'core', 'world', 'entity', 'physics', 'persist', 'audio', 'net']);

const DOM_GL_BLACKLIST = [
  { label: 'document.', re: /\bdocument\./ },
  { label: 'window.', re: /\bwindow\./ },
  { label: 'HTMLCanvasElement', re: /\bHTMLCanvasElement\b/ },
  { label: 'WebGL2RenderingContext', re: /\bWebGL2RenderingContext\b/ },
  { label: 'requestAnimationFrame', re: /\brequestAnimationFrame\b/ },
  { label: 'localStorage', re: /\blocalStorage\b/ },
  { label: '@mc/render', re: /['"]@mc\/render['"]/ },
  { label: '@mc/ui', re: /['"]@mc\/ui['"]/ },
];

const MATH_RANDOM_RE = /\bMath\.random\s*\(/;
const IMPORT_RE = /(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"](@mc\/[a-z0-9_-]+)['"]/g;

function stripComments(text) {
  let result = '';
  let i = 0;
  let inLine = false;
  let inBlock = false;
  let quote = null;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (inLine) {
      if (ch === '\n') {
        inLine = false;
        result += ch;
      } else {
        result += ' ';
      }
      i++;
      continue;
    }
    if (inBlock) {
      if (ch === '*' && next === '/') {
        inBlock = false;
        result += '  ';
        i += 2;
      } else {
        result += ch === '\n' ? '\n' : ' ';
        i++;
      }
      continue;
    }
    if (quote) {
      result += ch;
      if (ch === '\\') {
        result += next ?? '';
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '/' && next === '/') {
      inLine = true;
      result += '  ';
      i += 2;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlock = true;
      result += '  ';
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    result += ch;
    i++;
  }
  return result;
}

function walkTs(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walkTs(p, out);
    else if (name.endsWith('.ts') || name.endsWith('.tsx')) out.push(p);
  }
  return out;
}

function collectFiles() {
  const files = [];
  for (const name of PACKAGES) files.push(...walkTs(join(ROOT, 'packages', name, 'src')));
  for (const app of ['game', 'tools']) files.push(...walkTs(join(ROOT, 'apps', app, 'src')));
  return files;
}

function packageOf(file) {
  const rel = relative(ROOT, file).replace(/\\/g, '/');
  const m = /^packages\/([a-z0-9_-]+)\/src\//.exec(rel);
  return m ? m[1] : null;
}

function runRules(fileList, filesContent) {
  const violations = [];
  const graph = new Map(PACKAGES.map((p) => [p, new Set()]));
  for (let idx = 0; idx < fileList.length; idx++) {
    const file = fileList[idx];
    const rel = typeof file === 'string' ? file : relative(ROOT, file).replace(/\\/g, '/');
    const pkg = packageOf(file);
    const code = stripComments(filesContent[idx]);
    const lines = code.split(/\r?\n/);

    const imports = [];
    for (const m of code.matchAll(IMPORT_RE)) imports.push(m[1]);

    for (const spec of imports) {
      const target = spec.slice('@mc/'.length);
      if (pkg && PACKAGES.includes(pkg)) {
        if (target !== pkg) graph.get(pkg).add(target);
        const allowed = DEPENDENCY_DIRECTIONS[pkg] ?? [];
        if (!allowed.includes(target)) {
          violations.push(`依赖方向违规: ${rel} 中 ${pkg} 导入 ${spec}（允许: ${allowed.join(', ') || '无'}）`);
        }
      }
    }

    if (pkg && LOGIC_PACKAGES.has(pkg)) {
      for (const rule of DOM_GL_BLACKLIST) {
        lines.forEach((line, lineIdx) => {
          if (rule.re.test(line)) {
            violations.push(`边界违规: ${rel}:${lineIdx + 1} 逻辑包 ${pkg} 禁止使用 ${rule.label}`);
          }
        });
      }
    }

    lines.forEach((line, lineIdx) => {
      if (MATH_RANDOM_RE.test(line)) {
        violations.push(`确定性违规: ${rel}:${lineIdx + 1} 禁止使用 Math.random`);
      }
    });
  }

  const visiting = new Set();
  const visited = new Set();
  const stack = [];
  function dfs(node) {
    if (visited.has(node)) return;
    if (visiting.has(node)) {
      const start = stack.indexOf(node);
      violations.push(`环依赖违规: ${[...stack.slice(start), node].join(' -> ')}`);
      return;
    }
    visiting.add(node);
    stack.push(node);
    for (const next of graph.get(node) ?? []) dfs(next);
    stack.pop();
    visiting.delete(node);
    visited.add(node);
  }
  for (const p of PACKAGES) dfs(p);
  return { violations, graph };
}

const RULE_SUMMARY = {
  directionPackages: PACKAGES.length,
  directionEdges: Object.values(DEPENDENCY_DIRECTIONS).reduce((sum, list) => sum + list.length, 0),
  blacklistSize: DOM_GL_BLACKLIST.length,
};

if (selfTest) {
  const fakeFiles = [
    join(ROOT, 'packages', 'world', 'src', '__lint_selftest__.ts'),
    join(ROOT, 'packages', 'core', 'src', '__lint_selftest__.ts'),
  ];
  const fakeContents = [
    'import { Renderer } from "@mc/render";\nexport const r = Renderer;\n',
    'export const r = Math.random();\n',
  ];
  const { violations } = runRules(fakeFiles, fakeContents);
  const hasDirection = violations.some((v) => v.includes('依赖方向违规'));
  const hasRandom = violations.some((v) => v.includes('Math.random'));
  if (violations.length >= 2 && hasDirection && hasRandom) {
    console.log(`自测通过：注入的 2 项违规均被捕获（共检出 ${violations.length} 项）`);
    process.exit(0);
  }
  console.error('自测失败：注入违规未被完整捕获');
  for (const v of violations) console.error('  x ' + v);
  process.exit(1);
}

const files = collectFiles();
const contents = files.map((file) => readFileSync(file, 'utf8'));
const { violations } = runRules(files, contents);

console.log(`依赖方向表: ${RULE_SUMMARY.directionPackages} 个包 / ${RULE_SUMMARY.directionEdges} 条允许边`);
console.log(`逻辑包 DOM/GL 黑名单: ${RULE_SUMMARY.blacklistSize} 项（document. / window. / HTMLCanvasElement / WebGL2RenderingContext / requestAnimationFrame / localStorage / @mc/render / @mc/ui）`);
console.log('Math.random 禁用: 已启用');
console.log('包级环依赖 DFS: 已启用');
console.log(`扫描源文件: ${files.length} 个`);

if (violations.length > 0) {
  for (const v of violations) console.error('  x ' + v);
  console.error(`违规: ${violations.length} 项`);
  process.exit(1);
}
console.log(`违规: 0 项（覆盖源文件 ${files.length} 个）`);
process.exit(0);
