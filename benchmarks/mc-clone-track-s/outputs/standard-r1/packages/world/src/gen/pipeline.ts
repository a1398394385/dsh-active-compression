export const GENERATION_STAGES = [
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
] as const;

export type GenerationStage = (typeof GENERATION_STAGES)[number];

export type StageHandler<TContext = unknown> = (context: TContext) => void;

export interface PipelineTrace {
  sequence: GenerationStage[];
  timings: Record<string, number>;
}

export class GenerationPipeline<TContext = unknown> {
  private readonly handlers = new Map<GenerationStage, StageHandler<TContext>>();
  private readonly registered: GenerationStage[] = [];
  private readonly executed: GenerationStage[] = [];
  private readonly stageTimings: Record<string, number> = {};
  currentStage: GenerationStage = "EMPTY";

  register(stage: GenerationStage, handler: StageHandler<TContext>): void {
    const expected = GENERATION_STAGES[this.registered.length + 1];
    if (!expected) throw new Error(`阶段注册超出上限: ${stage}`);
    if (stage !== expected) {
      throw new Error(`阶段注册顺序错误：期望 ${expected}，实际 ${stage}`);
    }
    if (this.handlers.has(stage)) throw new Error(`阶段重复注册: ${stage}`);
    this.registered.push(stage);
    this.handlers.set(stage, handler);
  }

  runTo(target: GenerationStage, context: TContext): GenerationStage[] {
    const targetIndex = GENERATION_STAGES.indexOf(target);
    if (targetIndex < 0) {
      throw new Error(`非法阶段跳转：未知阶段 ${target}`);
    }
    const currentIndex = GENERATION_STAGES.indexOf(this.currentStage);
    if (targetIndex < currentIndex) {
      throw new Error(`非法阶段跳转：${this.currentStage} → ${target}`);
    }
    const executedNow: GenerationStage[] = [];
    for (let i = currentIndex + 1; i <= targetIndex; i++) {
      const stage = GENERATION_STAGES[i]!;
      if (stage === "EMPTY") continue;
      const handler = this.handlers.get(stage);
      if (!handler) throw new Error(`未注册阶段处理器: ${stage}`);
      const start = performance.now();
      handler(context);
      const elapsed = performance.now() - start;
      this.stageTimings[stage] = (this.stageTimings[stage] ?? 0) + Math.max(0, elapsed);
      this.currentStage = stage;
      this.executed.push(stage);
      executedNow.push(stage);
    }
    return executedNow;
  }

  run(context: TContext): GenerationStage[] {
    return this.runTo("FULL", context);
  }

  resume(context: TContext, target: GenerationStage = "FULL"): GenerationStage[] {
    return this.runTo(target, context);
  }

  trace(): PipelineTrace {
    return {
      sequence: this.executed.slice(),
      timings: { ...this.stageTimings },
    };
  }
}

