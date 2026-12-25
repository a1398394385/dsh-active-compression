// 全局状态机：Boot → Menu → Loading → Playing → Paused → Dead 合法转移表。

export type GameState = 'Boot' | 'Menu' | 'Loading' | 'Playing' | 'Paused' | 'Dead';

export const GAME_STATES: readonly GameState[] = ['Boot', 'Menu', 'Loading', 'Playing', 'Paused', 'Dead'];

export const TRANSITIONS: Record<GameState, readonly GameState[]> = {
  Boot: ['Menu', 'Loading'],
  Menu: ['Loading', 'Boot'],
  Loading: ['Playing', 'Menu'],
  Playing: ['Paused', 'Dead', 'Loading'],
  Paused: ['Playing', 'Menu'],
  Dead: ['Playing', 'Menu'],
};

export class IllegalTransitionError extends Error {
  readonly from: GameState;
  readonly to: GameState;

  constructor(from: GameState, to: GameState) {
    super(`非法状态转移: ${from} -> ${to}`);
    this.name = 'IllegalTransitionError';
    this.from = from;
    this.to = to;
  }
}

export type TransitionListener = (transition: string, from: GameState, to: GameState) => void;

export class StateMachine {
  private current: GameState;
  private readonly listeners = new Set<TransitionListener>();
  readonly history: string[] = [];

  constructor(initial: GameState = 'Boot') {
    this.current = initial;
  }

  get state(): GameState {
    return this.current;
  }

  get isPlaying(): boolean {
    return this.current === 'Playing';
  }

  canTransition(to: GameState): boolean {
    return TRANSITIONS[this.current].includes(to);
  }

  transition(to: GameState): void {
    if (!this.canTransition(to)) throw new IllegalTransitionError(this.current, to);
    const from = this.current;
    this.current = to;
    const label = `${from}>${to}`;
    this.history.push(label);
    for (const listener of [...this.listeners]) listener(label, from, to);
  }

  onTransition(listener: TransitionListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
