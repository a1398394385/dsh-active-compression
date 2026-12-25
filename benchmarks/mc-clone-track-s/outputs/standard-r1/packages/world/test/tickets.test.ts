import { describe, expect, it } from "vitest";
import {
  TICKET_LEVEL_RANK,
  TicketManager,
  gateForLevel,
  type Ticket,
} from "@mc/world";

describe("P2-031 Ticket 系统与需求集合", () => {
  it("需求集合按等级→距离→坐标排序，重叠取最高等级且不重复，move/remove 生效且确定", () => {
    const manager = new TicketManager();
    manager.add({ id: "player", type: "player", cx: 0, cz: 0, level: "FULL", radiusChunks: 1 });
    manager.add({ id: "overlap", type: "structure", cx: 1, cz: 0, level: "BLOCK", radiusChunks: 0 });
    manager.add({ id: "structure", type: "structure", cx: 2, cz: 0, level: "BLOCK", radiusChunks: 0 });
    manager.add({ id: "portal", type: "portal", cx: 3, cz: 0, level: "ENTITY", radiusChunks: 0 });
    manager.add({ id: "teleport", type: "teleport", cx: 0, cz: -2, level: "ENTITY", radiusChunks: 0 });
    const demand = manager.getDemandSet();
    const keys = demand.map((r) => `${r.cx},${r.cz}`);
    expect(new Set(keys).size).toBe(keys.length);
    const overlap = demand.find((r) => r.cx === 1 && r.cz === 0)!;
    expect(overlap).toMatchObject({ cx: 1, cz: 0, level: "FULL", distance: 0 });
    expect(overlap.ticketIds.sort()).toEqual(["overlap", "player"]);
    const blockReq = demand.find((r) => r.cx === 2 && r.cz === 0)!;
    expect(blockReq.level).toBe("BLOCK");
    expect(demand[0]).toMatchObject({ cx: 0, cz: 0, level: "FULL", distance: 0 });
    const fullSelf = demand.find((r) => r.cx === 0 && r.cz === 0)!;
    expect(fullSelf.level).toBe("FULL");
    expect(fullSelf.distance).toBe(0);
    const ranks = demand.map((r) => TICKET_LEVEL_RANK[r.level]);
    for (let i = 1; i < ranks.length; i++) expect(ranks[i]!).toBeLessThanOrEqual(ranks[i - 1]!);
    for (const level of ["FULL", "BLOCK", "ENTITY"] as const) {
      const sameLevel = demand.filter((r) => r.level === level);
      for (let i = 1; i < sameLevel.length; i++) {
        const a = sameLevel[i - 1]!;
        const b = sameLevel[i]!;
        if (a.distance === b.distance) {
          expect(a.cx < b.cx || (a.cx === b.cx && a.cz <= b.cz)).toBe(true);
        } else {
          expect(a.distance).toBeLessThan(b.distance);
        }
      }
    }
    const demandAgain = manager.getDemandSet();
    expect(demandAgain).toEqual(demand);

    const beforeMove = manager.getDemandSet().map((r) => `${r.cx},${r.cz}`);
    manager.moveTicket("portal", 4, 0);
    const afterMove = manager.getDemandSet().map((r) => `${r.cx},${r.cz}`);
    expect(afterMove).not.toEqual(beforeMove);
    expect(afterMove).toContain("4,0");
    expect(afterMove).not.toContain("3,0");

    manager.removeTicket("teleport");
    const afterRemove = manager.getDemandSet();
    expect(afterRemove.some((r) => r.cx === 0 && r.cz === -2)).toBe(false);
    expect(afterRemove.every((r) => !r.ticketIds.includes("teleport"))).toBe(true);
    expect(manager.getDemandSet()).toEqual(manager.getRequirements());
  });

  it("重叠等级取最高且 A2 三等级行为断言正确", () => {
    expect(TICKET_LEVEL_RANK.FULL).toBeGreaterThan(TICKET_LEVEL_RANK.BLOCK);
    expect(TICKET_LEVEL_RANK.BLOCK).toBeGreaterThan(TICKET_LEVEL_RANK.ENTITY);
    expect(gateForLevel("FULL")).toEqual({
      level: "FULL",
      loaded: true,
      blocks: true,
      entities: true,
    });
    expect(gateForLevel("BLOCK")).toEqual({
      level: "BLOCK",
      loaded: true,
      blocks: true,
      entities: false,
    });
    expect(gateForLevel("ENTITY")).toEqual({
      level: "ENTITY",
      loaded: true,
      blocks: false,
      entities: false,
    });
    expect(gateForLevel(null)).toEqual({
      level: null,
      loaded: false,
      blocks: false,
      entities: false,
    });
    const manager = new TicketManager([
      { id: "low", type: "structure", cx: 4, cz: 4, level: "ENTITY" },
      { id: "high", type: "player", cx: 4, cz: 4, level: "FULL" },
    ]);
    const req = manager.getDemandSet().find((r) => r.cx === 4 && r.cz === 4)!;
    expect(req.level).toBe("FULL");
    expect(req.ticketIds.sort()).toEqual(["high", "low"]);
    expect(manager.levelFor(4, 4)).toBe("FULL");
    expect(manager.gateForChunk(4, 4)).toMatchObject({ loaded: true, blocks: true, entities: true });
    expect(manager.gateForChunk(99, 99)).toMatchObject({
      loaded: false,
      blocks: false,
      entities: false,
    });
  });
});
