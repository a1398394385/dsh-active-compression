import { MAX_TICKS_PER_UPDATE, TICK_MS } from "./constants";

export interface FixedTickOptions {
  tickMs?: number;
  maxTicksPerUpdate?: number;
  onTick?: (tick: number) => void;
}

export class FixedTickLoop {
  ticks = 0;
  alpha = 0;
  accumulator = 0;
  readonly tickMs: number;
  readonly maxTicksPerUpdate: number;
  private readonly onTick?: (tick: number) => void;

  constructor(options: FixedTickOptions = {}) {
    this.tickMs = options.tickMs ?? TICK_MS;
    this.maxTicksPerUpdate = options.maxTicksPerUpdate ?? MAX_TICKS_PER_UPDATE;
    this.onTick = options.onTick;
  }

  update(deltaMs: number): number {
    if (!Number.isFinite(deltaMs) || deltaMs <= 0) {
      this.alpha = this.accumulator / this.tickMs;
      return 0;
    }
    this.accumulator += deltaMs;
    let steps = 0;
    const epsilon = 1e-9;
    while (this.accumulator + epsilon >= this.tickMs && steps < this.maxTicksPerUpdate) {
      this.accumulator -= this.tickMs;
      if (this.accumulator < 0) this.accumulator = 0;
      this.ticks++;
      steps++;
      this.onTick?.(this.ticks);
    }
    if (steps === this.maxTicksPerUpdate && this.accumulator + epsilon >= this.tickMs) {
      this.accumulator = 0;
    }
    this.alpha = this.accumulator / this.tickMs;
    return steps;
  }

  reset(): void {
    this.ticks = 0;
    this.alpha = 0;
    this.accumulator = 0;
  }
}
