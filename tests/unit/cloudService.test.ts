import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '@/app/AppState';
import { mergeCloudSettings, sanitizeDriverName } from '@/backend/CloudService';

describe('Supabase Cloud Service Helpers', () => {
  it('sanitizes driver display names safely', () => {
    expect(sanitizeDriverName('  Romil   Vyas  ')).toBe('Romil Vyas');
    expect(sanitizeDriverName('   ')).toBe('Driver');
    expect(sanitizeDriverName('A'.repeat(60)).length).toBe(32);
  });

  it('merges cloud settings while never rolling lifetime odometer backward', () => {
    const local = { ...DEFAULT_SETTINGS, totalOdometerKm: 42.5, biome: 'alpine' as const };
    const mergedLowerCloud = mergeCloudSettings(local, { biome: 'urban' }, 12.0);
    expect(mergedLowerCloud.biome).toBe('urban');
    expect(mergedLowerCloud.totalOdometerKm).toBe(42.5);

    const mergedHigherCloud = mergeCloudSettings(local, { speedUnits: 'mph' }, 108.4);
    expect(mergedHigherCloud.speedUnits).toBe('mph');
    expect(mergedHigherCloud.totalOdometerKm).toBe(108.4);
  });
});
