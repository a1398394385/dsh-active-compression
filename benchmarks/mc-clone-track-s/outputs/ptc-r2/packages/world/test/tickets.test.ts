import { describe, expect, it } from 'vitest';
import { LEVEL_BEHAVIOR, TicketManager, WorldTicker } from '@mc/world';

describe('world/tickets TicketManager', () => {
  it('需求集合按 FULL>BLOCK>ENTITY → 距离 → 坐标排序，重叠取最高等级且不重复', () => {
    const manager = new TicketManager({ radii: { player: 0, teleport: 0, structure: 0, portal: 0 } });
    manager.addTicket({ id: 'full-a', kind: 'player', x: 8, z: 8, level: 'FULL' });
    manager.addTicket({ id: 'block-a', kind: 'structure', x: 24, z: 8, level: 'BLOCK' });
    manager.addTicket({ id: 'entity-a', kind: 'portal', x: 8, z: 24, level: 'ENTITY' });
    const origin = { x: 8, z: 8 };
    const reqs = manager.requirements(origin);
    expect(reqs.map((r) => [r.cx, r.cz, r.level])).toEqual([[0, 0, 'FULL'], [1, 0, 'BLOCK'], [0, 1, 'ENTITY']]);
    expect(new Set(reqs.map((r) => `${r.cx},${r.cz}`)).size).toBe(reqs.length);
    expect(manager.requirements(origin)).toEqual(reqs);
    // 同等级按距离升序，再按坐标升序
    manager.addTicket({ id: 'full-far', kind: 'teleport', x: 8 + 32, z: 8, level: 'FULL' });
    manager.addTicket({ id: 'full-near-x', kind: 'teleport', x: 8, z: 8 - 16, level: 'FULL' });
    manager.addTicket({ id: 'full-near-z', kind: 'teleport', x: 8, z: 8 + 16, level: 'FULL' });
    const sorted = manager.requirements(origin);
    expect(sorted.slice(0, 4).map((r) => [r.cx, r.cz, r.level])).toEqual([[0, 0, 'FULL'], [0, -1, 'FULL'], [0, 1, 'FULL'], [2, 0, 'FULL']]);
    // 重叠 ticket 取最高等级且不重复
    const overlap = new TicketManager({ radii: { player: 1, structure: 1, teleport: 0, portal: 0 } });
    overlap.addTicket({ id: 'low', kind: 'structure', x: 8, z: 8, level: 'ENTITY' });
    overlap.addTicket({ id: 'high', kind: 'player', x: 8, z: 8, level: 'FULL' });
    const overlapReqs = overlap.requirements(origin);
    expect(overlapReqs).toHaveLength(9);
    expect(overlapReqs.every((r) => r.level === 'FULL')).toBe(true);
    const keys = overlapReqs.map((r) => `${r.cx},${r.cz}`);
    expect(new Set(keys).size).toBe(9);
    // remove/move 改变需求集合
    expect(overlap.removeTicket('low')).toBe(true);
    expect(overlap.requirements(origin)).toHaveLength(9);
    expect(overlap.moveTicket('high', 8 + 160, 8)).toBe(true);
    const moved = overlap.requirements(origin);
    expect(moved).toHaveLength(9);
    expect(moved.every((r) => Math.abs(r.cx - 10) <= 1)).toBe(true);
    overlap.removeTicket('high');
    expect(overlap.requirements(origin)).toEqual([]);
  });

  it('三等级行为：FULL(true,true)、BLOCK(true,false)、ENTITY(false,false)、未加载(false,false)', () => {
    expect(LEVEL_BEHAVIOR.FULL).toEqual({ blocks: true, entities: true });
    expect(LEVEL_BEHAVIOR.BLOCK).toEqual({ blocks: true, entities: false });
    expect(LEVEL_BEHAVIOR.ENTITY).toEqual({ blocks: false, entities: false });
    const manager = new TicketManager({ radii: { player: 0, teleport: 0, structure: 0, portal: 0 } });
    manager.addTicket({ id: 'f', kind: 'player', x: 8, z: 8, level: 'FULL' });
    manager.addTicket({ id: 'b', kind: 'teleport', x: 24, z: 8, level: 'BLOCK' });
    manager.addTicket({ id: 'e', kind: 'portal', x: 40, z: 8, level: 'ENTITY' });
    expect(manager.behaviorAt(0, 0)).toEqual({ level: 'FULL', blocks: true, entities: true });
    expect(manager.behaviorAt(1, 0)).toEqual({ level: 'BLOCK', blocks: true, entities: false });
    expect(manager.behaviorAt(2, 0)).toEqual({ level: 'ENTITY', blocks: false, entities: false });
    expect(manager.behaviorAt(9, 9)).toEqual({ level: null, blocks: false, entities: false });
  });

  it('WorldTicker 20Hz 两 tick：full=2、block=2、entity=0、null=0；提升立即可刻、移除立即冻结', () => {
    const manager = new TicketManager({ radii: { player: 0, teleport: 0, structure: 0, portal: 0 } });
    manager.addTicket({ id: 'full', kind: 'player', x: 8, z: 8, level: 'FULL' });
    manager.addTicket({ id: 'block', kind: 'teleport', x: 24, z: 8, level: 'BLOCK' });
    manager.addTicket({ id: 'entity', kind: 'portal', x: 40, z: 8, level: 'ENTITY' });
    const counts: Record<string, number> = { full: 0, block: 0, entity: 0, other: 0 };
    const ticker = new WorldTicker(manager, {
      randomTickSpeed: 1,
      onRandomTick: (req) => {
        if (req.cx === 0 && req.cz === 0) counts.full++;
        else if (req.cx === 1 && req.cz === 0) counts.block++;
        else if (req.cx === 2 && req.cz === 0) counts.entity++;
        else counts.other++;
      },
    });
    const ticks = ticker.runTicks(2, { x: 8, z: 8 });
    expect(ticks[1]!.full).toBe(1);
    expect(ticks[1]!.block).toBe(1);
    expect(ticks[1]!.entity).toBe(1);
    expect(ticks[1]!.entityTicks).toBe(1);
    expect(ticker.stats.totalEntityTicks).toBe(2);
    expect(counts.full).toBe(2);
    expect(counts.block).toBe(2);
    expect(counts.entity).toBe(0);
    expect(counts.other).toBe(0);
    // 提升等级立即可刻
    expect(manager.setLevel('entity', 'BLOCK')).toBe(true);
    ticker.tick({ x: 8, z: 8 });
    expect(counts.entity).toBe(1);
    // 移除 ticket 后立即冻结
    expect(manager.removeTicket('block')).toBe(true);
    ticker.tick({ x: 8, z: 8 });
    ticker.tick({ x: 8, z: 8 });
    expect(counts.block).toBe(3);
    expect(ticker.tickCount).toBe(5);
  });
});