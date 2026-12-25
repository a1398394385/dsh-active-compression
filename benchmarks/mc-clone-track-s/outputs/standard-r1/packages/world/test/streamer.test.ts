import { describe, expect, it } from "vitest";
import { CHUNK_SIZE } from "@mc/core";
import { ChunkStreamer, TicketManager } from "@mc/world";

function createHarness() {
  const tickets = new TicketManager();
  const loaded: string[] = [];
  const worldRemoved: string[] = [];
  const rendererRemoved: string[] = [];
  const gpuSections = new Map<string, number>();
  const streamer = new ChunkStreamer<{ id: string }>({
    tickets,
    maxChunksPerFrame: 1,
    playerRadiusChunks: 2,
    loadChunk: (cx, cz) => {
      const chunk = { id: `${cx},${cz}` };
      loaded.push(chunk.id);
      gpuSections.set(chunk.id, 2);
      return chunk;
    },
    sectionCountFor: () => 2,
    onUnload: (_cx, _cz, chunk) => {
      if (chunk) gpuSections.delete(chunk.id);
    },
    worldRemoveChunk: (cx, cz) => worldRemoved.push(`${cx},${cz}`),
    rendererRemoveChunk: (cx, cz) => rendererRemoved.push(`${cx},${cz}`),
  });
  return { tickets, streamer, loaded, worldRemoved, rendererRemoved, gpuSections };
}

describe("P2-032 流式加载与资源卸载", () => {
  it("由 TicketManager 推导需求、每帧预算受控、玩家 ticket 随移动更新并支持出生点预热", () => {
    const h = createHarness();
    const warmed = h.streamer.warmupSpawn();
    expect(warmed).toBe(25);
    expect(h.streamer.loadedChunks).toBe(25);
    expect(h.streamer.pendingCount).toBe(0);
    expect(h.tickets.getTicket("player")).toMatchObject({
      cx: 0,
      cz: 0,
      level: "FULL",
      radiusChunks: 2,
    });
    const stepIdle = h.streamer.step();
    expect(stepIdle.loaded).toBe(0);
    expect(stepIdle.pending).toBe(0);

    h.streamer.setPlayerPosition(2 * CHUNK_SIZE + 3, 0 + 1);
    expect(h.tickets.getTicket("player")).toMatchObject({ cx: 2, cz: 0 });
    expect(h.streamer.loadedChunks).toBe(15);
    expect(h.streamer.pendingCount).toBe(10);
    const first = h.streamer.step();
    expect(first.loaded).toBe(1);
    expect(first.pending).toBe(9);
    expect(h.streamer.pendingCount).toBe(9);
    for (let i = 0; i < 9; i++) h.streamer.step();
    expect(h.streamer.loadedChunks).toBe(25);
    expect(h.streamer.pendingCount).toBe(0);
    expect(h.streamer.gpuSections).toBe(50);

    h.streamer.setPlayerPosition(8 * CHUNK_SIZE, 12 * CHUNK_SIZE);
    expect(h.streamer.loadedChunks).toBe(0);
    expect(h.streamer.pendingCount).toBe(25);
    h.streamer.step();
    expect(h.streamer.loadedChunks).toBe(1);
  });

  it("离开 ticket 范围同时触发 world.removeChunk 与 renderer.removeChunk，2,400 tick 飞行有界且确定", () => {
    const runSimulation = () => {
      const h = createHarness();
      h.streamer.warmupSpawn();
      let maxLoaded = h.streamer.loadedChunks;
      let maxGpuSections = h.streamer.gpuSections;
      let x = 8;
      let z = 8;
      const trace: number[] = [];
      for (let tick = 0; tick < 2400; tick++) {
        z += 0.6;
        x += 0.35;
        h.streamer.setPlayerPosition(x, z);
        h.streamer.step();
        maxLoaded = Math.max(maxLoaded, h.streamer.loadedChunks);
        maxGpuSections = Math.max(maxGpuSections, h.streamer.gpuSections);
        trace.push(h.streamer.loadedChunks * 1000 + h.streamer.gpuSections);
      }
      return {
        maxLoaded,
        maxGpuSections,
        finalLoaded: h.streamer.loadedChunks,
        finalGpuSections: h.streamer.gpuSections,
        loads: h.streamer.stats.loads,
        unloads: h.streamer.stats.unloads,
        worldRemoved: h.worldRemoved.length,
        rendererRemoved: h.rendererRemoved.length,
        worldRemovedKeys: h.worldRemoved,
        rendererRemovedKeys: h.rendererRemoved,
        trace: trace.join(","),
      };
    };
    const a = runSimulation();
    const b = runSimulation();
    console.log(
      JSON.stringify({
        maxLoaded: a.maxLoaded,
        maxGpuSections: a.maxGpuSections,
        finalLoaded: a.finalLoaded,
        loads: a.loads,
        unloads: a.unloads,
      }),
    );
    expect(a.maxLoaded).toBeLessThanOrEqual(25);
    expect(a.maxGpuSections).toBeLessThanOrEqual(50);
    expect(a.finalLoaded).toBeLessThanOrEqual(25);
    expect(a.unloads).toBeGreaterThan(50);
    expect(a.worldRemoved).toBe(a.unloads);
    expect(a.rendererRemoved).toBe(a.unloads);
    expect(a.worldRemoved).toEqual(a.rendererRemoved);
    expect(a.worldRemovedKeys).toEqual(a.rendererRemovedKeys);
    expect(b).toEqual(a);
  });
});
