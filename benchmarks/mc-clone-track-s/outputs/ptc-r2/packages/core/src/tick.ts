// 固定 20Hz 逻辑步长循环：累加器、渲染插值 alpha 与长帧丢 tick 保护。

import { MAX_TICKS_PER_UPDATE, TICK_MS } from './constants';

const TICK_EPSILON = 1e-6;
const ALPHA_CEILING = 1 - 1e-9;

export interface FixedTickOptions {
  tickMs?: number;
  maxTicksPerUpdate?: number;
}

export type TickCallback = (tick: number) => void;

export class FixedTickLoop {
  readonly tickMs: number;
  readonly maxTicksPerUpdate: number;
  accumulator = 0;
  ticks = 0;
  alpha = 0;

  constructor(options: FixedTickOptions = {}) {
    this.tickMs = options.tickMs ?? TICK_MS;
    this.maxTicksPerUpdate = options.maxTicksPerUpdate ?? MAX_TICKS_PER_UPDATE;
  }

  update(dtMs: number, onTick?: TickCallback): number {
    if (!Number.isFinite(dtMs) || dtMs <= 0) return 0;
    this.accumulator += dtMs;
    let executed = 0;
    while (this.accumulator + TICK_EPSILON >= this.tickMs && executed < this.maxTicksPerUpdate) {
      this.accumulator -= this.tickMs;
      this.ticks++;
      executed++;
      if (onTick) onTick(this.ticks);
    }
    if (this.accumulator + TICK_EPSILON >= this.tickMs) this.accumulator = 0;
    if (this.accumulator < 0) this.accumulator = 0;
    this.alpha = Math.min(Math.max(this.accumulator / this.tickMs, 0), ALPHA_CEILING);
    return executed;
  }

  reset(): void {
    this.accumulator = 0;
    this.ticks = 0;
    this.alpha = 0;
  }
}
