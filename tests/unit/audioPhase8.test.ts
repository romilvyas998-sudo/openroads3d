import { describe, expect, it } from 'vitest';
import { computeAudioMix, type AudioFrameInput } from '@/audio/ProceduralAudioEngine';

const BASE_INPUT: AudioFrameInput = {
  rpm: 1500,
  maxRpm: 7200,
  throttle: 0.2,
  brake: 0,
  speedMs: 12,
  skidIntensity: 0,
  offRoad: false,
  rainIntensity: 0,
  isDark: false,
  isEv: false,
  hornActive: false,
  bumpImpulse: 0,
  dt: 1 / 60,
};

describe('Phase 8: Immersive Procedural & Spatial Audio', () => {
  it('scales engine pitch, filter, and gain smoothly with RPM & throttle', () => {
    const low = computeAudioMix({ ...BASE_INPUT, rpm: 1200, throttle: 0.1 }, 'alpine_wind', 1);
    const high = computeAudioMix({ ...BASE_INPUT, rpm: 6400, throttle: 1.0 }, 'alpine_wind', 1);
    expect(high.engineBaseFreq).toBeGreaterThan(low.engineBaseFreq * 2);
    expect(high.engineFilterFreq).toBeGreaterThan(low.engineFilterFreq);
    expect(high.engineGain).toBeGreaterThan(low.engineGain);
  });

  it('produces distinct EV motor pitch profile & lift-off deceleration burble on ICE', () => {
    const iceDecel = computeAudioMix({ ...BASE_INPUT, rpm: 5600, throttle: 0, isEv: false }, 'alpine_wind', 1);
    const evCruise = computeAudioMix({ ...BASE_INPUT, rpm: 4000, speedMs: 30, isEv: true }, 'urban_hum', 1);
    expect(iceDecel.decelBurbleGain).toBeGreaterThan(0);
    expect(evCruise.decelBurbleGain).toBe(0);
    expect(evCruise.engineBaseFreq).toBeGreaterThan(iceDecel.engineBaseFreq);
  });

  it('scales wind rush with speed and raises road crunch when off-road or skidding', () => {
    const slow = computeAudioMix({ ...BASE_INPUT, speedMs: 2 }, 'coastal_surf', 1);
    const fast = computeAudioMix({ ...BASE_INPUT, speedMs: 42 }, 'coastal_surf', 1);
    expect(fast.windGain).toBeGreaterThan(slow.windGain * 10);
    expect(fast.windFreq).toBeGreaterThan(slow.windFreq);

    const tarmac = computeAudioMix({ ...BASE_INPUT, speedMs: 20, offRoad: false }, 'desert_breeze', 1);
    const gravel = computeAudioMix({ ...BASE_INPUT, speedMs: 20, offRoad: true, skidIntensity: 0.8 }, 'desert_breeze', 1);
    expect(gravel.roadGain).toBeGreaterThan(tarmac.roadGain);
    expect(gravel.skidGain).toBeGreaterThan(0);
  });

  it('activates rain bed, spatial coastal surf, and night cricket chorus appropriately', () => {
    const rain = computeAudioMix({ ...BASE_INPUT, rainIntensity: 1, isDark: true }, 'tropical_jungle', 2);
    expect(rain.rainGain).toBeGreaterThan(0.1);
    expect(rain.nightCricketGain).toBe(0); // crickets quiet in heavy rain

    const dryNight = computeAudioMix({ ...BASE_INPUT, rainIntensity: 0, isDark: true }, 'countryside_meadow', 2);
    expect(dryNight.nightCricketGain).toBeGreaterThan(0.01);

    const surf = computeAudioMix(BASE_INPUT, 'coastal_surf', 3.5);
    expect(surf.biomePanX).toBeGreaterThan(0.5);
    expect(surf.biomeGain).toBeGreaterThan(0.04);

    const city = computeAudioMix(BASE_INPUT, 'urban_hum', 1);
    expect(city.biomeFreq).toBeLessThan(200);
  });
});
