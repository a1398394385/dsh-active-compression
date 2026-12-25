# P1-008 噪声确定性与性能基准

- 基准：SimplexNoise.noise2，采样 200000 次（预热 50000 次）
- 实测：3.02ms / 200000 = 15.1ns/次（阈值 < 200ns）
- 环境：Node v26.15.1 / Apple M4
- 结论：PASS

复测命令：`pnpm exec vitest run packages/math/test/noise-perf.test.ts --maxWorkers=1`
