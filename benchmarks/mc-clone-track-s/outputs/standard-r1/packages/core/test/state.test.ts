import { describe, expect, it } from "vitest";
import {
  GAME_STATES,
  GameStateMachine,
  IllegalTransitionError,
  TRANSITIONS,
  countLegalTransitions,
} from "@mc/core";

describe("game state machine", () => {
  it("合法路径 Boot→Menu→Loading→Playing", () => {
    const machine = new GameStateMachine();
    machine.transition("Menu");
    machine.transition("Loading");
    machine.transition("Playing");
    expect(machine.state).toBe("Playing");
    expect(machine.isPlaying).toBe(true);
  });

  it("非法转移抛 IllegalTransitionError 且消息精确", () => {
    const a = new GameStateMachine();
    expect(() => a.transition("Playing")).toThrow(IllegalTransitionError);
    const b = new GameStateMachine();
    expect(() => b.transition("Dead")).toThrow("非法状态转移: Boot -> Dead");
    expect(b.state).toBe("Boot");
  });

  it("转移表 6 个状态、13 条合法边", () => {
    expect(GAME_STATES).toHaveLength(6);
    expect(countLegalTransitions()).toBe(13);
    expect(TRANSITIONS.Boot).toHaveLength(2);
    expect(TRANSITIONS.Menu).toHaveLength(2);
    expect(TRANSITIONS.Loading).toHaveLength(2);
    expect(TRANSITIONS.Playing).toHaveLength(3);
    expect(TRANSITIONS.Paused).toHaveLength(2);
    expect(TRANSITIONS.Dead).toHaveLength(2);
    expect(TRANSITIONS.Boot).not.toContain("Dead");
    expect(TRANSITIONS.Boot).not.toContain("Playing");
  });

  it("history 记录暂停往返+死亡+复活共 6 次转移且取消监听生效", () => {
    const events: string[] = [];
    const boot = new GameStateMachine();
    const offFirst = boot.onTransition((event) => events.push(event));
    boot.transition("Menu");
    expect(events[0]).toBe("Boot>Menu");
    offFirst();
    boot.transition("Loading");
    expect(events).toEqual(["Boot>Menu"]);
    const offSecond = boot.onTransition((event) => events.push(event));
    boot.transition("Playing");
    expect(events).toEqual(["Boot>Menu", "Loading>Playing"]);
    offSecond();

    const machine = new GameStateMachine("Playing");
    machine.transition("Paused");
    machine.transition("Playing");
    machine.transition("Dead");
    machine.transition("Menu");
    machine.transition("Loading");
    machine.transition("Playing");
    expect(machine.history).toEqual([
      "Playing>Paused",
      "Paused>Playing",
      "Playing>Dead",
      "Dead>Menu",
      "Menu>Loading",
      "Loading>Playing",
    ]);
    expect(machine.history).toHaveLength(6);
  });
});

