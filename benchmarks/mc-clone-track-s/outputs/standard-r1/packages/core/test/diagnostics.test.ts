import { describe, expect, it } from "vitest";
import {
  DIAGNOSTIC_CATEGORIES,
  DiagnosticCollector,
  LogRingBuffer,
  Logger,
} from "@mc/core";

describe("log diagnostics", () => {
  it("包含固定 5 类内容且 JSON 可解析", () => {
    const logger = new Logger(10);
    logger.setLevel("trace");
    const collector = DiagnosticCollector.attach(logger);
    logger.info("生成完成");
    logger.warn("着色器编译慢");
    expect(collector.collect()).toEqual(["生成完成", "着色器编译慢"]);
    const snapshot = collector.snapshot();
    expect(Object.keys(snapshot)).toEqual([...DIAGNOSTIC_CATEGORIES]);
    expect(DIAGNOSTIC_CATEGORIES).toHaveLength(5);
    const parsed = JSON.parse(collector.toJSON()) as {
      logs: Array<{ level: string; message: string }>;
    };
    expect(parsed.logs.map((l) => l.message)).toEqual(["生成完成", "着色器编译慢"]);
    expect(parsed.logs.map((l) => l.level)).toEqual(["info", "warn"]);
    collector.detach();
    logger.info("detach 后不再收集");
    expect(collector.collect()).toEqual(["生成完成", "着色器编译慢"]);
  });

  it("日志环形缓冲丢最旧并累计 total", () => {
    const ring = new LogRingBuffer(3);
    for (let i = 0; i < 5; i++) {
      ring.push({ level: "info", message: `m${i}`, time: i });
    }
    expect(ring.total).toBe(5);
    expect(ring.kept).toBe(3);
    expect(ring.entries().map((e) => e.message)).toEqual(["m2", "m3", "m4"]);
  });

  it("按级别过滤日志", () => {
    const logger = new Logger(10);
    logger.setLevel("trace");
    const collector = DiagnosticCollector.attach(logger);
    logger.trace("trace");
    logger.debug("debug");
    logger.info("info");
    logger.warn("warn");
    logger.error("error");
    expect(collector.collect("warn")).toEqual(["warn", "error"]);
    expect(collector.collect("error")).toEqual(["error"]);
    expect(collector.collect("trace")).toEqual(["trace", "debug", "info", "warn", "error"]);
    collector.detach();
  });
});

