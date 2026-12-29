import { describe, expect, it } from 'vitest';
import {
  SIGNAL_AMBER_SEC,
  SIGNAL_CYCLE_SEC,
  SIGNAL_GREEN_SEC,
  getTrafficSignalState,
} from '@/world/road/TrafficSignalController';

describe('TrafficSignalController', () => {
  it('cycles smoothly Green -> Amber -> Red on main highway with opposite cross-road signals', () => {
    const g = getTrafficSignalState(2);
    expect(g.main).toBe('green');
    expect(g.cross).toBe('red');

    const a = getTrafficSignalState(SIGNAL_GREEN_SEC + 1);
    expect(a.main).toBe('amber');
    expect(a.cross).toBe('red');

    const r = getTrafficSignalState(SIGNAL_GREEN_SEC + SIGNAL_AMBER_SEC + 2);
    expect(r.main).toBe('red');
    expect(r.cross).toBe('green');

    // Wraps cleanly after full 24 s cycle
    const wrapped = getTrafficSignalState(SIGNAL_CYCLE_SEC + 1);
    expect(wrapped.main).toBe('green');
    expect(wrapped.cross).toBe('red');
  });
});
