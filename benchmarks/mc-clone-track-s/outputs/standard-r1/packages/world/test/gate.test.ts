import { describe, expect, it } from "vitest";
import { TicketManager, WorldTicker } from "@mc/world";

describe("P2-031 刻派发与加载等级门", () => {
  it("WorldTicker 20Hz 两 tick：FULL=2、BLOCK=2、ENTITY=0、未加载=0 次随机刻", () => {
    const manager = new TicketManager([
      { id: "full", type: "player", cx: 0, cz: 0, level: "FULL" },
      { id: "block", type: "structure", cx: 1, cz: 0, level: "BLOCK" },
      { id: "entity", type: "portal", cx: 2, cz: 0, level: "ENTITY" },
    ]);
    const ticker = new WorldTicker({ tickets: manager, tickRateHz: 20 });
    expect(ticker.tickRateHz).toBe(20);
    ticker.runTicks(2);
    expect(ticker.stats.ticks).toBe(2);
    expect(ticker.stats.blockTicks.FULL).toBe(2);
    expect(ticker.stats.blockTicks.BLOCK).toBe(2);
    expect(ticker.stats.blockTicks.ENTITY).toBe(0);
    expect(ticker.stats.blockTicks.NONE).toBe(0);
    expect(ticker.stats.entityTicks.FULL).toBe(2);
    expect(ticker.stats.entityTicks.BLOCK).toBe(0);
    expect(ticker.stats.entityTicks.ENTITY).toBe(0);
    expect(manager.gateForChunk(2, 0)).toMatchObject({ blocks: false, entities: false });
    expect(manager.gateForChunk(3, 0)).toMatchObject({
      level: null,
      loaded: false,
      blocks: false,
      entities: false,
    });
  });

  it("ticket 等级提升后立即可刻、移除后立即冻结，重复运行确定", () => {
    const manager = new TicketManager([
      { id: "portal", type: "portal", cx: 0, cz: 0, level: "ENTITY" },
    ]);
    const ticks: string[] = [];
    const ticker = new WorldTicker({
      tickets: manager,
      blockTick: (req) => ticks.push(`${req.cx},${req.cz}:${req.level}`),
    });
    ticker.tick();
    expect(ticker.stats.blockTicks.ENTITY).toBe(0);
    expect(ticks).toEqual([]);
    manager.setTicketLevel("portal", "BLOCK");
    ticker.tick();
    expect(ticker.stats.blockTicks.BLOCK).toBe(1);
    expect(ticks).toEqual(["0,0:BLOCK"]);
    manager.setTicketLevel("portal", "FULL");
    ticker.tick();
    expect(ticker.stats.blockTicks.FULL).toBe(1);
    expect(ticker.stats.entityTicks.FULL).toBe(1);
    expect(ticks).toEqual(["0,0:BLOCK", "0,0:FULL"]);
    manager.removeTicket("portal");
    ticker.runTicks(2);
    expect(ticker.stats.blockTicks.FULL).toBe(1);
    expect(ticks).toHaveLength(2);

    const run = () => {
      const m = new TicketManager([
        { id: "a", type: "player", cx: 0, cz: 0, level: "FULL", radiusChunks: 1 },
      ]);
      const t = new WorldTicker({ tickets: m });
      t.runTicks(3);
      return { stats: t.stats, demand: m.getDemandSet() };
    };
    expect(run()).toEqual(run());
  });
});
