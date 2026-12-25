import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WORLD_MAX_Y, WORLD_MIN_Y } from '@mc/core';
import { EXECUTION_STAGES, PIPELINE_STAGES, PipelineDefinition, WorldGenerator, type PipelineStage } from '@mc/world';

function buildRecordingPipeline(): { definition: PipelineDefinition<{ calls: PipelineStage[] }>; handlers: Map<PipelineStage, number> } {
  const definition = new PipelineDefinition<{ calls: PipelineStage[] }>();
  const handlers = new Map<PipelineStage, number>();
  for (const stage of EXECUTION_STAGES) {
    definition.registerStage(stage, (ctx) => { ctx.calls.push(stage); handlers.set(stage, (handlers.get(stage) ?? 0) + 1); });
  }
  return { definition, handlers };
}

describe('world/pipeline', () => {
  it('12 阶段固定顺序与 11 个执行阶段列表', () => {
    expect(PIPELINE_STAGES).toEqual([
      'EMPTY', 'STRUCTURE_STARTS', 'STRUCTURE_REFERENCES', 'BIOMES', 'NOISE', 'SURFACE', 'CARVERS', 'FEATURES', 'INITIALIZE_LIGHT', 'LIGHT', 'SPAWN', 'FULL',
    ]);
    expect(PIPELINE_STAGES).toHaveLength(12);
    expect(EXECUTION_STAGES).toHaveLength(11);
    expect(EXECUTION_STAGES[0]).toBe('STRUCTURE_STARTS');
    expect(EXECUTION_STAGES[10]).toBe('FULL');
  });

  it('注册顺序必须是规范顺序，乱序/跳阶注册直接抛错', () => {
    const bad = new PipelineDefinition<Record<string, never>>();
    expect(() => bad.registerStage('BIOMES', () => {})).toThrow(/非法阶段注册顺序/);
    expect(() => bad.registerStage('NOISE', () => {})).toThrow(/非法阶段注册顺序/);
    const good = new PipelineDefinition<Record<string, never>>();
    for (const stage of EXECUTION_STAGES) good.registerStage(stage, () => {});
    expect(good.registeredCount()).toBe(11);
    const incomplete = new PipelineDefinition<Record<string, never>>();
    incomplete.registerStage('STRUCTURE_STARTS', () => {});
    expect(() => incomplete.createExecution({})).toThrow(/注册不完整/);
  });

  it('跳阶与倒序抛非法阶段跳转', () => {
    const { definition } = buildRecordingPipeline();
    const execution = definition.createExecution({ calls: [] });
    expect(() => execution.advance('BIOMES')).toThrow(/非法阶段跳转/);
    execution.advance('STRUCTURE_STARTS');
    expect(() => execution.advance('SURFACE')).toThrow(/非法阶段跳转/);
    execution.runUntil('CARVERS');
    expect(() => execution.runUntil('BIOMES')).toThrow(/非法阶段跳转/);
  });

  it('11 个执行阶段按序执行、可中途停止、从 FEATURES 恢复只跑剩余 4 阶段', () => {
    const { definition } = buildRecordingPipeline();
    const execution = definition.createExecution({ calls: [] });
    execution.runUntil('FEATURES');
    expect(execution.executedStages).toEqual(EXECUTION_STAGES.slice(0, 7));
    expect(execution.currentStage).toBe('FEATURES');
    for (const stage of PIPELINE_STAGES) expect(execution.timingsMs[stage]).toBeGreaterThanOrEqual(0);
    execution.resume();
    expect(execution.executedStages).toEqual([...EXECUTION_STAGES]);
    expect(execution.executedStages.slice(7)).toEqual(['INITIALIZE_LIGHT', 'LIGHT', 'SPAWN', 'FULL']);
    expect(execution.currentStage).toBe('FULL');
    expect(execution.totalMs()).toBeGreaterThanOrEqual(0);
  });

  it('generateChunk 记录各阶段耗时且非负并写入性能日志', () => {
    const generator = new WorldGenerator(20261225);
    generator.generateChunk(0, 0);
    generator.generateChunk(1, 0);
    const chunk = generator.generateChunk(2, 0);
    const timings = generator.lastStageTimings();
    for (const stage of PIPELINE_STAGES) {
      expect(Number.isFinite(timings[stage])).toBe(true);
      expect(timings[stage]).toBeGreaterThanOrEqual(0);
    }
    expect(generator.lastStageSequence()).toEqual([...EXECUTION_STAGES]);
    const spawn = generator.lastSpawnPoint();
    expect(spawn).not.toBeNull();
    expect(spawn!.y).toBeGreaterThan(WORLD_MIN_Y);
    expect(spawn!.y).toBeLessThan(WORLD_MAX_Y);
    const summary = {
      seed: 20261225, chunk: [2, 0], hash: chunk.hash(),
      totalMs: Object.values(timings).reduce((sum, value) => sum + value, 0),
      timings,
    };
    console.log(JSON.stringify(summary));
    const out = process.env.P2_PIPELINE_OUT;
    if (out) {
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, JSON.stringify(summary, null, 2) + '\n');
    }
    expect(summary.totalMs).toBeGreaterThan(0);
    expect(summary.totalMs).toBeLessThan(50);
  }, 30000);

  it('同种子阶段序列与结果逐字节一致', () => {
    const a = new WorldGenerator(20261225);
    const b = new WorldGenerator(20261225);
    const chunkA = a.generateChunk(0, 0);
    const chunkB = b.generateChunk(0, 0);
    expect(a.lastStageSequence()).toEqual(b.lastStageSequence());
    expect(chunkA.hash()).toBe(chunkB.hash());
    expect(Array.from(chunkA.surface)).toEqual(Array.from(chunkB.surface));
    expect(Array.from(chunkA.motionBlocking)).toEqual(Array.from(chunkB.motionBlocking));
    expect(Array.from(chunkA.oceanFloor)).toEqual(Array.from(chunkB.oceanFloor));
    expect(Array.from(chunkA.biomes)).toEqual(Array.from(chunkB.biomes));
    for (let sectionIndex = 0; sectionIndex < chunkA.sections.length; sectionIndex++) {
      const sa = chunkA.sections[sectionIndex]; const sb = chunkB.sections[sectionIndex];
      if (!sa || !sb) { expect(sa).toBe(sb); continue; }
      for (let y = 0; y < 16; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
        if (sa.getLocal(x, y, z) !== sb.getLocal(x, y, z)) throw new Error(`section mismatch ${sectionIndex} ${x},${y},${z}`);
      }
    }
  }, 30000);

  it('全流程生成后状态不变量：FULL 脏标记/高度图一致/顶部天空光', () => {
    const generator = new WorldGenerator(20261225);
    const chunk = generator.generateChunk(0, 0);
    expect(chunk.dirty).toBe(true);
    const surface = Array.from(chunk.surface);
    const motion = Array.from(chunk.motionBlocking);
    const ocean = Array.from(chunk.oceanFloor);
    chunk.recomputeAllHeightmaps();
    expect(Array.from(chunk.surface)).toEqual(surface);
    expect(Array.from(chunk.motionBlocking)).toEqual(motion);
    expect(Array.from(chunk.oceanFloor)).toEqual(ocean);
    const lit = chunk.sections.filter((section): section is NonNullable<typeof section> => section !== null && section.hasSkyLight);
    expect(lit.length).toBeGreaterThan(0);
    const top = lit[lit.length - 1]!;
    expect(top.getSkyLight(0, 0, 0)).toBe(15);
    expect(top.getSkyLight(15, 15, 15)).toBe(15);
  }, 30000);
});