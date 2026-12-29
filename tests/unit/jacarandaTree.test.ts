import { describe, expect, it } from 'vitest';
import {
  JACARANDA_BARK_URL,
  JACARANDA_LEAVES_URL,
  buildJacarandaCanopyGeometry,
  buildJacarandaTrunkGeometry,
} from '@/world/foliage/JacarandaTree';

describe('JacarandaTree', () => {
  it('builds a lightweight multi-limb branching trunk and arched frond canopy', () => {
    const { geometry: trunk, branchTips } = buildJacarandaTrunkGeometry();
    const canopy = buildJacarandaCanopyGeometry(branchTips);

    expect(branchTips.length).toBeGreaterThanOrEqual(8);
    expect(trunk.getAttribute('position').count).toBeGreaterThan(100);
    expect(trunk.getAttribute('uv').count).toBe(trunk.getAttribute('position').count);
    expect(canopy.getAttribute('position').count).toBeGreaterThan(100);
    expect(canopy.getAttribute('uv').count).toBe(canopy.getAttribute('position').count);

    // Ensure tree remains lightweight for dense mobile InstancedMesh forests (< 4k tris)
    const trunkTris = trunk.getAttribute('position').count / 3;
    const canopyTris = canopy.getAttribute('position').count / 3;
    expect(trunkTris + canopyTris).toBeLessThan(4000);

    trunk.dispose();
    canopy.dispose();
  });

  it('points to optimized public tree textures', () => {
    expect(JACARANDA_BARK_URL).toMatch(/^\/models\/trees\/jacaranda_bark\.jpg$/);
    expect(JACARANDA_LEAVES_URL).toMatch(/^\/models\/trees\/jacaranda_leaves\.png$/);
  });
});
