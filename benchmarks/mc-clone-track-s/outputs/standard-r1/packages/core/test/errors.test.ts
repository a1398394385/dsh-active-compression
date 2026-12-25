import { describe, expect, it } from "vitest";
import { capture, install, renderText, setSnapshotProvider } from "@mc/core";

describe("error boundary", () => {
  it("捕获错误并生成 6 字段报告", () => {
    setSnapshotProvider(() => ({ seed: 123, player: { x: 1, y: 64, z: 2 } }));
    try {
      const report = capture(new Error("boom"), {
        state: "Playing",
        context: { renderDistance: 8, where: "test" },
      });
      expect(Object.keys(report).sort()).toEqual(
        ["context", "message", "snapshot", "stack", "state", "time"].sort(),
      );
      expect(report.message).toBe("boom");
      expect(report.state).toBe("Playing");
      expect(report.context.renderDistance).toBe(8);
      expect(report.context.where).toBe("test");
      expect(report.stack).toContain("boom");
      expect(typeof report.time).toBe("number");
      expect(report.snapshot).toEqual({ seed: 123, player: { x: 1, y: 64, z: 2 } });
    } finally {
      setSnapshotProvider(null);
    }
  });

  it("非 Error 输入也能处理", () => {
    const report = capture("字符串错误");
    expect(report.message).toBe("字符串错误");
    expect(report.stack).toContain("字符串错误");
    expect(report.snapshot).toBeNull();
  });

  it("快照钩子进入 report 且 renderText 含世界快照", () => {
    setSnapshotProvider(() => ({ seed: 42, blocks: 7 }));
    try {
      const report = capture(new Error("renderText-test"));
      const text = renderText(report);
      expect(text).toContain("世界快照");
      expect(text).toContain("renderText-test");
      expect(text).toContain('"seed": 42');
    } finally {
      setSnapshotProvider(null);
    }
  });

  it("install 注册 error/unhandledrejection 且监听器抛异常不递归崩溃", () => {
    const listeners = new Map<string, Array<(event: unknown) => void>>();
    const target = {
      addEventListener(type: string, listener: (event: unknown) => void) {
        const list = listeners.get(type) ?? [];
        list.push(listener);
        listeners.set(type, list);
      },
      removeEventListener(type: string, listener: (event: unknown) => void) {
        const list = listeners.get(type) ?? [];
        listeners.set(
          type,
          list.filter((l) => l !== listener),
        );
      },
    };
    let crashes = 0;
    const uninstall = install(target, {
      state: () => "Playing",
      context: () => ({ where: "install-test" }),
      onCrash: () => {
        crashes++;
        throw new Error("onCrash-boom");
      },
    });
    expect(listeners.has("error")).toBe(true);
    expect(listeners.has("unhandledrejection")).toBe(true);
    expect(() => listeners.get("error")![0]!({ error: new Error("e1") })).not.toThrow();
    expect(() => listeners.get("unhandledrejection")![0]!({ reason: "r2" })).not.toThrow();
    expect(crashes).toBe(2);
    uninstall();
    expect(listeners.get("error")).toEqual([]);
    expect(listeners.get("unhandledrejection")).toEqual([]);
  });
});

