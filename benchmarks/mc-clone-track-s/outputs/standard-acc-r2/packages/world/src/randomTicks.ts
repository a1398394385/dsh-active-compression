import { SECTION_SIZE, SECTION_VOLUME } from '@mc/core';
import { Rng } from '@mc/math';
import type { Section } from './section';
import { sectionLocalIndex } from './section';

export class RandomSource {
  readonly rng: Rng;

  private constructor(rng: Rng) {
    this.rng = rng;
  }

  static fromNumber(seed: number): RandomSource {
    return new RandomSource(new Rng(seed));
  }

  nextInt(maxExclusive: number): number {
    return this.rng.nextInt(maxExclusive);
  }

  nextFloat(): number {
    return this.rng.nextFloat();
  }
}

export interface LocalPosition {
  x: number;
  y: number;
  z: number;
}

export function pickRandomTickPositions(random: RandomSource, count: number): LocalPosition[] {
  const positions: LocalPosition[] = [];
  for (let i = 0; i < count; i++) {
    positions.push({
      x: random.nextInt(SECTION_SIZE),
      y: random.nextInt(SECTION_SIZE),
      z: random.nextInt(SECTION_SIZE),
    });
  }
  return positions;
}

export interface RandomTickChange {
  x: number;
  y: number;
  z: number;
  from: number;
  to: number;
}

export interface RandomTickResult {
  sampled: number;
  changes: RandomTickChange[];
}

export type RandomTickHandler = (stateId: number, x: number, y: number, z: number) => number | void;
export type RandomTickCallback = (position: LocalPosition, stateId: number, index: number) => void;

export interface RunRandomTicksOptions {
  randomTickSpeed?: number;
  handler?: RandomTickHandler;
  callback?: RandomTickCallback;
}

export function runRandomTicks(
  section: Section,
  random: RandomSource,
  optionsOrSpeed: RunRandomTicksOptions | number = 3,
  handlerMaybe?: RandomTickHandler,
): RandomTickResult {
  const options: RunRandomTicksOptions =
    typeof optionsOrSpeed === 'number' ? { randomTickSpeed: optionsOrSpeed, handler: handlerMaybe } : optionsOrSpeed;
  const speed = Math.max(0, Math.floor(options.randomTickSpeed ?? 3));
  const changes: RandomTickChange[] = [];
  for (let i = 0; i < speed; i++) {
    const position: LocalPosition = {
      x: random.nextInt(SECTION_SIZE),
      y: random.nextInt(SECTION_SIZE),
      z: random.nextInt(SECTION_SIZE),
    };
    const index = sectionLocalIndex(position.x, position.y, position.z);
    const from = section.getLocal(position.x, position.y, position.z);
    options.callback?.(position, from, i);
    if (options.handler) {
      const result = options.handler(from, position.x, position.y, position.z);
      if (typeof result === 'number' && result !== from) {
        if (index < 0 || index >= SECTION_VOLUME) throw new RangeError('随机刻索引越界');
        section.setLocal(position.x, position.y, position.z, result);
        changes.push({ ...position, from, to: result });
      }
    }
  }
  return { sampled: speed, changes };
}
