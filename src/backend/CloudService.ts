import type { User } from '@supabase/supabase-js';
import type { BiomeId, GameSettings } from '@/app/AppState';
import type { VehicleId } from '@/vehicle/VehicleRegistry';
import { getSupabaseClient, isSupabaseConfigured } from './SupabaseClient';

export interface DriverProfile {
  id: string;
  display_name: string;
  total_odometer_km: number;
  favorite_biome: BiomeId;
  updated_at?: string;
}

export interface LeaderboardEntry {
  id: string;
  driver_name: string;
  biome: BiomeId;
  vehicle_id: VehicleId;
  distance_km: number;
  top_speed_kmh: number;
  crash_count: number;
  max_crash_severity: number;
  duration_sec: number;
  created_at: string;
}

export interface TripSubmitInput {
  biome: BiomeId;
  vehicleId: VehicleId;
  seed: number;
  distanceKm: number;
  topSpeedKmh: number;
  crashCount: number;
  maxCrashSeverity: number;
  durationSec: number;
}

/** Pure sanitizer for driver display names (1..32 chars, trimmed, safe). */
export function sanitizeDriverName(raw: string): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim().slice(0, 32);
  return cleaned.length > 0 ? cleaned : 'Driver';
}

/** Pure settings merge helper ensuring lifetime odometer never rolls backward. */
export function mergeCloudSettings(
  local: GameSettings,
  cloudSettings: Partial<GameSettings> | null,
  cloudOdometerKm: number,
): GameSettings {
  const mergedOdo = Math.max(local.totalOdometerKm, Number.isFinite(cloudOdometerKm) ? cloudOdometerKm : 0);
  if (!cloudSettings) {
    return { ...local, totalOdometerKm: mergedOdo };
  }
  return {
    ...local,
    ...cloudSettings,
    totalOdometerKm: mergedOdo,
    favoriteSeeds: Array.isArray(cloudSettings.favoriteSeeds)
      ? cloudSettings.favoriteSeeds
      : local.favoriteSeeds,
  };
}

/**
 * Offline-safe Supabase backend service powering:
 * - Player accounts & Auth (email/password)
 * - Cloud-synced settings & lifetime odometer
 * - Global & per-biome leaderboards (distance / top speed)
 * - Per-user trip & crash stats history
 */
export class CloudService {
  public readonly configured = isSupabaseConfigured;
  public user: User | null = null;
  public profile: DriverProfile | null = null;
  private onChangeCb: ((user: User | null, profile: DriverProfile | null) => void) | null = null;

  public onAuthChange(cb: (user: User | null, profile: DriverProfile | null) => void): void {
    this.onChangeCb = cb;
  }

  public async init(): Promise<void> {
    const sb = getSupabaseClient();
    if (!sb) return;

    try {
      const { data } = await sb.auth.getUser();
      this.user = data.user ?? null;
      if (this.user) {
        await this.ensureProfile(this.user);
      }
      this.onChangeCb?.(this.user, this.profile);
    } catch {
      // Offline / network unavailable — keep game playable seamlessly
    }

    sb.auth.onAuthStateChange((_event, session) => {
      this.user = session?.user ?? null;
      if (!this.user) {
        this.profile = null;
        this.onChangeCb?.(null, null);
        return;
      }
      void this.ensureProfile(this.user).then(() => {
        this.onChangeCb?.(this.user, this.profile);
      });
    });
  }

  public getDriverName(): string {
    if (this.profile?.display_name) return this.profile.display_name;
    const metaName = (this.user?.user_metadata as { display_name?: string } | undefined)?.display_name;
    if (metaName) return sanitizeDriverName(metaName);
    if (this.user?.email) return sanitizeDriverName(this.user.email.split('@')[0] ?? 'Driver');
    return 'Driver';
  }

  public async signUp(
    email: string,
    password: string,
    displayName: string,
  ): Promise<{ ok: boolean; message: string; needsEmailConfirm?: boolean }> {
    const sb = getSupabaseClient();
    if (!sb) return { ok: false, message: 'Cloud backend is not configured.' };
    const safeName = sanitizeDriverName(displayName);
    const { data, error } = await sb.auth.signUp({
      email: email.trim(),
      password,
      options: { data: { display_name: safeName } },
    });
    if (error) return { ok: false, message: error.message };
    this.user = data.user ?? null;
    if (data.session && data.user) {
      await this.upsertProfile(data.user.id, safeName, 0, 'alpine');
      this.onChangeCb?.(this.user, this.profile);
      return { ok: true, message: `Welcome, ${safeName}!` };
    }
    return {
      ok: true,
      needsEmailConfirm: true,
      message: 'Account created! Check your email to confirm, then sign in.',
    };
  }

  public async signIn(email: string, password: string): Promise<{ ok: boolean; message: string }> {
    const sb = getSupabaseClient();
    if (!sb) return { ok: false, message: 'Cloud backend is not configured.' };
    const { data, error } = await sb.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) return { ok: false, message: error.message };
    this.user = data.user ?? null;
    if (this.user) {
      await this.ensureProfile(this.user);
      this.onChangeCb?.(this.user, this.profile);
    }
    return { ok: true, message: `Signed in as ${this.getDriverName()}` };
  }

  public async signOut(): Promise<void> {
    const sb = getSupabaseClient();
    if (!sb) return;
    await sb.auth.signOut();
    this.user = null;
    this.profile = null;
    this.onChangeCb?.(null, null);
  }

  public async updateDisplayName(rawName: string): Promise<{ ok: boolean; message: string }> {
    const sb = getSupabaseClient();
    if (!sb || !this.user) return { ok: false, message: 'Sign in first.' };
    const safeName = sanitizeDriverName(rawName);
    const ok = await this.upsertProfile(
      this.user.id,
      safeName,
      this.profile?.total_odometer_km ?? 0,
      this.profile?.favorite_biome ?? 'alpine',
    );
    if (!ok) return { ok: false, message: 'Could not update driver name.' };
    this.onChangeCb?.(this.user, this.profile);
    return { ok: true, message: `Driver name set to ${safeName}` };
  }

  private async ensureProfile(user: User): Promise<void> {
    const sb = getSupabaseClient();
    if (!sb) return;
    const { data } = await sb
      .from('profiles')
      .select('id, display_name, total_odometer_km, favorite_biome, updated_at')
      .eq('id', user.id)
      .maybeSingle();

    if (data) {
      this.profile = data as DriverProfile;
      return;
    }

    const fallbackName = sanitizeDriverName(
      (user.user_metadata as { display_name?: string } | undefined)?.display_name ??
        (user.email?.split('@')[0] ?? 'Driver'),
    );
    await this.upsertProfile(user.id, fallbackName, 0, 'alpine');
  }

  private async upsertProfile(
    id: string,
    displayName: string,
    totalOdometerKm: number,
    favoriteBiome: BiomeId,
  ): Promise<boolean> {
    const sb = getSupabaseClient();
    if (!sb) return false;
    const { data, error } = await sb
      .from('profiles')
      .upsert(
        {
          id,
          display_name: sanitizeDriverName(displayName),
          total_odometer_km: Math.max(0, totalOdometerKm),
          favorite_biome: favoriteBiome,
        },
        { onConflict: 'id' },
      )
      .select('id, display_name, total_odometer_km, favorite_biome, updated_at')
      .single();
    if (error || !data) return false;
    this.profile = data as DriverProfile;
    return true;
  }

  public async pullSettings(local: GameSettings): Promise<GameSettings | null> {
    const sb = getSupabaseClient();
    if (!sb || !this.user) return null;
    try {
      const { data, error } = await sb
        .from('player_settings')
        .select('settings, total_odometer_km')
        .eq('user_id', this.user.id)
        .maybeSingle();
      if (error || !data) return null;
      return mergeCloudSettings(
        local,
        (data.settings as Partial<GameSettings>) ?? null,
        Number(data.total_odometer_km ?? 0),
      );
    } catch {
      return null;
    }
  }

  public async pushSettings(settings: GameSettings): Promise<{ ok: boolean; message: string }> {
    const sb = getSupabaseClient();
    if (!sb || !this.user) return { ok: false, message: 'Sign in to sync settings.' };
    try {
      const { error } = await sb.from('player_settings').upsert(
        {
          user_id: this.user.id,
          settings,
          total_odometer_km: Math.max(0, settings.totalOdometerKm),
        },
        { onConflict: 'user_id' },
      );
      if (error) return { ok: false, message: error.message };
      await this.upsertProfile(
        this.user.id,
        this.getDriverName(),
        Math.max(this.profile?.total_odometer_km ?? 0, settings.totalOdometerKm),
        settings.biome,
      );
      return { ok: true, message: 'Settings & odometer synced to cloud' };
    } catch {
      return { ok: false, message: 'Offline — saved locally only.' };
    }
  }

  public async submitTrip(trip: TripSubmitInput): Promise<{ ok: boolean; message: string }> {
    const sb = getSupabaseClient();
    if (!sb || !this.user) return { ok: false, message: 'Sign in to save trips.' };
    if (trip.distanceKm < 0.05) {
      return { ok: false, message: 'Drive at least 0.05 km to record a trip.' };
    }
    try {
      const { error } = await sb.from('trip_sessions').insert({
        user_id: this.user.id,
        driver_name: this.getDriverName(),
        biome: trip.biome,
        vehicle_id: trip.vehicleId,
        seed: trip.seed,
        distance_km: Number(Math.min(50000, Math.max(0, trip.distanceKm)).toFixed(3)),
        top_speed_kmh: Number(Math.min(500, Math.max(0, trip.topSpeedKmh)).toFixed(1)),
        crash_count: Math.min(10000, Math.max(0, Math.round(trip.crashCount))),
        max_crash_severity: Number(Math.min(1, Math.max(0, trip.maxCrashSeverity)).toFixed(2)),
        duration_sec: Math.max(0, Math.round(trip.durationSec)),
      });
      if (error) return { ok: false, message: error.message };
      return { ok: true, message: `Trip saved (${trip.distanceKm.toFixed(2)} km)` };
    } catch {
      return { ok: false, message: 'Offline — trip not uploaded.' };
    }
  }

  public async fetchLeaderboard(
    biome: BiomeId | 'all' = 'all',
    sortBy: 'distance' | 'speed' = 'distance',
    limit = 20,
  ): Promise<LeaderboardEntry[]> {
    const sb = getSupabaseClient();
    if (!sb) return [];
    try {
      let query = sb
        .from('leaderboard_top_trips')
        .select('id, driver_name, biome, vehicle_id, distance_km, top_speed_kmh, crash_count, max_crash_severity, duration_sec, created_at')
        .limit(limit);
      if (biome !== 'all') {
        query = query.eq('biome', biome);
      }
      query =
        sortBy === 'speed'
          ? query.order('top_speed_kmh', { ascending: false })
          : query.order('distance_km', { ascending: false });

      const { data, error } = await query;
      if (error || !data) return [];
      return data as LeaderboardEntry[];
    } catch {
      return [];
    }
  }

  public async fetchMyTrips(limit = 15): Promise<LeaderboardEntry[]> {
    const sb = getSupabaseClient();
    if (!sb || !this.user) return [];
    try {
      const { data, error } = await sb
        .from('trip_sessions')
        .select('id, driver_name, biome, vehicle_id, distance_km, top_speed_kmh, crash_count, max_crash_severity, duration_sec, created_at')
        .eq('user_id', this.user.id)
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error || !data) return [];
      return data as LeaderboardEntry[];
    } catch {
      return [];
    }
  }
}
