export type SignalPhase = 'green' | 'amber' | 'red';

export interface TrafficSignalState {
  main: SignalPhase;
  cross: SignalPhase;
  /** Seconds remaining in the active cycle phase. */
  phaseRemainingSec: number;
}

export const SIGNAL_GREEN_SEC = 12;
export const SIGNAL_AMBER_SEC = 3;
export const SIGNAL_RED_SEC = 9;
export const SIGNAL_CYCLE_SEC = SIGNAL_GREEN_SEC + SIGNAL_AMBER_SEC + SIGNAL_RED_SEC; // 24 s

/**
 * Pure deterministic 3-phase traffic light controller shared across all
 * connected 4-way highway intersections and traffic AI stop-bar logic.
 */
export function getTrafficSignalState(elapsedSec: number): TrafficSignalState {
  const t = ((elapsedSec % SIGNAL_CYCLE_SEC) + SIGNAL_CYCLE_SEC) % SIGNAL_CYCLE_SEC;
  if (t < SIGNAL_GREEN_SEC) {
    return { main: 'green', cross: 'red', phaseRemainingSec: SIGNAL_GREEN_SEC - t };
  }
  if (t < SIGNAL_GREEN_SEC + SIGNAL_AMBER_SEC) {
    return { main: 'amber', cross: 'red', phaseRemainingSec: SIGNAL_GREEN_SEC + SIGNAL_AMBER_SEC - t };
  }
  return { main: 'red', cross: 'green', phaseRemainingSec: SIGNAL_CYCLE_SEC - t };
}
