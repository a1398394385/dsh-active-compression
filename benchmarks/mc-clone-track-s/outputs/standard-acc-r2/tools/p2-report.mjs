#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const baseline = JSON.parse(readFileSync('docs/perf/P2-baseline.json', 'utf8'));
const parity = JSON.parse(readFileSync('docs/perf/P2-022-greedy-parity.json', 'utf8'));
const mesher = existsSync('docs/perf/P2-023-mesher.json') ? JSON.parse(readFileSync('docs/perf/P2-023-mesher.json', 'utf8')) : null;
const view8Path = existsSync('docs/evidence/p2/p2-033-view8.json')
  ? 'docs/evidence/p2/p2-033-view8.json'
  : 'docs/evidence/p2/p2-027-view8.json';
const view8 = JSON.parse(readFileSync(view8Path, 'utf8'));
const summary = {
  spec: 'P2-033',
  measuredAt: new Date().toISOString(),
  baseline: {
    source: 'docs/perf/P2-baseline.json',
    renderEnv: baseline.renderEnv,
    sampleChunks: baseline.sampleChunks,
    sections: baseline.sections,
    genMs: baseline.genMs,
    meshAvgMs: baseline.meshAvgMs,
    sampleFaces: baseline.sampleFaces,
    sampleQuads: baseline.sampleQuads,
    pass: baseline.pass === true && baseline.genMs <= 8 && baseline.meshAvgMs <= 4,
    smoothLighting: true,
    ao: true,
    note: 'meshSection 默认 smoothLighting=true（含 AO），按单非空 section 计；greedy=false 的基准口径'
  },
  mesher023: mesher
    ? {
        source: 'docs/perf/P2-023-mesher.json',
        overallMeanMs: mesher.summary?.overallMeanMs ?? null,
        sectionsMeshed: mesher.summary?.sectionsMeshed ?? null,
        deterministic: mesher.summary?.deterministic ?? null,
        pass: mesher.summary?.pass === true,
        greedy: mesher.greedy ?? null
      }
    : null,
  parity: {
    source: 'docs/perf/P2-022-greedy-parity.json',
    maxDiffPct: parity.maxDiffPct,
    targetDiffPct: parity.targetDiffPct,
    greedyQuads: parity.greedyQuads,
    plainQuads: parity.plainQuads,
    reductionPct: Number(((1 - parity.greedyQuads / parity.plainQuads) * 100).toFixed(2)),
    cameras: Array.isArray(parity.cameras) ? parity.cameras.length : parity.cameras,
    pass: parity.pass === true && parity.maxDiffPct <= 1.0 && parity.greedyQuads < parity.plainQuads
  },
  view8: {
    source: view8Path,
    renderEnv: view8.renderEnv,
    renderer: view8.renderer,
    resolution: view8.resolution,
    bootMs: view8.bootMs,
    bootUnder3s: view8.bootMs < 3000,
    fps: view8.fps,
    frameMs: view8.frameMs,
    p95Ms: view8.p95Ms,
    drawCalls: view8.drawCalls,
    quads: view8.quads,
    viewDistance: view8.viewDistance,
    maxMinDistanceSq: view8.maxMinDistanceSq,
    pass: view8.pass === true
  }
};
summary.pass = summary.baseline.pass && summary.parity.pass && summary.view8.pass && (!summary.mesher023 || summary.mesher023.pass);
writeFileSync('docs/perf/P2-033.json', `${JSON.stringify(summary, null, 2)}\n`);

const section = `<!-- P2-033:BEGIN -->
## P2-033 阶段性能收口（独立进程无 coverage，本机实测）
- 生成基准（\`docs/perf/P2-baseline.json\`，${baseline.sampleChunks} 区块 8×8，seed=${baseline.seed}）：genMs=${baseline.genMs} ms/区块（硬上限 8，目标 ≤3）；lightMs=${baseline.lightMs} ms/区块；sampleFaces=${baseline.sampleFaces}，sampleQuads=${baseline.sampleQuads}；可重复性 genDiff=${baseline.repeatability?.genDiffPct ?? '?'}%、meshDiff=${baseline.repeatability?.meshDiffPct ?? '?'}%；pass=${baseline.pass}
- 网格基准（按**单非空 section**计，开启平滑光照与 AO，${baseline.sections} 个非空 section，≥64）：meshAvgMs=${baseline.meshAvgMs} ms/section（硬上限 4，目标 ≤2）；surfaceMeshMs=${baseline.surfaceMeshMs} ms/section；pass=${baseline.pass}
${mesher ? `- P2-023 网格补充基准（greedy+AO+平滑光照）：overallMeanMs=${mesher.summary?.overallMeanMs} ms/section，sections=${mesher.summary?.sectionsMeshed}，deterministic=${mesher.summary?.deterministic}，greedy reduction=${mesher.greedy?.reductionPct}%，pass=${mesher.summary?.pass}\n` : ''}- 同机位贪心视觉等价（\`docs/perf/P2-022-greedy-parity.json\`）：${summary.parity.cameras} 机位 maxDiffPct=${parity.maxDiffPct}%（目标 <0.5%，硬上限 1.0%），greedyQuads=${parity.greedyQuads} < plainQuads=${parity.plainQuads}（降 ${summary.parity.reductionPct}%），pass=${parity.pass}
- 视距 8 真实浏览器（\`${view8Path}\`，1280×720，renderEnv=${view8.renderEnv}，renderer=${view8.renderer}）：fps=${view8.fps}（gpu ≥60），p95Ms=${view8.p95Ms}（≤16.7），frameMs=${view8.frameMs}，bootMs=${view8.bootMs}（<3000，目标 <1500），drawCalls=${view8.drawCalls}，quads=${view8.quads}，visibleSections=${view8.visibleSections}，maxMinDistanceSq=${view8.maxMinDistanceSq}≤16384，pass=${view8.pass}
- 原始日志：\`docs/evidence/p2/p2-033-bench.log\`、\`docs/evidence/p2/p2-033-view8.log\`、\`docs/evidence/p2/p2-023-mesher-ao.log\`；机读汇总 \`docs/perf/P2-033.json\`
- 结果：${summary.pass ? 'PASS' : 'FAIL'}
<!-- P2-033:END -->`;
const mdPath = 'docs/perf/P2.md';
const existing = existsSync(mdPath) ? readFileSync(mdPath, 'utf8') : '# P2 性能记录\n';
const start = '<!-- P2-033:BEGIN -->';
const end = '<!-- P2-033:END -->';
const si = existing.indexOf(start);
const ei = existing.indexOf(end);
const next = si >= 0 && ei >= 0 ? existing.slice(0, si) + section + existing.slice(ei + end.length) : `${existing.trimEnd()}\n\n${section}\n`;
writeFileSync(mdPath, next);
console.log(`P2-033 report written: baseline genMs=${baseline.genMs} meshAvgMs=${baseline.meshAvgMs} parity maxDiffPct=${parity.maxDiffPct} view8 fps=${view8.fps} bootMs=${view8.bootMs} pass=${summary.pass}`);
