export const CHUNK_STAGES = [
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
] as const;

export type ChunkStage = (typeof CHUNK_STAGES)[number];

export const EXECUTION_STAGES: readonly ChunkStage[] = CHUNK_STAGES.slice(1);

export type StageHandler<C> = (ctx: C) => void;

export interface PipelineRunOptions {
  readonly from?: ChunkStage;
  readonly stopAfter?: ChunkStage;
}

export interface PipelineRunResult {
  readonly stagesRun: ChunkStage[];
  readonly timings: Record<string, number>;
  readonly finalStage: ChunkStage;
  readonly skipped: ChunkStage[];
}

export function stageIndex(stage: ChunkStage): number {
  return CHUNK_STAGES.indexOf(stage);
}

function assertKnownStage(stage: string): asserts stage is ChunkStage {
  if (!(CHUNK_STAGES as readonly string[]).includes(stage)) {
    throw new Error(`非法阶段跳转：未知阶段 ${stage}`);
  }
}

export class ChunkPipeline<C = Record<string, unknown>> {
  private readonly handlers = new Map<ChunkStage, StageHandler<C>>();
  private current: ChunkStage = 'EMPTY';

  get currentStage(): ChunkStage {
    return this.current;
  }

  get registeredStages(): ChunkStage[] {
    return EXECUTION_STAGES.filter((stage) => this.handlers.has(stage));
  }

  register(stage: ChunkStage, handler: StageHandler<C>): this {
    assertKnownStage(stage);
    if (stage === 'EMPTY') {
      throw new Error('非法阶段注册顺序：EMPTY 为初始态，不可注册处理函数');
    }
    const expected = EXECUTION_STAGES[this.handlers.size];
    if (expected !== stage) {
      throw new Error(`非法阶段注册顺序：期望 ${expected ?? '无'}，实际 ${stage}`);
    }
    if (typeof handler !== 'function') {
      throw new Error(`阶段 ${stage} 处理函数缺失`);
    }
    this.handlers.set(stage, handler);
    return this;
  }

  reset(stage: ChunkStage = 'EMPTY'): void {
    assertKnownStage(stage);
    this.current = stage;
  }

  transitionTo(target: ChunkStage): ChunkStage {
    assertKnownStage(target);
    const currentIndex = stageIndex(this.current);
    const targetIndex = stageIndex(target);
    if (targetIndex < currentIndex) {
      throw new Error(`非法阶段跳转：目标阶段 ${target} 早于当前阶段 ${this.current}`);
    }
    if (targetIndex > currentIndex + 1) {
      throw new Error(`非法阶段跳转：不能从 ${this.current} 跳到 ${target}（禁止跳阶）`);
    }
    if (targetIndex === currentIndex) {
      throw new Error(`非法阶段跳转：目标阶段 ${target} 与当前阶段相同`);
    }
    this.current = target;
    return this.current;
  }

  private execute(ctx: C, stage: ChunkStage, timings: Record<string, number>): void {
    const handler = this.handlers.get(stage);
    if (!handler) throw new Error(`阶段 ${stage} 尚未注册处理函数`);
    const started = performance.now();
    handler(ctx);
    const elapsed = performance.now() - started;
    timings[stage] = Math.max(0, elapsed);
  }

  run(ctx: C, options: PipelineRunOptions = {}): PipelineRunResult {
    if (!options.from && this.handlers.size !== EXECUTION_STAGES.length) {
      throw new Error(`阶段注册不完整：需要 ${EXECUTION_STAGES.length} 个执行阶段，实际 ${this.handlers.size}`);
    }
    if (options.from !== undefined) {
      assertKnownStage(options.from);
      const fromIndex = stageIndex(options.from);
      const currentIndex = stageIndex(this.current);
      if (currentIndex === 0) {
        this.current = options.from;
      } else if (fromIndex !== currentIndex) {
        throw new Error(`非法阶段跳转：当前阶段 ${this.current} 与恢复阶段 ${options.from} 不一致`);
      }
    }
    if (options.stopAfter !== undefined) {
      assertKnownStage(options.stopAfter);
      if (stageIndex(options.stopAfter) < stageIndex(this.current)) {
        throw new Error(`非法阶段跳转：停止阶段 ${options.stopAfter} 早于当前阶段 ${this.current}`);
      }
    }
    const stagesRun: ChunkStage[] = [];
    const timings: Record<string, number> = {};
    while (this.current !== 'FULL') {
      const nextIndex = stageIndex(this.current) + 1;
      if (nextIndex >= CHUNK_STAGES.length) break;
      const next = CHUNK_STAGES[nextIndex]!;
      if (options.stopAfter !== undefined && stageIndex(next) > stageIndex(options.stopAfter)) break;
      this.transitionTo(next);
      this.execute(ctx, next, timings);
      stagesRun.push(next);
      if (options.stopAfter !== undefined && next === options.stopAfter) break;
    }
    const skipped = EXECUTION_STAGES.filter((stage) => stageIndex(stage) > stageIndex(this.current));
    return { stagesRun, timings, finalStage: this.current, skipped };
  }
}
