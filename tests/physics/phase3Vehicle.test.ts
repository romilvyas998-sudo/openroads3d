import { describe, expect, it } from 'vitest';
import { FloatingOrigin } from '@/core/FloatingOrigin';
import { angleDiff } from '@/core/math/mathUtils';
import { PhysicsWorld } from '@/physics/PhysicsWorld';
import { RoadColliderManager } from '@/physics/RoadColliderManager';
import { VehicleController, type VehicleControlInput } from '@/vehicle/VehicleController';
import { VEHICLE_LIST, VEHICLE_SPECS } from '@/vehicle/VehicleRegistry';
import { BIOMES } from '@/world/terrain/BiomeRegistry';
import { RoadSplineGenerator } from '@/world/road/RoadSplineGenerator';
import { RoadSpatialIndex, TerrainSampler } from '@/world/terrain/TerrainSampler';

const DT = 1 / 60;
const IDLE_INPUT: VehicleControlInput = {
  throttle: 0,
  brake: 0,
  steer: 0,
  handbrake: 0,
  shiftUp: false,
  shiftDown: false,
};

async function createRig(specId = 'gt_coupe' as keyof typeof VEHICLE_SPECS, biome = BIOMES.alpine) {
  const physics = new PhysicsWorld();
  await physics.init();
  const origin = new FloatingOrigin(1024);
  const spline = new RoadSplineGenerator(42073, biome);
  const index = new RoadSpatialIndex(spline);
  const terrain = new TerrainSampler(42073, biome, index);
  const colliders = new RoadColliderManager(physics, origin, spline, terrain);
  const car = new VehicleController(physics, VEHICLE_SPECS[specId]);
  car.biomeRoadGrip = biome.roadGrip;
  car.biomeOffRoadGrip = biome.offRoadGrip;

  const start = spline.sampleAtS(30);
  colliders.update(30);
  car.resetTo(start.x, start.y + 0.9, start.z, start.heading);

  const stepN = (n: number, input: VehicleControlInput, sRef = { s: 30 }) => {
    for (let i = 0; i < n; i++) {
      const closest = spline.findClosestPoint(car.currPos.x, car.currPos.z, sRef.s, 60);
      sRef.s = closest.sample.s;
      colliders.update(sRef.s);
      car.step(DT, input, closest.distance, closest.sample.width * 0.5);
      physics.step(DT);
    }
  };

  return {
    physics,
    car,
    colliders,
    spline,
    start,
    stepN,
    cleanup: () => {
      colliders.clear();
      physics.dispose();
    },
  };
}

describe('Phase 3: Complete Vehicle Physics & Driving Simulation', () => {
  it('supports Ackermann steering, left/right yaw, and speed-dependent steer lock', async () => {
    const rig = await createRig('gt_coupe');
    const sRef = { s: 30 };
    rig.stepN(60, IDLE_INPUT, sRef);
    const h0 = rig.car.getHeadingRad();

    // Low-speed hard LEFT turn
    rig.stepN(90, { ...IDLE_INPUT, throttle: 0.45, steer: -1 }, sRef);
    const steerLowL = Math.abs(rig.car.wheels[0].steerAngle);
    const steerLowR = Math.abs(rig.car.wheels[1].steerAngle);
    // Ackermann: inner wheel (FL when turning left) angles sharper than outer (FR)
    expect(steerLowL).toBeGreaterThan(steerLowR);
    expect(angleDiff(h0, rig.car.getHeadingRad())).toBeGreaterThan(0.12);

    // Reset and compare RIGHT turn + high-speed steer lock reduction
    rig.car.resetTo(rig.start.x, rig.start.y + 0.9, rig.start.z, rig.start.heading);
    sRef.s = 30;
    rig.stepN(60, IDLE_INPUT, sRef);
    const h1 = rig.car.getHeadingRad();
    rig.stepN(90, { ...IDLE_INPUT, throttle: 0.45, steer: 1 }, sRef);
    expect(angleDiff(h1, rig.car.getHeadingRad())).toBeLessThan(-0.12);

    // High-speed steering angle should be strictly smaller than low-speed lock
    rig.car.resetTo(rig.start.x, rig.start.y + 0.9, rig.start.z, rig.start.heading);
    sRef.s = 30;
    rig.stepN(240, { ...IDLE_INPUT, throttle: 1.0, steer: 0 }, sRef);
    expect(rig.car.speedMs).toBeGreaterThan(18);
    rig.stepN(30, { ...IDLE_INPUT, throttle: 0.6, steer: -1 }, sRef);
    expect(Math.abs(rig.car.steerAngle)).toBeLessThan(steerLowL * 0.8);

    rig.cleanup();
  });

  it('engages reverse gear cleanly and drives backward', async () => {
    const rig = await createRig('gt_coupe');
    const sRef = { s: 30 };
    rig.stepN(60, IDLE_INPUT, sRef);

    // Holding brake from standstill auto-engages reverse gear
    rig.stepN(120, { ...IDLE_INPUT, brake: 0.85 }, sRef);
    expect(rig.car.gear).toBe(-1);
    expect(rig.car.forwardSpeedMs).toBeLessThan(-4.0);

    // Pressing throttle stops reverse and re-engages forward gear
    rig.stepN(150, { ...IDLE_INPUT, throttle: 0.7 }, sRef);
    expect(rig.car.gear).toBeGreaterThanOrEqual(1);
    expect(rig.car.forwardSpeedMs).toBeGreaterThan(2.0);

    rig.cleanup();
  });

  it('locks rear wheels independently under handbrake while front wheels keep rolling', async () => {
    const rig = await createRig('gt_coupe');
    const sRef = { s: 30 };
    rig.stepN(180, { ...IDLE_INPUT, throttle: 0.95 }, sRef);
    expect(rig.car.forwardSpeedMs).toBeGreaterThan(12);

    // Engage handbrake briefly
    rig.stepN(25, { ...IDLE_INPUT, handbrake: 1 }, sRef);
    const frontOmega = Math.abs(rig.car.wheels[0].angularVel);
    const rearOmega = Math.abs(rig.car.wheels[2].angularVel);
    expect(rig.car.handbrakeActive).toBe(true);
    expect(frontOmega).toBeGreaterThan(10);
    expect(rearOmega).toBeLessThan(frontOmega * 0.25);

    rig.cleanup();
  });

  it('stops faster on high-grip dry asphalt than low-grip wet/icy surface', async () => {
    const dry = await createRig('gt_coupe', BIOMES.urban);
    const slick = await createRig('gt_coupe', BIOMES.alpine);
    slick.car.weatherGripMultiplier = 0.52;

    const sDry = { s: 30 };
    const sSlick = { s: 30 };
    dry.stepN(60, IDLE_INPUT, sDry);
    slick.stepN(60, IDLE_INPUT, sSlick);

    // Give both identical initial forward speed
    const hDry = dry.car.getHeadingRad();
    const hSlick = slick.car.getHeadingRad();
    dry.car.body.setLinvel({ x: Math.sin(hDry) * 24, y: 0, z: Math.cos(hDry) * 24 }, true);
    slick.car.body.setLinvel({ x: Math.sin(hSlick) * 24, y: 0, z: Math.cos(hSlick) * 24 }, true);

    dry.stepN(90, { ...IDLE_INPUT, brake: 1.0 }, sDry);
    slick.stepN(90, { ...IDLE_INPUT, brake: 1.0 }, sSlick);

    expect(dry.car.speedMs).toBeLessThan(slick.car.speedMs);
    dry.cleanup();
    slick.cleanup();
  });

  it('supports per-wheel independent surface detection (split-mu road shoulder)', async () => {
    const rig = await createRig('gt_coupe');
    rig.car.surfaceSampler = (lx) => (lx < rig.start.x ? 'gravel' : 'asphalt');
    const sRef = { s: 30 };
    rig.stepN(45, IDLE_INPUT, sRef);

    expect(rig.car.wheels[0].surface).toBe('asphalt'); // FL (+X)
    expect(rig.car.wheels[1].surface).toBe('gravel'); // FR (-X)
    rig.cleanup();
  });

  it('reset cleanly zeroes velocity, restores upright stance, and repositions chassis', async () => {
    const rig = await createRig('gt_coupe');
    const sRef = { s: 30 };
    rig.stepN(150, { ...IDLE_INPUT, throttle: 1.0, steer: 0.5 }, sRef);
    expect(rig.car.speedMs).toBeGreaterThan(8);

    rig.car.resetTo(rig.start.x, rig.start.y + 0.9, rig.start.z, rig.start.heading);
    expect(rig.car.speedMs).toBe(0);
    expect(rig.car.gear).toBe(1);
    expect(rig.car.rpm).toBe(rig.car.spec.idleRpm);
    expect(Math.hypot(rig.car.currPos.x - rig.start.x, rig.car.currPos.z - rig.start.z)).toBeLessThan(0.01);
    rig.cleanup();
  });

  it('supports swapping all 3 modular vehicles with distinct driving physics', async () => {
    const speeds: Record<string, number> = {};
    for (const spec of VEHICLE_LIST) {
      const rig = await createRig(spec.id as keyof typeof VEHICLE_SPECS);
      const sRef = { s: 30 };
      rig.stepN(60, IDLE_INPUT, sRef);
      expect(rig.car.groundedWheels).toBe(4);
      rig.stepN(180, { ...IDLE_INPUT, throttle: 1.0 }, sRef);
      expect(rig.car.speedMs).toBeGreaterThan(12);
      expect(rig.car.rpm).toBeGreaterThanOrEqual(spec.idleRpm);
      expect(rig.car.rpm).toBeLessThanOrEqual(spec.redlineRpm + 250);
      speeds[spec.id] = rig.car.speedMs;
      rig.cleanup();
    }
    // Distinct vehicle powertrains produce measurably different acceleration
    expect(speeds.ev_sedan).not.toBeCloseTo(speeds.overland_suv, 1);
  });

  it('stays rock-solid upright with zero rollovers during aggressive high-speed zigzag & handbrake drifts', async () => {
    const rig = await createRig('gt_coupe', BIOMES.urban);
    const sRef = { s: 30 };
    rig.stepN(210, { ...IDLE_INPUT, throttle: 1.0 }, sRef);
    expect(rig.car.speedMs * 3.6).toBeGreaterThan(55);

    // Aggressive left -> right -> left + handbrake yank!
    rig.stepN(45, { ...IDLE_INPUT, throttle: 0.7, steer: -1 }, sRef);
    rig.stepN(45, { ...IDLE_INPUT, throttle: 0.7, steer: 1 }, sRef);
    rig.stepN(35, { ...IDLE_INPUT, throttle: 0, steer: -1, handbrake: 1 }, sRef);
    rig.stepN(45, { ...IDLE_INPUT, throttle: 0.3, steer: 0 }, sRef);

    // Car must stay firmly upright (never flip onto side or roof!)
    expect(rig.car.groundedWheels).toBeGreaterThanOrEqual(3);
    const q = rig.car.body.rotation();
    const upY = 1 - 2 * (q.x * q.x + q.z * q.z);
    expect(upY).toBeGreaterThan(0.92);

    rig.cleanup();
  });
});
