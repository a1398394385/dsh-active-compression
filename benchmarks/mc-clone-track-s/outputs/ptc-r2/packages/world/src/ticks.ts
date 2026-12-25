// 计划刻优先队列（tick→priority→seq 稳定序、同坐标去重）与随机刻选择器/执行器。

import { SECTION_SIZE } from '@mc/core';
import { RandomSource } from '@mc/math';
import type { Section } from './section';

export interface ScheduledTick {
  x: number;
  y: number;
  z: number;
  tick: number;
  priority: number;
  seq: number;
}

export interface ScheduledTickInput {
  x: number;
  y: number;
  z: number;
  tick: number;
  priority?: number;
  seq?: number;
}

function coordKey(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

function compareTicks(a: ScheduledTick, b: ScheduledTick): number {
  return a.tick - b.tick || b.priority - a.priority || a.seq - b.seq;
}

export class ScheduledTickQueue {
  private readonly heap: ScheduledTick[] = [];
  private readonly pending = new Map<string, ScheduledTick>();
  private nextSeq = 1;

  get size(): number { return this.pending.size; }

  private heapPush(item: ScheduledTick): void {
    const heap = this.heap;
    heap.push(item);
    let index = heap.length - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (compareTicks(heap[index] as ScheduledTick, heap[parent] as ScheduledTick) >= 0) break;
      const tmp = heap[index] as ScheduledTick;
      heap[index] = heap[parent] as ScheduledTick;
      heap[parent] = tmp;
      index = parent;
    }
  }

  private heapPop(): ScheduledTick {
    const heap = this.heap;
    const top = heap[0] as ScheduledTick;
    const last = heap.pop() as ScheduledTick;
    if (heap.length > 0) {
      heap[0] = last;
      let index = 0;
      while (true) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;
        if (left < heap.length && compareTicks(heap[left] as ScheduledTick, heap[smallest] as ScheduledTick) < 0) smallest = left;
        if (right < heap.length && compareTicks(heap[right] as ScheduledTick, heap[smallest] as ScheduledTick) < 0) smallest = right;
        if (smallest === index) break;
        const tmp = heap[index] as ScheduledTick;
        heap[index] = heap[smallest] as ScheduledTick;
        heap[smallest] = tmp;
        index = smallest;
      }
    }
    return top;
  }

  push(entry: ScheduledTickInput): boolean {
    const key = coordKey(entry.x, entry.y, entry.z);
    if (this.pending.has(key)) return false;
    const seq = entry.seq ?? this.nextSeq++;
    if (entry.seq !== undefined && entry.seq >= this.nextSeq) this.nextSeq = entry.seq + 1;
    const item: ScheduledTick = { x: entry.x, y: entry.y, z: entry.z, tick: entry.tick, priority: entry.priority ?? 0, seq };
    this.pending.set(key, item);
    this.heapPush(item);
    return true;
  }

  schedule(x: number, y: number, z: number, tick: number, priority = 0): boolean {
    return this.push({ x, y, z, tick, priority });
  }

  can(x: number, y: number, z: number): boolean {
    return !this.pending.has(coordKey(x, y, z));
  }

  pollDue(currentTick: number): ScheduledTick[] {
    const due: ScheduledTick[] = [];
    while (this.heap.length > 0 && (this.heap[0] as ScheduledTick).tick <= currentTick) {
      const item = this.heapPop();
      this.pending.delete(coordKey(item.x, item.y, item.z));
      due.push(item);
    }
    return due;
  }

  clear(): void {
    this.heap.length = 0;
    this.pending.clear();
  }
}

export interface TickPosition { x: number; y: number; z: number; }

export function pickRandomTickPositions(random: RandomSource, count: number): TickPosition[] {
  if (!Number.isInteger(count) || count < 0) throw new RangeError(`非法随机刻抽样数量: ${count}`);
  const positions: TickPosition[] = [];
  for (let i = 0; i < count; i++) {
    positions.push({
      x: random.nextInt(SECTION_SIZE),
      y: random.nextInt(SECTION_SIZE),
      z: random.nextInt(SECTION_SIZE),
    });
  }
  return positions;
}

export interface RandomTickChange { x: number; y: number; z: number; from: number; to: number; }

export interface RandomTickResult {
  samples: number;
  positions: TickPosition[];
  changes: RandomTickChange[];
}

export type RandomTickCallback = (position: TickPosition, stateId: number) => number | void;

export function runRandomTicks(
  section: Section,
  random: RandomSource,
  randomTickSpeed = 3,
  callback?: RandomTickCallback
): RandomTickResult {
  if (!Number.isInteger(randomTickSpeed) || randomTickSpeed < 0) throw new RangeError(`非法 randomTickSpeed: ${randomTickSpeed}`);
  const positions = pickRandomTickPositions(random, randomTickSpeed);
  const changes: RandomTickChange[] = [];
  for (const position of positions) {
    const index = (position.y << 8) | (position.z << 4) | position.x;
    const currentCount = section.randomTicks[index] ?? 0;
    section.randomTicks[index] = Math.min(255, currentCount + 1);
    const state = section.getLocal(position.x, position.y, position.z);
    if (!callback) continue;
    const next = callback(position, state);
    if (typeof next === 'number' && next !== state) {
      section.setLocal(position.x, position.y, position.z, next);
      changes.push({ x: position.x, y: position.y, z: position.z, from: state, to: next });
    }
  }
  return { samples: positions.length, positions, changes };
}
