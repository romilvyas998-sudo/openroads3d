import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildDetailedSportsCar } from '@/vehicle/SportsCarBuilder';
import { VEHICLE_GLB_MODELS } from '@/vehicle/GlbCarLoader';

describe('Detailed Low Sports Car & GLB Car Loader', () => {
  it('builds a curved sports car with clearcoat paint, 4 spinning alloy wheels, and LED lights', () => {
    const colors = [0xc81e2b, 0x1d4ed8, 0xd97706, 0x0d9488];
    const seenHex = new Set<number>();

    for (const c of colors) {
      const car = buildDetailedSportsCar(c);
      expect(car.root).toBeInstanceOf(THREE.Group);
      expect(car.wheels.length).toBe(4);
      expect(car.paintMat).toBeInstanceOf(THREE.MeshPhysicalMaterial);
      expect(car.paintMat.clearcoat).toBe(1.0);
      expect(car.headlightMat.emissiveIntensity).toBeGreaterThan(2);
      expect(car.tailLightMat.emissiveIntensity).toBeGreaterThan(1);
      seenHex.add(car.paintMat.color.getHex());

      for (const g of car.geometries) g.dispose();
      for (const m of car.materials) m.dispose();
    }

    expect(seenHex.size).toBe(4);
  });

  it('maps Corvette Stingray, Toyota Supra, and Jeep Willys GLB models cleanly', () => {
    expect(VEHICLE_GLB_MODELS.gt_coupe.url).toBe('/models/corvette_stingray.glb');
    expect(VEHICLE_GLB_MODELS.ev_sedan.url).toBe('/models/toyota_supra.glb');
    expect(VEHICLE_GLB_MODELS.overland_suv.url).toBe('/models/jeep_willys.glb');
  });
});
