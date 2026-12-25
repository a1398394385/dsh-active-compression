export const GAME_STATES = ['Boot', 'Menu', 'Loading', 'Playing', 'Paused', 'Dead'] as const;

export type GameState = (typeof GAME_STATES)[number];

export const TRANSITIONS: Record<GameState, readonly GameState[]> = {
  Boot: ['Menu', 'Loading'],
  Menu: ['Loading', 'Playing'],
  Loading: ['Playing', 'Menu'],
  Playing: ['Paused', 'Dead', 'Menu'],
  Paused: ['Playing', 'Menu'],
  Dead: ['Menu', 'Loading'],
};

export class IllegalTransitionError extends Error {
  constructor(
    readonly from: GameState,
    readonly to: GameState,
  ) {
    super(`非法状态转移: ${from} -> ${to}`);
    this.name = 'IllegalTransitionError';
  }
}

export type TransitionListener = (from: GameState, to: GameState) => void;

export class GameStateMachine {
  private current: GameState = 'Boot';
  readonly history: string[] = [];
  private readonly listeners = new Set<TransitionListener>();

  get state(): GameState {
    return this.current;
  }

  get isPlaying(): boolean {
    return this.current === 'Playing';
  }

  canTransition(to: GameState): boolean {
    return TRANSITIONS[this.current].includes(to);
  }

  transition(to: GameState): this {
    if (!this.canTransition(to)) throw new IllegalTransitionError(this.current, to);
    const from = this.current;
    this.current = to;
    this.history.push(`${from}>${to}`);
    for (const listener of [...this.listeners]) listener(from, to);
    return this;
  }

  onTransition(listener: TransitionListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
