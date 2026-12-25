import { describe, expect, it } from 'vitest';
import { World, TicketManager, ChunkStreamer, WorldTicker, type ChunkColumn } from '../src';

class FakeRenderer {
  readonly chunks = new Set<string>();
  readonly stats = { meshQueue: 0 };
  readonly removed: string[] = [];
  private readonly sectionsByChunk = new Map<string, number>();

  addChunk(cx: number, cz: number, column: ChunkColumn, _world: World): void {
    const key = `${cx},${cz}`;
    this.chunks.add(key);
    let sections = 0;
    for (let si = 0; si < 24; si++) {
      const section = column.sections[si];
      if (section && section.nonAirCount > 0) sections++;
    }
    this.sectionsByChunk.set(key, sections);
  }

  removeChunk(cx: number, cz: number): void {
    const key = `${cx},${cz}`;
    this.chunks.delete(key);
    this.sectionsByChunk.delete(key);
    this.removed.push(key);
  }

  getMeshStats(): { chunks: number; sections: number; quads: number; triangles: number } {
    let sections = 0;
    for (const count of this.sectionsByChunk.values()) sections += count;
    return { chunks: this.chunks.size, sections, quads: 0, triangles: 0 };
  }
}

describe('P2-032 ChunkStreamer 加载/卸载/优先级/预热', () => {
  it('A1 每帧加载预算 1 区块、按 Ticket 优先级、玩家 ticket 随移动更新、出生点预热', () => {
    const world = new World(12345);
    const renderer = new FakeRenderer();
    const manager = new TicketManager();
    const streamer = new ChunkStreamer(world, renderer, manager, { chunksPerFrame: 1, maxMeshQueue: 64 });
    streamer.addPlayerTicket('player', 0.5, 0.5, 1);
    const requirements = manager.requirements();
    expect(requirements.length).toBe(9);
    expect(requirements[0]).toMatchObject({ cx: 0, cz: 0, level: 'FULL', distanceSq: 0 });
    const firstTick = streamer.tick();
    expect(firstTick.loaded).toBe(1);
    expect(streamer.getLoadedChunkKeys()).toEqual(['0,0']);
    const secondTick = streamer.tick();
    expect(secondTick.loaded).toBe(1);
    expect(streamer.loadedChunks.size).toBe(2);
    streamer.clear();
    expect(streamer.loadedChunks.size).toBe(0);
    expect(renderer.chunks.size).toBe(0);
    const prewarmed = streamer.prewarm(0, 0, 1);
    expect(prewarmed).toBe(9);
    expect(streamer.loadedChunks.size).toBe(9);
    expect(streamer.updatePlayerPosition('player', 40.5, 0.5, 1)).toBe(true);
    expect(manager.getTicket('player')).toMatchObject({ cx: 2, cz: 0 });
    const moved = streamer.tick();
    expect(moved.unloaded).toBeGreaterThan(0);
    expect(streamer.loadedChunks.size).toBeLessThanOrEqual(9);
    expect(streamer.updatePlayerPosition('player', 40.5, 0.5, 1)).toBe(false);
  });

  it('A2 确定性 2,400 tick 飞行卸载验证：world/renderer 同步卸载，loadedChunks 与 gpuSections 始终有界', () => {
    const world = new World(12345);
    const renderer = new FakeRenderer();
    const manager = new TicketManager();
    const streamer = new ChunkStreamer(world, renderer, manager, { chunksPerFrame: 1, maxMeshQueue: 64 });
    streamer.addPlayerTicket('player', 0.5, 0.5, 2);
    streamer.prewarm(0, 0, 2);
    const boundChunks = 25;
    const boundSections = 25 * 12;
    expect(streamer.loadedChunks.size).toBe(boundChunks);
    expect(world.stats().chunks).toBe(boundChunks);
    let x = 0.5;
    let maxLoaded = streamer.loadedChunks.size;
    let maxGpu = renderer.getMeshStats().sections;
    let maxWorld = world.stats().chunks;
    let finite = true;
    let tickerTicks = 0;
    for (let tick = 0; tick < 2400; tick++) {
      x += 12 / 20;
      streamer.updatePlayerPosition('player', x, 0.5, 2);
      const result = streamer.tick();
      tickerTicks++;
      if (!Number.isFinite(x) || result.loaded > 1) finite = false;
      const loaded = streamer.loadedChunks.size;
      const gpu = renderer.getMeshStats().sections;
      const worldChunks = world.stats().chunks;
      if (loaded > maxLoaded) maxLoaded = loaded;
      if (gpu > maxGpu) maxGpu = gpu;
      if (worldChunks > maxWorld) maxWorld = worldChunks;
      if (loaded > boundChunks || gpu > boundSections || worldChunks > boundChunks) {
        throw new Error(`越界 tick=${tick} loaded=${loaded} gpu=${gpu} world=${worldChunks}`);
      }
      if (streamer.loadedChunks.size !== renderer.chunks.size || streamer.loadedChunks.size !== world.stats().chunks) {
        throw new Error(`world/renderer 不同步 tick=${tick}`);
      }
    }
    expect(tickerTicks).toBe(2400);
    expect(finite).toBe(true);
    expect(streamer.unloadedTotal).toBeGreaterThan(50);
    expect(renderer.removed.length).toBe(streamer.unloadedTotal);
    expect(renderer.chunks.size).toBe(streamer.loadedChunks.size);
    expect(world.stats().chunks).toBe(streamer.loadedChunks.size);
    expect(maxLoaded).toBeLessThanOrEqual(boundChunks);
    expect(maxWorld).toBeLessThanOrEqual(boundChunks);
    expect(maxGpu).toBeLessThanOrEqual(boundSections);
    expect(streamer.stats().loadedTotal).toBeGreaterThan(50);
    const ticker = new WorldTicker(manager);
    ticker.advance(2);
    expect(ticker.tickCount).toBe(2);
  });
});
