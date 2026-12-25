import { describe, expect, it } from 'vitest';
import { DiagnosticCollector } from '../src/diagnostics';
import { Logger } from '../src/log';
import { Profiler } from '../src/profiler';

describe('诊断、日志与性能打点', () => {
  it('包含固定 5 类内容且 JSON 可解析', () => {
    const logger = new Logger(10);
    logger.setLevel('trace');
    const collector = new DiagnosticCollector(10);
    const detach = collector.attach(logger);
    logger.info('world', '生成完成', { chunks: 4 });
    logger.warn('render', '着色器编译慢', { ms: 120 });
    const entries = collector.entries();
    expect(entries.map((entry) => entry.message)).toEqual(['生成完成', '着色器编译慢']);
    for (const entry of entries) {
      const parsed = JSON.parse(JSON.stringify(entry)) as Record<string, unknown>;
      expect(Object.keys(parsed).sort()).toEqual(['data', 'level', 'message', 'scope', 'time']);
      expect(typeof parsed.time).toBe('number');
      expect(typeof parsed.level).toBe('string');
      expect(typeof parsed.scope).toBe('string');
      expect(typeof parsed.message).toBe('string');
      expect(typeof parsed.data).toBe('object');
    }
    detach();
    logger.info('world', '不应捕获');
    expect(collector.entries()).toHaveLength(2);
  });

  it('日志环形缓冲丢最旧并累计 total', () => {
    const logger = new Logger(10);
    logger.setLevel('trace');
    const collector = new DiagnosticCollector(3);
    collector.attach(logger);
    for (let i = 0; i < 5; i++) logger.info('ring', `m${i}`);
    expect(collector.ring.total).toBe(5);
    const kept = collector.entries().map((entry) => entry.message);
    expect(kept).toEqual(['m2', 'm3', 'm4']);
  });

  it('按级别过滤日志', () => {
    const logger = new Logger(10);
    logger.setLevel('trace');
    const collector = new DiagnosticCollector(10);
    collector.attach(logger);
    const levels = ['trace', 'debug', 'info', 'warn', 'error'] as const;
    for (const level of levels) logger.log(level, 'filter', level);
    expect(collector.collect('warn').map((entry) => entry.level)).toEqual(['warn', 'error']);
    expect(collector.collect('error').map((entry) => entry.message)).toEqual(['error']);
  });

  it('profiler 提供 7 个方法与 ScopeStat 统计', () => {
    const profiler = new Profiler();
    profiler.begin('manual');
    expect(profiler.end('manual')).toBeGreaterThanOrEqual(0);
    profiler.record('render', 2);
    profiler.record('render', 4);
    const returned = profiler.time('work', () => 123);
    expect(returned).toBe(123);
    const render = profiler.get('render');
    expect(render).toBeDefined();
    expect(render!.calls).toBe(2);
    expect(render!.last).toBe(4);
    expect(render!.avg).toBe(3);
    expect(render!.max).toBe(4);
    const snapshot = profiler.snapshot();
    expect(Object.keys(snapshot).sort()).toEqual(['manual', 'render', 'work']);
    profiler.reset();
    expect(profiler.get('render')).toBeUndefined();
    expect(profiler.snapshot()).toEqual({});
  });
});
