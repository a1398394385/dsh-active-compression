import { describe, expect, it } from 'vitest';
import { DiagnosticCollector, LOG_LEVEL_NAMES, Logger } from '@mc/core';

describe('core/diagnostics', () => {
  it('包含固定 5 类内容且 JSON 可解析', () => {
    const logger = new Logger(10);
    logger.setLevel('trace');
    const collector = DiagnosticCollector.attach(logger);
    logger.info('生成完成');
    logger.warn('着色器编译慢');
    expect(collector.collect()).toEqual(['生成完成', '着色器编译慢']);
    expect(LOG_LEVEL_NAMES).toHaveLength(5);
    const parsed = JSON.parse(collector.toJSON()) as Record<string, unknown>;
    expect(Object.keys(parsed)).toHaveLength(5);
    expect(parsed.levels).toEqual(['trace', 'debug', 'info', 'warn', 'error']);
    collector.detach();
  });

  it('日志环形缓冲丢最旧并累计 total', () => {
    const logger = new Logger(3);
    logger.setLevel('trace');
    const collector = DiagnosticCollector.attach(logger);
    for (let i = 0; i < 5; i++) logger.info(`m${i}`);
    expect(collector.total()).toBe(5);
    expect(collector.kept()).toBe(3);
    expect(collector.collect()).toEqual(['m2', 'm3', 'm4']);
    collector.detach();
  });

  it('按级别过滤日志', () => {
    const logger = new Logger(10);
    logger.setLevel('trace');
    const collector = DiagnosticCollector.attach(logger);
    logger.info('info');
    logger.warn('warn');
    logger.error('error');
    expect(collector.collect('warn')).toEqual(['warn', 'error']);
    collector.detach();
  });
});
