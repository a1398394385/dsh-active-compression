import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { describe, expect, it } from "vitest";
import {
  GENERATION_STAGES,
  GenerationPipeline,
  WorldGenerator,
  type GenerationStage,
} from "@mc/world";

const EXECUTION_STAGES = GENERATION_STAGES.slice(1);

function buildPipeline(record: GenerationStage[]): GenerationPipeline<{ count: number }> {
  const pipeline = new GenerationPipeline<{ count: number }>();
  for (const stage of EXECUTION_STAGES) {
    pipeline.register(stage, (context) => {
      context.count++;
      record.push(stage);
    });
  }
  return pipeline;
}

describe("P2-015 生成流水线 12 阶段状态机", () => {
  it("12 阶段固定顺序常量精确匹配契约", () => {
    expect(GENERATION_STAGES).toEqual([
      "EMPTY",
      "STRUCTURE_STARTS",
      "STRUCTURE_REFERENCES",
      "BIOMES",
      "NOISE",
      "SURFACE",
      "CARVERS",
      "FEATURES",
      "INITIALIZE_LIGHT",
      "LIGHT",
      "SPAWN",
      "FULL",
    ]);
  });

  it("注册顺序错误立即抛错", () => {
    const pipeline = new GenerationPipeline<unknown>();
    expect(() => pipeline.register("BIOMES", () => undefined)).toThrow(/阶段注册顺序错误/);
    expect(() => pipeline.register("FEATURES", () => undefined)).toThrow(/阶段注册顺序错误/);
    const ordered = buildPipeline([]);
    expect(ordered.currentStage).toBe("EMPTY");
    const fresh = new GenerationPipeline<unknown>();
    expect(() => fresh.register("FULL", () => undefined)).toThrow(
      /阶段注册顺序错误/,
    );
  });

  it("目标阶段早于当前或未知阶段时抛非法阶段跳转", () => {
    const executed: GenerationStage[] = [];
    const pipeline = buildPipeline(executed);
    pipeline.runTo("BIOMES", { count: 0 });
    expect(pipeline.currentStage).toBe("BIOMES");
    expect(() => pipeline.runTo("STRUCTURE_STARTS", { count: 0 })).toThrow(/非法阶段跳转/);
    expect(() => pipeline.runTo("STRUCTURE_REFERENCES", { count: 0 })).toThrow(/非法阶段跳转/);
    expect(() =>
      pipeline.runTo("NOT_A_STAGE" as GenerationStage, { count: 0 }),
    ).toThrow(/非法阶段跳转/);
  });

  it("11 个执行阶段按序执行且阶段耗时非负", () => {
    const executed: GenerationStage[] = [];
    const pipeline = buildPipeline(executed);
    const context = { count: 0 };
    const stages = pipeline.run(context);
    expect(stages).toEqual(EXECUTION_STAGES);
    expect(executed).toEqual(EXECUTION_STAGES);
    expect(context.count).toBe(11);
    const trace = pipeline.trace();
    expect(trace.sequence).toEqual(EXECUTION_STAGES);
    expect(Object.keys(trace.timings)).toHaveLength(11);
    for (const time of Object.values(trace.timings)) {
      expect(Number.isFinite(time)).toBe(true);
      expect(time).toBeGreaterThanOrEqual(0);
    }
  });

  it("可中途停止：runTo(FEATURES) 后不再执行后续阶段", () => {
    const executed: GenerationStage[] = [];
    const pipeline = buildPipeline(executed);
    const context = { count: 0 };
    const stages = pipeline.runTo("FEATURES", context);
    expect(stages).toEqual(EXECUTION_STAGES.slice(0, 7));
    expect(pipeline.currentStage).toBe("FEATURES");
    expect(context.count).toBe(7);
    expect(executed).toEqual(EXECUTION_STAGES.slice(0, 7));
  });

  it("从 FEATURES 恢复只跑剩余 4 阶段", () => {
    const executed: GenerationStage[] = [];
    const pipeline = buildPipeline(executed);
    const context = { count: 0 };
    pipeline.runTo("FEATURES", context);
    const remaining = pipeline.resume(context);
    expect(remaining).toEqual(["INITIALIZE_LIGHT", "LIGHT", "SPAWN", "FULL"]);
    expect(context.count).toBe(11);
    expect(executed).toEqual(EXECUTION_STAGES);
    expect(pipeline.currentStage).toBe("FULL");
  });

  it("generateChunk 记录各阶段耗时且同种子序列与结果逐字节一致", () => {
    const options = {
      caves: false,
      canyons: false,
      ores: false,
      features: false,
      structures: false,
    };
    const genA = new WorldGenerator(12345, options);
    const chunkA = genA.generateChunk(0, 0);
    const sequenceA = genA.lastStageSequence.slice();
    const timingsA = { ...genA.lastStageTimings };
    expect(sequenceA).toEqual(EXECUTION_STAGES);
    expect(Object.keys(timingsA)).toHaveLength(11);
    for (const time of Object.values(timingsA)) {
      expect(Number.isFinite(time)).toBe(true);
      expect(time).toBeGreaterThanOrEqual(0);
    }
    const totalStageMs = Object.values(timingsA).reduce((a, b) => a + b, 0);
    expect(totalStageMs).toBeGreaterThanOrEqual(0);
    expect(chunkA.dirty).toBe(true);
    const genB = new WorldGenerator(12345, options);
    genB.generateChunk(0, 0);
    expect(genB.lastStageSequence).toEqual(sequenceA);
    expect(genA.chunkHash(0, 0)).toBe(genB.chunkHash(0, 0));
    expect(genA.lastStageSequence).toEqual(sequenceA);
    let total = 0;
    const samples = 64;
    const genC = new WorldGenerator(12345, options);
    const start = performance.now();
    for (let cz = 0; cz < 8; cz++) {
      for (let cx = 0; cx < 8; cx++) genC.generateChunk(cx, cz);
    }
    total = performance.now() - start;
    const genMs = total / samples;
    console.log(
      JSON.stringify({
        pipelineStageMs: totalStageMs,
        avgGenMs: genMs,
        sequence: sequenceA,
        timings: timingsA,
      }),
    );
    const perfPath = process.env.P2_PIPELINE_PERF;
    if (perfPath) {
      mkdirSync(dirname(perfPath), { recursive: true });
      writeFileSync(
        perfPath,
        `${JSON.stringify(
          {
            seed: 12345,
            sampleChunks: samples,
            genMs: Number(genMs.toFixed(4)),
            singleChunkMs: Number(totalStageMs.toFixed(4)),
            sequence: sequenceA,
            timings: timingsA,
            note: "caves/canyons/ores/features/structures disabled pipeline timing probe",
          },
          null,
          2,
        )}\n`,
      );
    }
  }, 60000);
});
