import { describe, expect, it } from 'vitest';
import { GAME_STATES, IllegalTransitionError, StateMachine, TRANSITIONS } from '@mc/core';

describe('core/state', () => {
  it('合法路径 Boot→Menu→Loading→Playing', () => {
    const machine = new StateMachine();
    machine.transition('Menu');
    machine.transition('Loading');
    machine.transition('Playing');
    expect(machine.state).toBe('Playing');
    expect(machine.isPlaying).toBe(true);
  });

  it('非法转移抛 IllegalTransitionError 且错误消息精确', () => {
    const machine = new StateMachine();
    expect(() => machine.transition('Playing')).toThrow(IllegalTransitionError);
    let message = '';
    try {
      machine.transition('Dead');
    } catch (error) {
      if (error instanceof Error) message = error.message;
    }
    expect(message).toBe('非法状态转移: Boot -> Dead');
  });

  it('转移表 6 状态 13 条合法边且 history 记录 6 次转移', () => {
    expect(GAME_STATES).toHaveLength(6);
    const expectedEdges: Record<string, number> = { Boot: 2, Menu: 2, Loading: 2, Playing: 3, Paused: 2, Dead: 2 };
    let edgeCount = 0;
    for (const state of GAME_STATES) {
      expect(TRANSITIONS[state]).toHaveLength(expectedEdges[state] as number);
      edgeCount += TRANSITIONS[state].length;
    }
    expect(edgeCount).toBe(13);
    const machine = new StateMachine();
    machine.transition('Loading');
    machine.transition('Playing');
    machine.transition('Paused');
    machine.transition('Playing');
    machine.transition('Dead');
    machine.transition('Playing');
    expect(machine.history).toHaveLength(6);
    expect(machine.history).toEqual([
      'Boot>Loading',
      'Loading>Playing',
      'Playing>Paused',
      'Paused>Playing',
      'Playing>Dead',
      'Dead>Playing',
    ]);
  });

  it('onTransition 返回取消函数且取消后不再收事件', () => {
    const machine = new StateMachine();
    const seen: string[] = [];
    const off = machine.onTransition((label) => seen.push(label));
    machine.transition('Menu');
    off();
    machine.transition('Loading');
    expect(seen[0]).toBe('Boot>Menu');
    expect(seen).toHaveLength(1);
  });
});
