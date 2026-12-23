import { clamp, lerp } from '@/core/math/mathUtils';
import type { AmbientSoundProfile } from '@/world/terrain/BiomeRegistry';

export interface AudioFrameInput {
  rpm: number;
  maxRpm: number;
  throttle: number;
  brake: number;
  speedMs: number;
  skidIntensity: number;
  offRoad: boolean;
  rainIntensity: number;
  isDark: boolean;
  isEv: boolean;
  hornActive: boolean;
  bumpImpulse: number;
  dt: number;
}

export interface ComputedAudioMix {
  engineBaseFreq: number;
  engineHarmonicRatio: number;
  engineFilterFreq: number;
  engineGain: number;
  decelBurbleGain: number;
  windFreq: number;
  windGain: number;
  roadFreq: number;
  roadGain: number;
  skidGain: number;
  rainGain: number;
  nightCricketGain: number;
  biomeFreq: number;
  biomeQ: number;
  biomeGain: number;
  biomePanX: number;
}

/**
 * Pure deterministic audio synthesis curve calculator.
 * Testable in Node/Vitest without requiring a browser AudioContext.
 */
export function computeAudioMix(
  inp: AudioFrameInput,
  profile: AmbientSoundProfile,
  ambientPhase: number,
): ComputedAudioMix {
  const rpmRatio = clamp(inp.rpm / Math.max(100, inp.maxRpm), 0, 1.12);
  const speedRatio = clamp(inp.speedMs / 55, 0, 1.25);

  // Distinct powertrain voice: EV turbine whine vs ICE multi-harmonic rumble
  const engineBaseFreq = inp.isEv
    ? 180 + speedRatio * 740
    : 42 + rpmRatio * 158;
  const engineHarmonicRatio = inp.isEv ? 1.5 : 2.02;
  const engineFilterFreq = inp.isEv
    ? 600 + speedRatio * 1800
    : 180 + rpmRatio * 880 + inp.throttle * 420;
  const engineGain = inp.isEv
    ? 0.015 + speedRatio * 0.055 + inp.throttle * 0.03
    : 0.048 + inp.throttle * 0.11 + rpmRatio * 0.065;

  // Lift-off deceleration burble/intake cut when off throttle at higher RPM
  const decelBurbleGain =
    !inp.isEv && inp.throttle < 0.08 && rpmRatio > 0.42
      ? clamp((rpmRatio - 0.42) * 0.12, 0, 0.065)
      : 0;

  // Speed-based wind rush
  const windFreq = 210 + speedRatio * 1080;
  const windGain = speedRatio * speedRatio * 0.15;

  // Road hum / off-road gravel crunch / high-slip tire squeal
  const tarmacHum = clamp(speedRatio * 0.065, 0, 0.07);
  const gravelNoise = inp.offRoad ? clamp(speedRatio * 0.22, 0, 0.24) : 0;
  const roadFreq = inp.offRoad ? 620 : 380 + speedRatio * 480;
  const roadGain = Math.max(tarmacHum, gravelNoise);
  const skidGain = clamp(inp.skidIntensity * 0.14, 0, 0.16);

  const rainGain = clamp(inp.rainIntensity, 0, 1) * 0.15;

  // Night-time cricket chorus (softly fades in when dark & not pouring rain or downtown)
  const cricketAllowed = inp.isDark && inp.rainIntensity < 0.3 && profile !== 'urban_hum' && profile !== 'alpine_wind';
  const cricketPulse = 0.5 + 0.5 * Math.sin(ambientPhase * 18.0);
  const nightCricketGain = cricketAllowed ? 0.022 + cricketPulse * 0.018 : 0;

  // Biome ambient environmental bed + gentle spatial pan
  let biomeFreq = 480;
  let biomeQ = 1.2;
  let biomeGain = 0.03;
  let biomePanX = 0;

  switch (profile) {
    case 'coastal_surf': {
      const wave = 0.5 + 0.5 * Math.sin(ambientPhase * 0.72);
      biomeFreq = 210 + wave * 360;
      biomeQ = 0.6;
      biomeGain = 0.048 + wave * 0.072;
      biomePanX = 0.65; // Ocean sits to the coastal flank
      break;
    }
    case 'tropical_jungle': {
      const pulse = 0.5 + 0.5 * Math.sin(ambientPhase * 3.1);
      biomeFreq = 1650 + pulse * 950;
      biomeQ = 2.0;
      biomeGain = 0.024 + pulse * 0.022;
      biomePanX = Math.sin(ambientPhase * 0.25) * 0.5;
      break;
    }
    case 'urban_hum': {
      biomeFreq = 165;
      biomeQ = 0.9;
      biomeGain = 0.068;
      biomePanX = 0;
      break;
    }
    case 'desert_breeze': {
      const gust = 0.5 + 0.5 * Math.sin(ambientPhase * 0.45);
      biomeFreq = 480 + gust * 290;
      biomeQ = 1.9;
      biomeGain = 0.032 + gust * 0.038;
      biomePanX = Math.sin(ambientPhase * 0.3) * 0.6;
      break;
    }
    case 'countryside_meadow': {
      const breeze = 0.5 + 0.5 * Math.sin(ambientPhase * 0.65);
      biomeFreq = 720 + breeze * 360;
      biomeQ = 0.7;
      biomeGain = 0.024 + breeze * 0.022;
      biomePanX = Math.sin(ambientPhase * 0.2) * 0.45;
      break;
    }
    case 'alpine_wind':
    default: {
      const whistle = 0.5 + 0.5 * Math.sin(ambientPhase * 0.52);
      biomeFreq = 560 + whistle * 460;
      biomeQ = 2.7;
      biomeGain = 0.034 + whistle * 0.044;
      biomePanX = Math.sin(ambientPhase * 0.18) * 0.55;
      break;
    }
  }

  return {
    engineBaseFreq,
    engineHarmonicRatio,
    engineFilterFreq,
    engineGain,
    decelBurbleGain,
    windFreq,
    windGain,
    roadFreq,
    roadGain,
    skidGain,
    rainGain,
    nightCricketGain,
    biomeFreq,
    biomeQ,
    biomeGain,
    biomePanX,
  };
}

/**
 * 100% procedural Web Audio spatial driving & environmental soundscape engine.
 * - Zero audio downloads (instant load, 100% offline PWA safe)
 * - Autoplay-policy safe (creates AudioContext strictly after first user gesture)
 * - Fixed bounded node graph (<= 10 persistent voices; capped one-shot thunder/bird/bump voices)
 * - Spatial PannerNode positioning for engine, coastal surf, thunder, forest birds, and night crickets
 */
export class ProceduralAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineBusGain: GainNode | null = null;
  private ambienceBusGain: GainNode | null = null;

  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineSubOsc: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;

  private skidOsc: OscillatorNode | null = null;
  private skidGain: GainNode | null = null;

  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  private roadFilter: BiquadFilterNode | null = null;
  private roadGain: GainNode | null = null;

  private rainGain: GainNode | null = null;
  private biomeFilter: BiquadFilterNode | null = null;
  private biomeGain: GainNode | null = null;
  private biomePanner: PannerNode | null = null;

  private cricketOsc: OscillatorNode | null = null;
  private cricketGain: GainNode | null = null;

  private hornGain: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;

  private unlocked = false;
  private volume = 0.65;
  private engineVolume = 0.85;
  private ambienceVolume = 0.75;
  private muted = false;
  private biomeProfile: AmbientSoundProfile = 'alpine_wind';
  private ambientPhase = 0;

  // Bounded cooldowns for intermittent spatial one-shots
  private thunderCooldown = 9.0;
  private birdCooldown = 5.0;
  private bumpCooldown = 0;
  private lastCrashTime = -1;

  public unlock(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    try {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      this.masterGain = ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;
      this.masterGain.connect(ctx.destination);

      this.engineBusGain = ctx.createGain();
      this.engineBusGain.gain.value = this.engineVolume;
      this.engineBusGain.connect(this.masterGain);

      this.ambienceBusGain = ctx.createGain();
      this.ambienceBusGain.gain.value = this.ambienceVolume;
      this.ambienceBusGain.connect(this.masterGain);

      // Spatial panner helper (gracefully skips if unsupported)
      const makePanner = (x: number, y: number, z: number): AudioNode => {
        if (typeof ctx.createPanner !== 'function') return this.ambienceBusGain!;
        const p = ctx.createPanner();
        p.panningModel = 'equalpower';
        p.positionX.value = x;
        p.positionY.value = y;
        p.positionZ.value = z;
        return p;
      };

      // Shared white-noise buffer
      const bufSize = ctx.sampleRate * 2;
      this.noiseBuf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      const data = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;

      const makeNoiseLoop = () => {
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        src.loop = true;
        src.start();
        return src;
      };

      // 1) Engine synth (dual harmonic + subtle sub-bass) panned slightly forward
      this.engineFilter = ctx.createBiquadFilter();
      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 280;
      this.engineFilter.Q.value = 1.6;
      this.engineGain = ctx.createGain();
      this.engineGain.gain.value = 0;

      const engPan = makePanner(0, -0.4, 1.8);
      if (engPan !== this.ambienceBusGain) engPan.connect(this.engineBusGain);

      this.engineOsc1 = ctx.createOscillator();
      this.engineOsc1.type = 'sawtooth';
      this.engineOsc1.frequency.value = 55;
      this.engineOsc2 = ctx.createOscillator();
      this.engineOsc2.type = 'triangle';
      this.engineOsc2.frequency.value = 110;
      this.engineSubOsc = ctx.createOscillator();
      this.engineSubOsc.type = 'sine';
      this.engineSubOsc.frequency.value = 27.5;

      const subGain = ctx.createGain();
      subGain.gain.value = 0.25;
      this.engineOsc1.connect(this.engineFilter);
      this.engineOsc2.connect(this.engineFilter);
      this.engineSubOsc.connect(subGain);
      subGain.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(engPan === this.ambienceBusGain ? this.engineBusGain : engPan);
      this.engineOsc1.start();
      this.engineOsc2.start();
      this.engineSubOsc.start();

      // 2) Tire squeal harmonic
      this.skidOsc = ctx.createOscillator();
      this.skidOsc.type = 'triangle';
      this.skidOsc.frequency.value = 840;
      const skidFilter = ctx.createBiquadFilter();
      skidFilter.type = 'bandpass';
      skidFilter.frequency.value = 1400;
      skidFilter.Q.value = 4.5;
      this.skidGain = ctx.createGain();
      this.skidGain.gain.value = 0;
      this.skidOsc.connect(skidFilter);
      skidFilter.connect(this.skidGain);
      this.skidGain.connect(this.engineBusGain);
      this.skidOsc.start();

      // 3) Speed-mapped wind rush
      const windSrc = makeNoiseLoop();
      this.windFilter = ctx.createBiquadFilter();
      this.windFilter.type = 'bandpass';
      this.windFilter.frequency.value = 420;
      this.windFilter.Q.value = 0.65;
      this.windGain = ctx.createGain();
      this.windGain.gain.value = 0;
      windSrc.connect(this.windFilter);
      this.windFilter.connect(this.windGain);
      this.windGain.connect(this.ambienceBusGain);

      // 4) Tire/road hum & gravel crunch
      const roadSrc = makeNoiseLoop();
      this.roadFilter = ctx.createBiquadFilter();
      this.roadFilter.type = 'bandpass';
      this.roadFilter.frequency.value = 600;
      this.roadFilter.Q.value = 1.0;
      this.roadGain = ctx.createGain();
      this.roadGain.gain.value = 0;
      roadSrc.connect(this.roadFilter);
      this.roadFilter.connect(this.roadGain);
      this.roadGain.connect(this.engineBusGain);

      // 5) Rain ambience
      const rainSrc = makeNoiseLoop();
      const rainFilter = ctx.createBiquadFilter();
      rainFilter.type = 'lowpass';
      rainFilter.frequency.value = 1900;
      this.rainGain = ctx.createGain();
      this.rainGain.gain.value = 0;
      rainSrc.connect(rainFilter);
      rainFilter.connect(this.rainGain);
      this.rainGain.connect(this.ambienceBusGain);

      // 6) Spatialized biome ambient bed (ocean surf / jungle / desert / alpine / meadow / urban hum)
      const biomeSrc = makeNoiseLoop();
      this.biomeFilter = ctx.createBiquadFilter();
      this.biomeFilter.type = 'bandpass';
      this.biomeFilter.frequency.value = 340;
      this.biomeFilter.Q.value = 0.8;
      this.biomeGain = ctx.createGain();
      this.biomeGain.gain.value = 0.03;
      if (typeof ctx.createPanner === 'function') {
        this.biomePanner = ctx.createPanner();
        this.biomePanner.panningModel = 'equalpower';
        this.biomePanner.connect(this.ambienceBusGain);
        biomeSrc.connect(this.biomeFilter);
        this.biomeFilter.connect(this.biomeGain);
        this.biomeGain.connect(this.biomePanner);
      } else {
        biomeSrc.connect(this.biomeFilter);
        this.biomeFilter.connect(this.biomeGain);
        this.biomeGain.connect(this.ambienceBusGain);
      }

      // 7) Subtle night-time cricket chorus
      this.cricketOsc = ctx.createOscillator();
      this.cricketOsc.type = 'sine';
      this.cricketOsc.frequency.value = 4150;
      this.cricketGain = ctx.createGain();
      this.cricketGain.gain.value = 0;
      this.cricketOsc.connect(this.cricketGain);
      this.cricketGain.connect(this.ambienceBusGain);
      this.cricketOsc.start();

      // 8) Dual-tone car horn
      this.hornGain = ctx.createGain();
      this.hornGain.gain.value = 0;
      const hornOsc1 = ctx.createOscillator();
      hornOsc1.type = 'sawtooth';
      hornOsc1.frequency.value = 392;
      const hornOsc2 = ctx.createOscillator();
      hornOsc2.type = 'sawtooth';
      hornOsc2.frequency.value = 494;
      const hornFilter = ctx.createBiquadFilter();
      hornFilter.type = 'lowpass';
      hornFilter.frequency.value = 1400;
      hornOsc1.connect(hornFilter);
      hornOsc2.connect(hornFilter);
      hornFilter.connect(this.hornGain);
      this.hornGain.connect(this.engineBusGain);
      hornOsc1.start();
      hornOsc2.start();

      this.unlocked = true;
    } catch {
      this.unlocked = false;
    }
  }

  public setAmbientProfile(profile: AmbientSoundProfile): void {
    this.biomeProfile = profile;
  }

  public setVolume(vol: number, muted: boolean, engineVol = this.engineVolume, ambienceVol = this.ambienceVolume): void {
    this.volume = clamp(vol, 0, 1);
    this.engineVolume = clamp(engineVol, 0, 1);
    this.ambienceVolume = clamp(ambienceVol, 0, 1);
    this.muted = muted;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.masterGain?.gain.setTargetAtTime(muted ? 0 : this.volume, t, 0.05);
    this.engineBusGain?.gain.setTargetAtTime(this.engineVolume, t, 0.05);
    this.ambienceBusGain?.gain.setTargetAtTime(this.ambienceVolume, t, 0.05);
  }

  public setSuspended(suspended: boolean): void {
    if (!this.ctx) return;
    if (suspended && this.ctx.state === 'running') void this.ctx.suspend();
    else if (!suspended && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  public update(inp: AudioFrameInput): void {
    if (!this.unlocked || !this.ctx) return;
    const t = this.ctx.currentTime;
    this.ambientPhase += Math.max(0.004, Math.min(0.1, inp.dt));

    const mix = computeAudioMix(inp, this.biomeProfile, this.ambientPhase);

    this.engineOsc1?.frequency.setTargetAtTime(mix.engineBaseFreq, t, 0.03);
    this.engineOsc2?.frequency.setTargetAtTime(mix.engineBaseFreq * mix.engineHarmonicRatio, t, 0.03);
    this.engineSubOsc?.frequency.setTargetAtTime(mix.engineBaseFreq * 0.5, t, 0.04);
    this.engineFilter?.frequency.setTargetAtTime(mix.engineFilterFreq, t, 0.05);
    this.engineGain?.gain.setTargetAtTime(mix.engineGain + mix.decelBurbleGain, t, 0.05);

    this.skidOsc?.frequency.setTargetAtTime(760 + inp.skidIntensity * 320, t, 0.04);
    this.skidGain?.gain.setTargetAtTime(mix.skidGain, t, 0.04);

    this.windFilter?.frequency.setTargetAtTime(mix.windFreq, t, 0.08);
    this.windGain?.gain.setTargetAtTime(mix.windGain, t, 0.08);

    this.roadFilter?.frequency.setTargetAtTime(mix.roadFreq, t, 0.06);
    this.roadGain?.gain.setTargetAtTime(mix.roadGain, t, 0.05);

    this.rainGain?.gain.setTargetAtTime(mix.rainGain, t, 0.25);

    this.biomeFilter?.frequency.setTargetAtTime(mix.biomeFreq, t, 0.28);
    this.biomeFilter?.Q.setTargetAtTime(mix.biomeQ, t, 0.25);
    this.biomeGain?.gain.setTargetAtTime(mix.biomeGain, t, 0.25);
    if (this.biomePanner) {
      this.biomePanner.positionX.setTargetAtTime(mix.biomePanX, t, 0.35);
    }

    this.cricketGain?.gain.setTargetAtTime(mix.nightCricketGain, t, 0.12);
    this.hornGain?.gain.setTargetAtTime(inp.hornActive ? 0.12 : 0, t, 0.02);

    // Bounded spatial one-shot: suspension bump
    if (this.bumpCooldown > 0) this.bumpCooldown -= inp.dt;
    if (inp.bumpImpulse > 0.28 && this.bumpCooldown <= 0) {
      this.playBump(inp.bumpImpulse);
      this.bumpCooldown = 0.25;
    }

    // Bounded spatial one-shot: rolling distant thunder during rain
    if (inp.rainIntensity > 0.5) {
      this.thunderCooldown -= inp.dt;
      if (this.thunderCooldown <= 0) {
        this.playThunder();
        this.thunderCooldown = 14 + Math.random() * 18;
      }
    }

    // Bounded spatial one-shot: distant daytime birdsong in forest & countryside
    const birdBiome = this.biomeProfile === 'tropical_jungle' || this.biomeProfile === 'countryside_meadow';
    if (birdBiome && !inp.isDark && inp.rainIntensity < 0.2) {
      this.birdCooldown -= inp.dt;
      if (this.birdCooldown <= 0) {
        this.playBirdChirp();
        this.birdCooldown = 4.5 + Math.random() * 7;
      }
    }
  }

  /**
   * Procedural layered crash sound effect: deep chassis thud + metallic crunch + glass shatter.
   */
  public playCrash(severity: number): void {
    if (!this.unlocked || !this.ctx || !this.engineBusGain || !this.noiseBuf) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    if (this.lastCrashTime >= 0 && t - this.lastCrashTime < 0.14) return;
    this.lastCrashTime = t;

    const sev = clamp(severity, 0.1, 1.0);

    // 1. Deep chassis impact thud
    const thudOsc = ctx.createOscillator();
    const thudGain = ctx.createGain();
    thudOsc.type = 'sine';
    thudOsc.frequency.setValueAtTime(112 + sev * 18, t);
    thudOsc.frequency.exponentialRampToValueAtTime(26, t + 0.19);
    thudGain.gain.setValueAtTime(0.24 + sev * 0.28, t);
    thudGain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    thudOsc.connect(thudGain);
    thudGain.connect(this.engineBusGain);
    thudOsc.start(t);
    thudOsc.stop(t + 0.24);

    // 2. Metallic crunch / crumple noise burst
    const crunchSrc = ctx.createBufferSource();
    crunchSrc.buffer = this.noiseBuf;
    const crunchFilter = ctx.createBiquadFilter();
    crunchFilter.type = 'bandpass';
    crunchFilter.frequency.setValueAtTime(720 + sev * 880, t);
    crunchFilter.frequency.exponentialRampToValueAtTime(280, t + 0.28 + sev * 0.2);
    crunchFilter.Q.value = 1.6;
    const crunchGain = ctx.createGain();
    crunchGain.gain.setValueAtTime(0.2 + sev * 0.3, t);
    crunchGain.gain.exponentialRampToValueAtTime(0.001, t + 0.26 + sev * 0.24);
    crunchSrc.connect(crunchFilter);
    crunchFilter.connect(crunchGain);
    crunchGain.connect(this.engineBusGain);
    crunchSrc.start(t);
    crunchSrc.stop(t + 0.55);

    // 3. Glass shatter / debris tinkle on heavier impacts
    if (sev > 0.42) {
      const glassSrc = ctx.createBufferSource();
      glassSrc.buffer = this.noiseBuf;
      const glassFilter = ctx.createBiquadFilter();
      glassFilter.type = 'highpass';
      glassFilter.frequency.setValueAtTime(3800, t + 0.02);
      const glassGain = ctx.createGain();
      glassGain.gain.setValueAtTime(0.001, t);
      glassGain.gain.linearRampToValueAtTime((sev - 0.3) * 0.19, t + 0.025);
      glassGain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      glassSrc.connect(glassFilter);
      glassFilter.connect(glassGain);
      glassGain.connect(this.engineBusGain);
      glassSrc.start(t);
      glassSrc.stop(t + 0.25);
    }
  }

  private playBump(strength: number): void {
    if (!this.ctx || !this.engineBusGain) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const t = this.ctx.currentTime;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(92, t);
    osc.frequency.exponentialRampToValueAtTime(34, t + 0.09);
    g.gain.setValueAtTime(clamp(strength * 0.15, 0, 0.18), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
    osc.connect(g);
    g.connect(this.engineBusGain);
    osc.start(t);
    osc.stop(t + 0.12);
  }

  private playThunder(): void {
    if (!this.ctx || !this.ambienceBusGain || !this.noiseBuf) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(140, t);
    filter.frequency.exponentialRampToValueAtTime(52, t + 2.8);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.28, t + 0.18);
    g.gain.exponentialRampToValueAtTime(0.001, t + 3.2);

    src.connect(filter);
    filter.connect(g);
    if (typeof ctx.createPanner === 'function') {
      const p = ctx.createPanner();
      p.panningModel = 'equalpower';
      p.positionX.value = lerp(-0.9, 0.9, Math.random());
      p.positionY.value = 0.8;
      g.connect(p);
      p.connect(this.ambienceBusGain);
    } else {
      g.connect(this.ambienceBusGain);
    }
    src.start(t);
    src.stop(t + 3.4);
  }

  private playBirdChirp(): void {
    if (!this.ctx || !this.ambienceBusGain) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const base = 1850 + Math.random() * 900;
    osc.frequency.setValueAtTime(base, t);
    osc.frequency.exponentialRampToValueAtTime(base * 1.38, t + 0.08);
    osc.frequency.exponentialRampToValueAtTime(base * 0.95, t + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.032, t + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);

    osc.connect(g);
    if (typeof ctx.createPanner === 'function') {
      const p = ctx.createPanner();
      p.panningModel = 'equalpower';
      p.positionX.value = Math.random() > 0.5 ? 0.75 : -0.75;
      g.connect(p);
      p.connect(this.ambienceBusGain);
    } else {
      g.connect(this.ambienceBusGain);
    }
    osc.start(t);
    osc.stop(t + 0.25);
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.unlocked = false;
  }
}
