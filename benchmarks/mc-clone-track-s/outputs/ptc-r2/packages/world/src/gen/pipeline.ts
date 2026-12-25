// 生成流水线：12 阶段状态机、顺序注册校验、阶段耗时统计。

export const PIPELINE_STAGES = [
  'EMPTY', 'STRUCTURE_STARTS', 'STRUCTURE_REFERENCES', 'BIOMES', 'NOISE', 'SURFACE',
  'CARVERS', 'FEATURES', 'INITIALIZE_LIGHT', 'LIGHT', 'SPAWN', 'FULL',
] as const;

export type PipelineStage = (typeof PIPELINE_STAGES)[number];
export type StageHandler<C> = (context: C) => void;

export const EXECUTION_STAGES: readonly PipelineStage[] = PIPELINE_STAGES.slice(1) as readonly PipelineStage[];

export function stageIndex(stage: PipelineStage): number {
  const index = PIPELINE_STAGES.indexOf(stage);
  if (index < 0) throw new Error(`非法阶段名称: ${stage}`);
  return index;
}

export class PipelineDefinition<C> {
  private readonly handlers = new Map<PipelineStage, StageHandler<C>>();
  private registered = 0;

  registerStage(stage: PipelineStage, handler: StageHandler<C>): this {
    const expected = EXECUTION_STAGES[this.registered];
    if (stage !== expected) throw new Error(`非法阶段注册顺序: 期望 ${expected}，实际 ${stage}`);
    this.handlers.set(stage, handler);
    this.registered++;
    return this;
  }

  registeredCount(): number { return this.registered; }

  createExecution(context: C): PipelineExecution<C> {
    if (this.registered !== EXECUTION_STAGES.length) throw new Error(`流水线阶段注册不完整: ${this.registered}/${EXECUTION_STAGES.length}`);
    return new PipelineExecution(this.handlers, context);
  }
}

export class PipelineExecution<C> {
  currentStage: PipelineStage = 'EMPTY';
  readonly executedStages: PipelineStage[] = [];
  readonly timingsMs: Record<PipelineStage, number>;
  private readonly handlers: Map<PipelineStage, StageHandler<C>>;
  private readonly context: C;

  constructor(handlers: Map<PipelineStage, StageHandler<C>>, context: C) {
    this.handlers = handlers;
    this.context = context;
    this.timingsMs = {} as Record<PipelineStage, number>;
    for (const stage of PIPELINE_STAGES) this.timingsMs[stage] = 0;
  }

  advance(target: PipelineStage): void {
    const currentIndex = stageIndex(this.currentStage);
    const targetIndex = stageIndex(target);
    if (targetIndex !== currentIndex + 1) {
      throw new Error(`非法阶段跳转: ${this.currentStage} → ${target}`);
    }
    const next = PIPELINE_STAGES[targetIndex]!;
    const handler = this.handlers.get(next);
    if (!handler) throw new Error(`阶段未注册处理器: ${next}`);
    const started = performance.now();
    handler(this.context);
    const elapsed = performance.now() - started;
    this.timingsMs[next] = elapsed >= 0 ? elapsed : 0;
    this.currentStage = next;
    this.executedStages.push(next);
  }

  runUntil(target: PipelineStage): void {
    const targetIndex = stageIndex(target);
    let currentIndex = stageIndex(this.currentStage);
    if (targetIndex < currentIndex) throw new Error(`非法阶段跳转: 目标阶段早于当前阶段: ${target} 早于 ${this.currentStage}`);
    while (currentIndex < targetIndex) {
      const next = PIPELINE_STAGES[currentIndex + 1]!;
      this.advance(next);
      currentIndex++;
    }
  }

  resume(): void { this.runUntil('FULL'); }

  stageTimings(): Record<PipelineStage, number> { return { ...this.timingsMs }; }

  totalMs(): number {
    let total = 0;
    for (const stage of PIPELINE_STAGES) total += this.timingsMs[stage];
    return total;
  }
}
