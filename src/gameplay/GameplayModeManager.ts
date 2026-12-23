export type GameplayMode = 'on_foot' | 'entering_vehicle' | 'driving' | 'exiting_vehicle';

export type ModeChangeListener = (next: GameplayMode, prev: GameplayMode) => void;

/**
 * Strict finite state machine guaranteeing mutually exclusive gameplay modes.
 * Character controls and vehicle controls can NEVER be active simultaneously.
 */
export class GameplayModeManager {
  private mode: GameplayMode;
  private readonly listeners: ModeChangeListener[] = [];

  constructor(initialMode: GameplayMode = 'driving') {
    this.mode = initialMode;
  }

  public getMode(): GameplayMode {
    return this.mode;
  }

  public isOnFoot(): boolean {
    return this.mode === 'on_foot';
  }

  public isDriving(): boolean {
    return this.mode === 'driving';
  }

  public isTransitioning(): boolean {
    return this.mode === 'entering_vehicle' || this.mode === 'exiting_vehicle';
  }

  public canWalkControl(): boolean {
    return this.mode === 'on_foot';
  }

  public canDriveControl(): boolean {
    return this.mode === 'driving';
  }

  public onChange(cb: ModeChangeListener): () => void {
    this.listeners.push(cb);
    return () => {
      const idx = this.listeners.indexOf(cb);
      if (idx !== -1) this.listeners.splice(idx, 1);
    };
  }

  public setMode(next: GameplayMode): boolean {
    if (this.mode === next) return false;
    const prev = this.mode;
    this.mode = next;
    for (let i = 0; i < this.listeners.length; i++) {
      this.listeners[i](next, prev);
    }
    return true;
  }
}
