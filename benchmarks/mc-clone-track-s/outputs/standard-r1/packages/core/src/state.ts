export type GameState = "Boot" | "Menu" | "Loading" | "Playing" | "Paused" | "Dead";

export const GAME_STATES: readonly GameState[] = [
  "Boot",
  "Menu",
  "Loading",
  "Playing",
  "Paused",
  "Dead",
];

export const TRANSITIONS: Readonly<Record<GameState, readonly GameState[]>> = {
  Boot: ["Menu", "Loading"],
  Menu: ["Loading", "Dead"],
  Loading: ["Playing", "Menu"],
  Playing: ["Paused", "Dead", "Menu"],
  Paused: ["Playing", "Menu"],
  Dead: ["Menu", "Loading"],
};

export class IllegalTransitionError extends Error {
  readonly from: GameState;
  readonly to: GameState;

  constructor(from: GameState, to: GameState) {
    super(`非法状态转移: ${from} -> ${to}`);
    this.name = "IllegalTransitionError";
    this.from = from;
    this.to = to;
  }
}

export type TransitionListener = (event: string, from: GameState, to: GameState) => void;

export class GameStateMachine {
  private current: GameState;
  readonly history: string[] = [];
  private listeners = new Set<TransitionListener>();

  constructor(initial: GameState = "Boot") {
    if (!GAME_STATES.includes(initial)) throw new RangeError(`非法初始状态: ${initial}`);
    this.current = initial;
  }

  get state(): GameState {
    return this.current;
  }

  get isPlaying(): boolean {
    return this.current === "Playing";
  }

  canTransition(to: GameState): boolean {
    return TRANSITIONS[this.current].includes(to);
  }

  transition(to: GameState): void {
    if (!this.canTransition(to)) {
      throw new IllegalTransitionError(this.current, to);
    }
    const from = this.current;
    this.current = to;
    const event = `${from}>${to}`;
    this.history.push(event);
    for (const listener of [...this.listeners]) listener(event, from, to);
  }

  onTransition(listener: TransitionListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export function countLegalTransitions(): number {
  return GAME_STATES.reduce((sum, s) => sum + TRANSITIONS[s].length, 0);
}
