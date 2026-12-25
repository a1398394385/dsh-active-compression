import { describe, expect, it } from 'vitest';
import { ChunkStreamer, TicketManager, World } from '@mc/world';

describe('world/streamer gate 与流式加载', () => {
  it('ChunkStreamer 由 TicketManager 推导需求、每帧预算 1 区块、玩家 ticket 随移动与出生点预热', () => {
    const manager = new TicketManager({ radii: { player: 1, teleport: 0, structure: 0, portal: 0 } });
    const loads: string[] = []; const worldRemoved: string[] = []; const rendererRemoved: string[] = [];
    const streamer = new ChunkStreamer({
      tickets: manager, playerTicketId: 'p', playerLevel: 'FULL',
      loadChunk: (cx, cz) => { loads.push(`${cx},${cz}`); },
      world: { removeChunk: (cx, cz) => { worldRemoved.push(`${cx},${cz}`); } },
      renderer: { removeChunk: (cx, cz) => { rendererRemoved.push(`${cx},${cz}`); } },
    });
    streamer.ensurePlayerTicket(8, 8);
    const first = streamer.update();
    expect(first.loaded).toEqual([[0, 0]]);
    expect(streamer.stats.loadedChunks).toBe(1);
    expect(streamer.stats.requiredChunks).toBe(9);
    expect(streamer.stats.queuedLoads).toBe(8);
    for (let i = 0; i < 8; i++) streamer.update();
    expect(streamer.stats.loadedChunks).toBe(9);
    expect(streamer.stats.queuedLoads).toBe(0);
    expect(loads).toHaveLength(9);
    expect(streamer.update().loaded).toEqual([]);
    // 玩家移动触发旧区块卸载并同时调用 world.removeChunk 与 renderer.removeChunk
    streamer.updatePlayerPosition(8 + 160, 8);
    const moved = streamer.update();
    expect(moved.unloaded).toHaveLength(9);
    expect(worldRemoved).toHaveLength(9);
    expect(rendererRemoved).toHaveLength(9);
    expect(moved.loaded).toEqual([[10, 0]]);
    expect(streamer.stats.loadedChunks).toBe(1);
    expect(streamer.stats.requiredChunks).toBe(9);
    // 出生点预热
    const manager2 = new TicketManager({ radii: { player: 1, teleport: 0, structure: 0, portal: 0 } });
    const prewarmLoads: string[] = [];
    const streamer2 = new ChunkStreamer({ tickets: manager2, playerTicketId: 'p', loadChunk: (cx, cz) => { prewarmLoads.push(`${cx},${cz}`); }, world: { removeChunk: () => {} }, renderer: { removeChunk: () => {} } });
    const prewarmed = streamer2.prewarmSpawn(8, 8);
    expect(prewarmed).toBe(9);
    expect(streamer2.stats.loadedChunks).toBe(9);
    expect(streamer2.stats.requiredChunks).toBe(9);
    expect(manager2.getTicket('p')?.x).toBe(8);
    const manager3 = new TicketManager({ radii: { player: 1, teleport: 0, structure: 0, portal: 0 } });
    const streamer3 = new ChunkStreamer({ tickets: manager3, loadChunk: () => {}, world: { removeChunk: () => {} } });
    expect(streamer3.prewarmSpawn(8, 8, 3)).toBe(3);
  });

  it('卸载同时触发 world.removeChunk 与 renderer.removeChunk（释放 GPU section）且真实 World 区块被移除', () => {
    const manager = new TicketManager({ radii: { player: 0, teleport: 0, structure: 0, portal: 0 } });
    const world = new World(42);
    let gpuSections = 0; const gpuByChunk = new Map<string, number>();
    const renderer = { removeChunk: (cx: number, cz: number) => { const key = `${cx},${cz}`; gpuSections -= gpuByChunk.get(key) ?? 0; gpuByChunk.delete(key); } };
    const streamer = new ChunkStreamer({
      tickets: manager, playerTicketId: 'p',
      loadChunk: (cx, cz) => { world.genChunk(cx, cz); const key = `${cx},${cz}`; gpuByChunk.set(key, 4); gpuSections += 4; },
      world, renderer,
    });
    streamer.ensurePlayerTicket(8, 8);
    streamer.update();
    expect(world.loadedChunks.size).toBe(1);
    expect(gpuSections).toBe(4);
    streamer.updatePlayerPosition(8 + 160, 8);
    streamer.update();
    expect(world.loadedChunks.size).toBe(1);
    expect(world.chunks.size).toBe(1);
    expect(streamer.stats.worldRemoveCalls).toBe(1);
    expect(streamer.stats.rendererRemoveCalls).toBe(1);
    expect(gpuSections).toBe(4);
    expect(gpuByChunk.has('0,0')).toBe(false);
  });

  it('2,400 tick 加速模拟（飞行等价 2 分钟）loadedChunks 与 gpuSections 始终有界且确定性', () => {
    const run = () => {
      const manager = new TicketManager({ radii: { player: 2, teleport: 0, structure: 0, portal: 0 } });
      const world = new World(42);
      const gpuByChunk = new Map<string, number>(); let gpuSections = 0;
      let maxLoaded = 0; let maxGpu = 0;
      const streamer = new ChunkStreamer({
        tickets: manager, playerTicketId: 'p', playerLevel: 'FULL', loadBudgetPerFrame: 1,
        loadChunk: (cx, cz) => { world.genChunk(cx, cz); const key = `${cx},${cz}`; gpuByChunk.set(key, 4); gpuSections += 4; },
        world,
        renderer: { removeChunk: (cx, cz) => { const key = `${cx},${cz}`; gpuSections -= gpuByChunk.get(key) ?? 0; gpuByChunk.delete(key); } },
      });
      streamer.prewarmSpawn(8, 8);
      for (let tick = 0; tick < 2400; tick++) {
        const px = 8 + tick * 0.6;
        streamer.updatePlayerPosition(px, 8);
        streamer.update();
        if (streamer.stats.loadedChunks > maxLoaded) maxLoaded = streamer.stats.loadedChunks;
        if (gpuSections > maxGpu) maxGpu = gpuSections;
        expect(streamer.stats.loadedChunks).toBeLessThanOrEqual(25);
        expect(gpuSections).toBeLessThanOrEqual(25 * 4);
        expect(world.chunks.size).toBe(streamer.stats.loadedChunks);
        expect(world.loadedChunks.size).toBe(streamer.stats.loadedChunks);
        expect(gpuByChunk.size).toBe(streamer.stats.loadedChunks);
      }
      expect(streamer.stats.worldRemoveCalls).toBe(streamer.stats.rendererRemoveCalls);
      expect(streamer.stats.worldRemoveCalls).toBe(streamer.stats.totalUnloaded);
      return { maxLoaded, maxGpu, loaded: streamer.stats.loadedChunks, totalLoaded: streamer.stats.totalLoaded, removed: streamer.stats.totalUnloaded };
    };
    const first = run();
    const second = run();
    expect(first).toEqual(second);
    expect(first.maxLoaded).toBeLessThanOrEqual(25);
    expect(first.maxGpu).toBeLessThanOrEqual(100);
    expect(first.loaded).toBe(25);
    expect(first.totalLoaded).toBeGreaterThan(100);
    expect(first.removed).toBeGreaterThan(50);
  }, 30000);
});
