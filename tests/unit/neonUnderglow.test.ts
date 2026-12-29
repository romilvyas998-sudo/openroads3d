import { describe, expect, it } from 'vitest';
import {
  NEON_BLOOM_LAYER,
  NEON_FADE_RADIUS_M,
  createNeonUnderglowRig,
  resolveNeonColor,
} from '@/rendering/NeonUnderglow';

describe('Neon Underglow & Selective Bloom Layer', () => {
  it('assigns distinct neon colors for player and all 4 traffic sports cars', () => {
    const trafficColors = [0xc81e2b, 0x1d4ed8, 0xd97706, 0x0d9488];
    const neonSet = new Set(trafficColors.map(resolveNeonColor));
    expect(neonSet.size).toBe(4);

    expect(resolveNeonColor(0xc2342d)).toBe(0xff1e42); // Corvette crimson
    expect(resolveNeonColor(0x3b6ca8)).toBe(0x00e5ff); // Supra cyan
    expect(resolveNeonColor(0x325d4c)).toBe(0x10f5a0); // Jeep emerald
  });

  it('fades cleanly within 2 metres and tags meshes onto the dedicated neon bloom layer', () => {
    expect(NEON_FADE_RADIUS_M).toBe(2.0);
    const rig = createNeonUnderglowRig(0x00e5ff, 1.9, 4.5, 0.0, true);
    expect(rig.light).not.toBeNull();
    expect(rig.poolMat.uniforms.uFadeDist.value).toBe(2.0);

    // ONLY the 4 slim LED tubes + 1 black chassis bloom-occluder enter NEON_BLOOM_LAYER
    // (ground spill stays on layer 0 to avoid fog blowout; occluder prevents X-ray bleed through car)
    let bloomCount = 0;
    rig.group.traverse((obj) => {
      if (obj.type === 'Mesh' && obj.layers.isEnabled(NEON_BLOOM_LAYER)) {
        bloomCount++;
      }
    });
    expect(bloomCount).toBe(5);

    rig.setWetness(0.9);
    expect(rig.poolMat.uniforms.uWetness.value).toBeCloseTo(0.9, 5);
    rig.dispose();
  });
});
