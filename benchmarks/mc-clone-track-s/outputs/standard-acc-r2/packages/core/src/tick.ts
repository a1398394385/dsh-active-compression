import { MAX_TICKS_PER_UPDATE, TICK_MS } from './constants';

export type TickCallback = (tick: number) => void;

const EPSILON = 1e-9;

export class FixedTickLoop {
  ticks = 0;
  alpha = 0;
  private accumulator = 0;

  constructor(
    readonly maxTicksPerUpdate: number = MAX_TICKS_PER_UPDATE,
    readonly tickMs: number = TICK_MS,
  ) {}

  update(dtMs: number, onTick?: TickCallback): number {
    if (!Number.isFinite(dtMs) || dtMs < 0) return 0;
    this.accumulator += dtMs;
    let steps = 0;
    while (this.accumulator + EPSILON >= this.tickMs && steps < this.maxTicksPerUpdate) {
      this.accumulator -= this.tickMs;
      if (this.accumulator < 0 && this.accumulator > -EPSILON) this.accumulator = 0;
      steps++;
      this.ticks++;
      onTick?.(this.ticks);
    }
    if (this.accumulator + EPSILON >= this.tickMs) {
      this.accumulator = 0;
    }
    this.alpha = this.accumulator >= 0 ? Math.min(this.accumulator / this.tickMs, 0.999999) : 0;
    return steps;
  }

  reset(): void {
    this.ticks = 0;
    this.alpha = 0;
    this.accumulator = 0;
  }
}
