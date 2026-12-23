import { describe, expect, it, vi, beforeEach } from 'vitest';
import { DEFAULT_SETTINGS, type GameSettings } from '@/app/AppState';
import { StorageService } from '@/persistence/StorageService';

describe('Phase 7: UI Settings Persistence & Granular Overrides', () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => store.clear(),
    });
  });

  it('persists all Phase 7 UI, graphics, audio, and control settings across sessions', () => {
    const svc = new StorageService();
    const custom: GameSettings = {
      ...DEFAULT_SETTINGS,
      biome: 'urban',
      vehicleId: 'ev_sedan',
      qualityTier: 'ultra',
      resolutionScaleOverride: 0.85,
      shadowQuality: 'high',
      drawDistanceOverride: 2400,
      textureQuality: 'high',
      volume: 0.4,
      muted: true,
      steerSensitivity: 1.35,
      gyroSensitivity: 1.8,
      gamepadDeadzone: 0.12,
      totalOdometerKm: 128.4,
    };

    svc.save(custom);
    const reloaded = svc.load();

    expect(reloaded.biome).toBe('urban');
    expect(reloaded.vehicleId).toBe('ev_sedan');
    expect(reloaded.qualityTier).toBe('ultra');
    expect(reloaded.resolutionScaleOverride).toBe(0.85);
    expect(reloaded.shadowQuality).toBe('high');
    expect(reloaded.drawDistanceOverride).toBe(2400);
    expect(reloaded.textureQuality).toBe('high');
    expect(reloaded.volume).toBe(0.4);
    expect(reloaded.muted).toBe(true);
    expect(reloaded.steerSensitivity).toBe(1.35);
    expect(reloaded.gyroSensitivity).toBe(1.8);
    expect(reloaded.gamepadDeadzone).toBe(0.12);
    expect(reloaded.totalOdometerKm).toBe(128.4);
  });

  it('falls back safely to valid defaults when localStorage contains corrupt data', () => {
    store.set('openroads3d.settings.v1', '{not-valid-json');
    const svc = new StorageService();
    const loaded = svc.load();
    expect(loaded.biome).toBe(DEFAULT_SETTINGS.biome);
    expect(loaded.vehicleId).toBe(DEFAULT_SETTINGS.vehicleId);
    expect(loaded.shadowQuality).toBe('preset');
    expect(loaded.textureQuality).toBe('preset');
  });
});
