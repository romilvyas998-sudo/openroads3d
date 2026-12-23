import { DEFAULT_SETTINGS, type GameSettings } from '@/app/AppState';

const STORAGE_KEY = 'openroads3d.settings.v1';

/** Persistent offline-safe settings & odometer storage. */
export class StorageService {
  public load(): GameSettings {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS, favoriteSeeds: [...DEFAULT_SETTINGS.favoriteSeeds] };
      const parsed = JSON.parse(raw) as Partial<GameSettings>;
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        favoriteSeeds: Array.isArray(parsed.favoriteSeeds)
          ? parsed.favoriteSeeds
          : [...DEFAULT_SETTINGS.favoriteSeeds],
      };
    } catch {
      return { ...DEFAULT_SETTINGS, favoriteSeeds: [...DEFAULT_SETTINGS.favoriteSeeds] };
    }
  }

  public save(settings: GameSettings): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore quota / privacy mode failures gracefully
    }
  }
}
