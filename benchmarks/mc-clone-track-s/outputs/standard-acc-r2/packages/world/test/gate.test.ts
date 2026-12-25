import { describe, expect, it } from 'vitest';
import { TicketManager, WorldTicker, WORLD_TICKER_HZ, ticketLoadFlags } from '../src';

describe('P2-031 加载等级门禁与 20Hz 刻派发', () => {
  it('FULL/BLOCK/ENTITY/未加载 的门禁标志与刻派发一致，升级/移除即时生效', () => {
    const manager = new TicketManager();
    manager.addTicket({ id: 'p', kind: 'player', cx: 0, cz: 0, radius: 0, level: 'ENTITY' });
    const ticker = new WorldTicker(manager);
    expect(WORLD_TICKER_HZ).toBe(20);
    expect(ticker.intervalMs).toBe(50);
    ticker.tick();
    expect(ticker.randomTicksFor(0, 0)).toBe(0);
    expect(ticker.entityTicksFor(0, 0)).toBe(0);
    manager.upgradeTicket('p', 'BLOCK');
    ticker.tick();
    expect(ticker.randomTicksFor(0, 0)).toBe(1);
    expect(ticker.entityTicksFor(0, 0)).toBe(0);
    manager.upgradeTicket('p', 'FULL');
    ticker.tick();
    expect(ticker.randomTicksFor(0, 0)).toBe(2);
    expect(ticker.entityTicksFor(0, 0)).toBe(1);
    expect(ticketLoadFlags('FULL').blocks && ticketLoadFlags('FULL').entities).toBe(true);
    expect(ticketLoadFlags('BLOCK').blocks && !ticketLoadFlags('BLOCK').entities).toBe(true);
    expect(!ticketLoadFlags('ENTITY').blocks && !ticketLoadFlags('ENTITY').entities).toBe(true);
    manager.removeTicket('p');
    ticker.tick();
    expect(ticker.randomTicksFor(0, 0)).toBe(2);
    expect(ticker.entityTicksFor(0, 0)).toBe(1);
    expect(manager.requirements()).toEqual([]);
  });
});
