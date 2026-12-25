import { describe, expect, it } from 'vitest';
import { GAME_STATES, GameStateMachine, IllegalTransitionError, TRANSITIONS } from '../src/state';

describe('GameStateMachine', () => {
  it('合法路径 Boot→Menu→Loading→Playing', () => {
    const machine = new GameStateMachine();
    machine.transition('Menu');
    machine.transition('Loading');
    machine.transition('Playing');
    expect(machine.state).toBe('Playing');
    expect(machine.isPlaying).toBe(true);
  });

  it('非法转移抛出明确错误', () => {
    const machine = new GameStateMachine();
    expect(() => machine.transition('Playing')).toThrow(IllegalTransitionError);
    expect(() => machine.transition('Dead')).toThrow('非法状态转移: Boot -> Dead');
    expect(machine.state).toBe('Boot');
  });

  it('转移表 6 状态 13 合法边且 history 记录 6 次转移', () => {
    expect(GAME_STATES).toHaveLength(6);
    const counts = GAME_STATES.map((state) => TRANSITIONS[state].length);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(13);
    expect(counts).toEqual([2, 2, 2, 3, 2, 2]);

    const machine = new GameStateMachine();
    machine.transition('Menu');
    machine.transition('Loading');
    machine.transition('Playing');
    machine.transition('Paused');
    machine.transition('Playing');
    machine.transition('Dead');
    machine.transition('Menu');
    machine.transition('Loading');
    machine.transition('Playing');
    const recent = machine.history.slice(-6);
    expect(recent).toHaveLength(6);
    expect(recent).toEqual([
      'Playing>Paused',
      'Paused>Playing',
      'Playing>Dead',
      'Dead>Menu',
      'Menu>Loading',
      'Loading>Playing',
    ]);
  });

  it('onTransition 返回取消函数且取消后不再收事件', () => {
    const machine = new GameStateMachine();
    const events: string[] = [];
    const off = machine.onTransition((from, to) => events.push(`${from}>${to}`));
    machine.transition('Menu');
    expect(events[0]).toBe('Boot>Menu');
    off();
    machine.transition('Loading');
    expect(events).toEqual(['Boot>Menu']);
  });
});
