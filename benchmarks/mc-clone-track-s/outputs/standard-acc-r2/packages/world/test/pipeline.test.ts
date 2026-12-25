import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { CHUNK_STAGES, ChunkPipeline, EXECUTION_STAGES, type ChunkStage } from '../src/gen/pipeline';
import { WorldGenerator } from '../src/gen/generator';

function fullPipeline(log: ChunkStage[]): ChunkPipeline<{ count: number }> {
  const pipeline = new ChunkPipeline<{ count: number }>();
  for (const stage of EXECUTION_STAGES) {
    pipeline.register(stage, () => {
      log.push(stage);
    });
  }
  return pipeline;
}

describe('P2-015 生成流水线：12 阶段状态机 + 阶段间不变量', () => {
  it('12 阶段固定顺序常量完整且规范', () => {
    expect([...CHUNK_STAGES]).toEqual([
      'EMPTY',
      'STRUCTURE_STARTS',
      'STRUCTURE_REFERENCES',
      'BIOMES',
      'NOISE',
      'SURFACE',
      'CARVERS',
      'FEATURES',
      'INITIALIZE_LIGHT',
      'LIGHT',
      'SPAWN',
      'FULL',
    ]);
    expect(EXECUTION_STAGES).toHaveLength(11);
    expect(EXECUTION_STAGES[0]).toBe('STRUCTURE_STARTS');
    expect(EXECUTION_STAGES[10]).toBe('FULL');
  });

  it('注册顺序必须是规范顺序，跳阶直接抛错', () => {
    const pipeline = new ChunkPipeline<Record<string, unknown>>();
    expect(() => pipeline.register('BIOMES', () => {})).toThrow(/非法阶段注册顺序/);
    pipeline.register('STRUCTURE_STARTS', () => {});
    expect(() => pipeline.register('NOISE', () => {})).toThrow(/非法阶段注册顺序/);
    expect(() => pipeline.register('EMPTY', () => {})).toThrow(/非法阶段注册顺序/);
    expect(pipeline.registeredStages).toEqual(['STRUCTURE_STARTS']);
    expect(() => pipeline.register('STRUCTURE_REFERENCES', null as unknown as () => void)).toThrow(/处理函数缺失/);
  });

  it('目标阶段早于当前阶段或跳过阶段时报非法阶段跳转', () => {
    const pipeline = fullPipeline([]);
    expect(() => pipeline.transitionTo('BIOMES')).toThrow(/非法阶段跳转/);
    pipeline.reset('LIGHT');
    expect(() => pipeline.transitionTo('NOISE')).toThrow(/非法阶段跳转/);
    expect(() => pipeline.transitionTo('FULL')).toThrow(/非法阶段跳转/);
    expect(() => pipeline.transitionTo('SPAWN')).not.toThrow();
    pipeline.reset('LIGHT');
    expect(() => pipeline.transitionTo('BOGUS' as ChunkStage)).toThrow(/非法阶段跳转/);
    expect(() => pipeline.transitionTo('LIGHT')).toThrow(/非法阶段跳转/);
    pipeline.reset('FEATURES');
    expect(pipeline.transitionTo('INITIALIZE_LIGHT')).toBe('INITIALIZE_LIGHT');
  });

  it('11 个执行阶段按序执行且每个只执行一次', () => {
    const order: ChunkStage[] = [];
    const pipeline = fullPipeline(order);
    const result = pipeline.run({ count: 0 });
    expect(result.stagesRun).toEqual(EXECUTION_STAGES);
    expect(order).toEqual(EXECUTION_STAGES);
    expect(result.finalStage).toBe('FULL');
    expect(Object.keys(result.timings)).toHaveLength(11);
    for (const value of Object.values(result.timings)) {
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
    }
  });

  it('可中途停止在 FEATURES，从 FEATURES 恢复只跑剩余 4 阶段', () => {
    const order: ChunkStage[] = [];
    const pipeline = fullPipeline(order);
    const first = pipeline.run({ count: 0 }, { stopAfter: 'FEATURES' });
    expect(first.stagesRun).toEqual(EXECUTION_STAGES.slice(0, 7));
    expect(first.finalStage).toBe('FEATURES');
    expect(pipeline.currentStage).toBe('FEATURES');
    const second = pipeline.run({ count: 0 });
    expect(second.stagesRun).toEqual(['INITIALIZE_LIGHT', 'LIGHT', 'SPAWN', 'FULL']);
    expect(second.finalStage).toBe('FULL');
    expect(order).toEqual(EXECUTION_STAGES);
    expect(order).toHaveLength(11);
  });

  it('从 FEATURES 恢复仅执行剩余 4 阶段且与当前阶段不一致时报错', () => {
    const order: ChunkStage[] = [];
    const pipeline = fullPipeline(order);
    const result = pipeline.run({ count: 0 }, { from: 'FEATURES' });
    expect(result.stagesRun).toEqual(['INITIALIZE_LIGHT', 'LIGHT', 'SPAWN', 'FULL']);
    expect(order).toEqual(['INITIALIZE_LIGHT', 'LIGHT', 'SPAWN', 'FULL']);
    const other = fullPipeline([]);
    other.reset('BIOMES');
    expect(() => other.run({ count: 0 }, { from: 'LIGHT' })).toThrow(/非法阶段跳转/);
  });

  it('generateChunk 记录各阶段耗时非负且同种子阶段序列与结果逐字节一致', () => {
    const generatorA = new WorldGenerator(12345);
    const generatorB = new WorldGenerator(12345);
    const a = generatorA.generateChunkWithTimings(0, 0);
    const b = generatorB.generateChunkWithTimings(0, 0);
    expect(a.stagesRun).toEqual(EXECUTION_STAGES);
    expect(b.stagesRun).toEqual(EXECUTION_STAGES);
    expect(generatorA.lastStageSequence).toEqual(EXECUTION_STAGES);
    expect(generatorB.lastStageSequence).toEqual(EXECUTION_STAGES);
    expect(Object.keys(a.timings)).toHaveLength(11);
    for (const value of Object.values(a.timings)) {
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
    }
    expect(a.column.byteSize).toBe(b.column.byteSize);
    expect(Array.from(a.column.biomes)).toEqual(Array.from(b.column.biomes));
    for (const [type, map] of [
      ['surface', a.column.heightmaps.surface],
      ['motionBlocking', a.column.heightmaps.motionBlocking],
      ['oceanFloor', a.column.heightmaps.oceanFloor],
    ] as const) {
      expect(Array.from(map), type).toEqual(Array.from(b.column.heightmaps[type]));
    }
    let stateDiffs = 0;
    for (let sectionIndex = 0; sectionIndex < 24; sectionIndex++) {
      const sa = a.column.sections[sectionIndex];
      const sb = b.column.sections[sectionIndex];
      expect(Boolean(sa)).toBe(Boolean(sb));
      if (!sa || !sb) continue;
      for (let i = 0; i < 4096; i++) {
        if (sa.getLocalByIndex(i) !== sb.getLocalByIndex(i)) stateDiffs++;
        if (sa.getSkyLightAt(i) !== sb.getSkyLightAt(i)) stateDiffs++;
        if (sa.getBlockLightAt(i) !== sb.getBlockLightAt(i)) stateDiffs++;
      }
    }
    expect(stateDiffs).toBe(0);
    expect(generatorA.lastStageTimings).toEqual(a.timings);
    mkdirSync('docs/evidence/p2', { recursive: true });
    writeFileSync(
      'docs/evidence/p2/p2-015-pipeline-timing.json',
      `${JSON.stringify({ seed: 12345, chunk: [0, 0], stages: a.stagesRun, timings: a.timings, totalMs: Object.values(a.timings).reduce((s, v) => s + v, 0) }, null, 2)}\n`,
    );
  });
});
