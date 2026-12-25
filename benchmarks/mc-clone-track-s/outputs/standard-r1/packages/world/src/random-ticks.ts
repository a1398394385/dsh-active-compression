import { DEFAULT_RANDOM_TICK_SPEED, SECTION_SIZE } from "@mc/core";
import { RandomSource } from "@mc/math";
import type { Section } from "./section";

export interface TickPosition {
  x: number;
  y: number;
  z: number;
}

export interface RandomTickChange extends TickPosition {
  from: number;
  to: number;
}

export type RandomTickCallback = (position: TickPosition, state: number) => number | void;

export interface RandomTickResult {
  sampled: number;
  changes: RandomTickChange[];
  callbacks: number;
  positions: TickPosition[];
}

export function pickRandomTickPositions(
  random: RandomSource,
  count: number,
  size = SECTION_SIZE,
): TickPosition[] {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError(`抽样数量必须为非负整数: ${count}`);
  }
  const positions: TickPosition[] = [];
  for (let i = 0; i < count; i++) {
    positions.push({
      x: random.nextInt(size),
      y: random.nextInt(size),
      z: random.nextInt(size),
    });
  }
  return positions;
}

export function runRandomTicks(
  section: Section,
  random: RandomSource,
  randomTickSpeed = DEFAULT_RANDOM_TICK_SPEED,
  onRandomTick?: RandomTickCallback,
): RandomTickResult {
  const positions = pickRandomTickPositions(random, randomTickSpeed);
  const changes: RandomTickChange[] = [];
  let callbacks = 0;
  for (const position of positions) {
    const state = section.getLocal(position.x, position.y, position.z);
    if (!onRandomTick) continue;
    callbacks++;
    const next = onRandomTick(position, state);
    if (typeof next === "number" && next !== state) {
      section.setLocal(position.x, position.y, position.z, next);
      changes.push({ ...position, from: state, to: next });
    }
  }
  return { sampled: positions.length, changes, callbacks, positions };
}

