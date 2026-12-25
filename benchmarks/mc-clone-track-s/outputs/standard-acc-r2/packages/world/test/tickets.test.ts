import { describe, expect, it } from 'vitest';
import {
  LOAD_LEVEL_RANK,
  TicketManager,
  WORLD_TICKER_HZ,
  WorldTicker,
  ticketLoadFlags,
  type ChunkTicket,
} from '../src';

describe('P2-031 Ticket 系统与等级推导', () => {
  it('需求集合按等级→距离→坐标排序，重叠取最高等级且不重复，move/remove 生效且确定性', () => {
    const manager = new TicketManager();
    manager.addTicket({ id: 'player', kind: 'player', cx: 0, cz: 0, radius: 1, level: 'FULL' });
    manager.addTicket({ id: 'portal', kind: 'portal', cx: 0, cz: 0, radius: 1, level: 'BLOCK' });
    manager.addTicket({ id: 'structure', kind: 'structure', cx: 1, cz: 0, radius: 1, level: 'ENTITY' });
    manager.addTicket({ id: 'teleport', kind: 'teleport', cx: 2, cz: 0, radius: 0, level: 'BLOCK' });
    const requirements = manager.requirements();
    const keys = requirements.map((req) => `${req.cx},${req.cz}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBe(12);
    for (let i = 1; i < requirements.length; i++) {
      const prev = requirements[i - 1]!;
      const cur = requirements[i]!;
      const rankPrev = LOAD_LEVEL_RANK[prev.level];
      const rankCur = LOAD_LEVEL_RANK[cur.level];
      expect(rankPrev).toBeGreaterThanOrEqual(rankCur);
      if (rankPrev === rankCur) {
        expect(prev.distanceSq).toBeLessThanOrEqual(cur.distanceSq);
        if (prev.distanceSq === cur.distanceSq) {
          expect(prev.cx < cur.cx || (prev.cx === cur.cx && prev.cz <= cur.cz)).toBe(true);
        }
      }
    }
    const overlap = requirements.find((req) => req.cx === 0 && req.cz === 0)!;
    expect(overlap.level).toBe('FULL');
    expect(overlap.ticketId).toBe('player');
    const entityOnly = requirements.find((req) => req.cx === 2 && req.cz === 1)!;
    expect(entityOnly.level).toBe('ENTITY');
    const blockOverEntity = requirements.find((req) => req.cx === 2 && req.cz === 0)!;
    expect(blockOverEntity.level).toBe('BLOCK');
    expect(manager.requirements()).toEqual(requirements);
    expect(new TicketManager().requirements()).toEqual([]);
    manager.moveTicket('player', 3, 3);
    expect(manager.levelAt(0, 0)).toBe('BLOCK');
    expect(manager.levelAt(3, 3)).toBe('FULL');
    manager.upgradeTicket('portal', 'FULL');
    expect(manager.levelAt(0, 0)).toBe('FULL');
    manager.removeTicket('player');
    expect(manager.getTicket('player')).toBeNull();
    expect(manager.requirements().some((req) => req.cx === 4 && req.cz === 3)).toBe(false);
    manager.removeTicket('portal');
    manager.removeTicket('structure');
    manager.removeTicket('teleport');
    expect(manager.requirements()).toEqual([]);
    const fresh = new TicketManager();
    const trip: ChunkTicket = { id: 'again', kind: 'portal', cx: 0, cz: 0, radius: 0, level: 'ENTITY' };
    fresh.addTicket(trip).addTicket({ ...trip, level: 'BLOCK' });
    expect(fresh.requirements().length).toBe(1);
    expect(fresh.levelAt(0, 0)).toBe('BLOCK');
  });

  it('三等级行为：FULL(blocks=true,entities=true)、BLOCK(true,false)、ENTITY(false,false)、未加载(false,false)', () => {
    expect(ticketLoadFlags('FULL')).toEqual({ blocks: true, entities: true });
    expect(ticketLoadFlags('BLOCK')).toEqual({ blocks: true, entities: false });
    expect(ticketLoadFlags('ENTITY')).toEqual({ blocks: false, entities: false });
    expect(ticketLoadFlags(null)).toEqual({ blocks: false, entities: false });
    expect(ticketLoadFlags(undefined)).toEqual({ blocks: false, entities: false });
  });

  it('WorldTicker 20Hz 两 tick：full=2、block=2、entity=0、null=0；升级立即可刻、移除立即冻结', () => {
    const manager = new TicketManager();
    manager.addTicket({ id: 'full', kind: 'player', cx: 0, cz: 0, radius: 0, level: 'FULL' });
    manager.addTicket({ id: 'block', kind: 'structure', cx: 1, cz: 0, radius: 0, level: 'BLOCK' });
    manager.addTicket({ id: 'entity', kind: 'teleport', cx: 2, cz: 0, radius: 0, level: 'ENTITY' });
    let randomCalls = 0;
    let entityCalls = 0;
    const ticker = new WorldTicker(manager, {
      onRandomTick: () => { randomCalls++; },
      onEntityTick: () => { entityCalls++; },
    });
    expect(WORLD_TICKER_HZ).toBe(20);
    expect(ticker.intervalMs).toBe(50);
    ticker.advance(2);
    expect(ticker.tickCount).toBe(2);
    expect(ticker.randomTicksFor(0, 0)).toBe(2);
    expect(ticker.randomTicksFor(1, 0)).toBe(2);
    expect(ticker.randomTicksFor(2, 0)).toBe(0);
    expect(ticker.randomTicksFor(3, 0)).toBe(0);
    expect(ticker.entityTicksFor(0, 0)).toBe(2);
    expect(ticker.entityTicksFor(1, 0)).toBe(0);
    expect(ticker.entityTicksFor(2, 0)).toBe(0);
    expect(randomCalls).toBe(4);
    expect(entityCalls).toBe(2);
    manager.upgradeTicket('entity', 'BLOCK');
    ticker.tick();
    expect(ticker.randomTicksFor(2, 0)).toBe(1);
    expect(ticker.entityTicksFor(2, 0)).toBe(0);
    manager.removeTicket('block');
    const frozen = ticker.randomTicksFor(1, 0);
    ticker.advance(3);
    expect(ticker.randomTicksFor(1, 0)).toBe(frozen);
    expect(ticker.randomTicksFor(0, 0)).toBe(6);
    expect(ticker.randomTicksFor(2, 0)).toBe(4);
  });
});
