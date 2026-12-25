import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  ChunkGenerationPool,
  generateSequentialHashes,
  mergeChunkHashes,
} from "../packages/world/src/gen/pool.ts";

const seed = 12345;
const width = 16;
const height = 16;
const requests = [];
for (let cz = 0; cz < height; cz++) {
  for (let cx = 0; cx < width; cx++) requests.push({ cx, cz });
}

await generateSequentialHashes(seed, {}, requests.slice(0, 4));
const singleStart = performance.now();
const sequentialHashes = await generateSequentialHashes(seed, {}, requests);
const sequentialMs = performance.now() - singleStart;
const sequentialMerged = mergeChunkHashes(
  sequentialHashes.map((hash, i) => ({
    cx: requests[i].cx,
    cz: requests[i].cz,
    hash,
  })),
);

const pool = new ChunkGenerationPool({
  seed,
  workers: 8,
  mode: "threads",
  options: {},
});
const poolResult = await pool.generate(requests);
const speedup = sequentialMs / poolResult.elapsedMs;

const report = {
  seed,
  chunks: requests.length,
  workers: 8,
  sequentialMs: Number(sequentialMs.toFixed(2)),
  poolMs: Number(poolResult.elapsedMs.toFixed(2)),
  speedup: Number(speedup.toFixed(2)),
  maxConcurrency: poolResult.maxConcurrency,
  sequentialMergedHash: sequentialMerged,
  poolMergedHash: poolResult.mergedHash,
  hashMatch: sequentialMerged === poolResult.mergedHash,
};

const outPath = process.argv[2] ?? "docs/perf/P2.md";
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(
  outPath,
  `# P2 并行生成性能实测（P2-016）\n\n` +
    `- 运行环境：Node ${process.version}，本机无 \`--coverage\` 独立进程\n` +
    `- 种子：${report.seed}；区块数：${report.chunks}（${width}×${height}）；Worker 数：${report.workers}\n` +
    `- 单线程顺序耗时：${report.sequentialMs} ms\n` +
    `- Worker 池耗时：${report.poolMs} ms\n` +
    `- 实测加速比：${report.speedup}×（要求 ≥ 1.5×）\n` +
    `- 最大并发：${report.maxConcurrency}\n` +
    `- 合并结果哈希一致：${report.hashMatch}\n` +
    `- mergedHash：${report.poolMergedHash}\n` +
    `- sequentialMergedHash：${report.sequentialMergedHash}\n` +
    `- 复现命令：\`node --import ./tools/ts-register.mjs tools/bench-pool.mjs\`\n`,
);

console.log(JSON.stringify(report));
