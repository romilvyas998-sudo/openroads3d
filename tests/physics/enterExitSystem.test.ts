import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FloatingOrigin } from '@/core/FloatingOrigin';
import { PhysicsWorld } from '@/physics/PhysicsWorld';
import { RoadColliderManager } from '@/physics/RoadColliderManager';
import { VehicleController, type VehicleControlInput } from '@/vehicle/VehicleController';
import { GRAND_TOURER_SPEC } from '@/vehicle/specs/grandTourer';
import { BIOMES } from '@/world/terrain/BiomeRegistry';
import { RoadSplineGenerator } from '@/world/road/RoadSplineGenerator';
import { RoadSpatialIndex, TerrainSampler } from '@/world/terrain/TerrainSampler';
import { GameplayModeManager } from '@/gameplay/GameplayModeManager';
import { CharacterPhysics } from '@/character/CharacterPhysics';
import { CharacterAnimation } from '@/character/CharacterAnimation';
import { CharacterController } from '@/character/CharacterController';
import { VehicleInteraction } from '@/interaction/VehicleInteraction';
import { EnterExitSystem } from '@/interaction/EnterExitSystem';

const DT = 1 / 60;
const PARK_INPUT: VehicleControlInput = {
  throttle: 0,
  brake: 0.6,
  steer: 0,
  handbrake: 1,
  shiftUp: false,
  shiftDown: false,
};

async function createSetup(biome = BIOMES.urban) {
  const physics = new PhysicsWorld();
  await physics.init();
  const scene = new THREE.Scene();
  const origin = new FloatingOrigin(1024);
  const spline = new RoadSplineGenerator(42073, biome);
  const index = new RoadSpatialIndex(spline);
  const terrain = new TerrainSampler(42073, biome, index);
  const colliders = new RoadColliderManager(physics, origin, spline, terrain);
  const vehicle = new VehicleController(physics, GRAND_TOURER_SPEC);

  const start = spline.sampleAtS(30);
  colliders.update(30);
  vehicle.resetTo(start.x, start.y + 0.9, start.z, start.heading);

  // Settle vehicle solidly onto road
  for (let i = 0; i < 60; i++) {
    vehicle.step(DT, PARK_INPUT, 0, 5.0);
    physics.step(DT);
  }

  const modes = new GameplayModeManager('on_foot');
  const charPhysics = new CharacterPhysics(physics);
  const charAnim = new CharacterAnimation(scene);
  const charCtrl = new CharacterController(charPhysics, charAnim);
  const interaction = new VehicleInteraction();
  const enterExit = new EnterExitSystem(modes, interaction, charCtrl, vehicle, null);

  const door = interaction.getDriverDoorWorldPos(vehicle);
  charCtrl.setPose(door.x, start.y + 0.2, door.z, start.heading);

  return {
    physics,
    colliders,
    vehicle,
    modes,
    charPhysics,
    charAnim,
    charCtrl,
    interaction,
    enterExit,
    start,
    cleanup: () => {
      charAnim.dispose();
      charPhysics.dispose();
      colliders.clear();
      physics.dispose();
    },
  };
}

describe('Third-Person Human Character & Enter/Exit Vehicle System', () => {
  it('enforces mutually exclusive gameplay mode controls', () => {
    const m = new GameplayModeManager('on_foot');
    expect(m.canWalkControl()).toBe(true);
    expect(m.canDriveControl()).toBe(false);

    m.setMode('entering_vehicle');
    expect(m.canWalkControl()).toBe(false);
    expect(m.canDriveControl()).toBe(false);
    expect(m.isTransitioning()).toBe(true);

    m.setMode('driving');
    expect(m.canWalkControl()).toBe(false);
    expect(m.canDriveControl()).toBe(true);

    m.setMode('exiting_vehicle');
    expect(m.canWalkControl()).toBe(false);
    expect(m.canDriveControl()).toBe(false);
  });

  it('walks, sprints faster than walks, jumps under gravity, and collides solidly with ground', async () => {
    const s = await createSetup();
    // Spawn clear beside the car
    s.charCtrl.setPose(s.start.x + 3.2, s.start.y + 0.2, s.start.z, 0);

    // Let capsule settle on road
    for (let i = 0; i < 20; i++) {
      s.charCtrl.step(DT, { moveX: 0, moveZ: 0, sprint: false, jump: false }, 0);
      s.physics.step(DT);
    }
    expect(s.charCtrl.grounded).toBe(true);

    // Walk forward
    const z0 = s.charCtrl.getPosition().z;
    for (let i = 0; i < 45; i++) {
      s.charCtrl.step(DT, { moveX: 0, moveZ: 0.6, sprint: false, jump: false }, 0);
      s.physics.step(DT);
    }
    const walkDist = s.charCtrl.getPosition().z - z0;
    expect(walkDist).toBeGreaterThan(1.0);

    // Sprint forward
    const z1 = s.charCtrl.getPosition().z;
    for (let i = 0; i < 45; i++) {
      s.charCtrl.step(DT, { moveX: 0, moveZ: 1, sprint: true, jump: false }, 0);
      s.physics.step(DT);
    }
    const sprintDist = s.charCtrl.getPosition().z - z1;
    expect(sprintDist).toBeGreaterThan(walkDist * 1.4);
    expect(s.charAnim.state).toBe('sprint');

    // Jump upward and verify airborne state
    const y0 = s.charCtrl.getPosition().y;
    s.charCtrl.step(DT, { moveX: 0, moveZ: 0, sprint: false, jump: true }, 0);
    s.physics.step(DT);
    for (let i = 0; i < 12; i++) {
      s.charCtrl.step(DT, { moveX: 0, moveZ: 0, sprint: false, jump: false }, 0);
      s.physics.step(DT);
    }
    expect(s.charCtrl.getPosition().y).toBeGreaterThan(y0 + 0.5);
    expect(s.charAnim.state).toBe('jump');

    s.cleanup();
  });

  it('completes the full ENTER -> DRIVE -> refuse moving EXIT -> STOP -> EXIT cycle cleanly', async () => {
    const s = await createSetup();

    // 1. Standing inside driver's door zone -> prompt ready
    const feet0 = s.charCtrl.getPosition();
    const prompt = s.interaction.evaluate(true, false, feet0.x, feet0.y, feet0.z, s.vehicle, false);
    expect(prompt.canEnter).toBe(true);
    expect(prompt.promptText).toContain('Enter');

    // 2. Start entering vehicle
    expect(s.enterExit.tryEnter()).toBe(true);
    expect(s.modes.getMode()).toBe('entering_vehicle');
    expect(s.charPhysics.isEnabled()).toBe(false);

    // Mid-transition: door must swing open!
    let maxDoorOpen = 0;
    for (let i = 0; i < 75; i++) {
      s.enterExit.update(DT);
      maxDoorOpen = Math.max(maxDoorOpen, s.enterExit.getDoorAngle());
    }
    expect(maxDoorOpen).toBeGreaterThan(0.7);
    expect(s.enterExit.getDoorAngle()).toBe(0);
    expect(s.modes.getMode()).toBe('driving');
    expect(s.charAnim.root.visible).toBe(false);

    // 3. Drive forward & verify moving exit is rejected safely
    for (let i = 0; i < 120; i++) {
      s.vehicle.step(DT, { throttle: 0.9, brake: 0, steer: 0, handbrake: 0, shiftUp: false, shiftDown: false }, 0, 5.0);
      s.physics.step(DT);
    }
    expect(s.vehicle.speedMs).toBeGreaterThan(4.0);
    const blockedExit = s.enterExit.tryExit();
    expect(blockedExit.started).toBe(false);
    expect(blockedExit.reason).toBe('moving');

    // 4. Brake safely to stop
    for (let i = 0; i < 180; i++) {
      s.vehicle.step(DT, { throttle: 0, brake: 1.0, steer: 0, handbrake: 1, shiftUp: false, shiftDown: false }, 0, 5.0);
      s.physics.step(DT);
    }
    expect(s.vehicle.speedMs).toBeLessThan(s.interaction.maxSafeExitSpeedMs);

    // 5. Exit vehicle cleanly -> door swings open -> character appears beside car -> door closes -> ON_FOOT
    const exitRes = s.enterExit.tryExit();
    expect(exitRes.started).toBe(true);
    expect(s.modes.getMode()).toBe('exiting_vehicle');
    expect(s.charAnim.root.visible).toBe(true);

    let exitDoorMax = 0;
    for (let i = 0; i < 75; i++) {
      s.enterExit.update(DT);
      exitDoorMax = Math.max(exitDoorMax, s.enterExit.getDoorAngle());
    }
    expect(exitDoorMax).toBeGreaterThan(0.7);
    expect(s.enterExit.getDoorAngle()).toBe(0);
    expect(s.modes.getMode()).toBe('on_foot');
    expect(s.charPhysics.isEnabled()).toBe(true);

    s.cleanup();
  });

  it('selects passenger side safely when driver door is blocked by a solid obstacle', async () => {
    const s = await createSetup();
    const door = s.interaction.getDriverDoorWorldPos(s.vehicle);

    // Spawn a solid barrier wall right across the driver's door exit spot
    const wallBody = s.physics.world.createRigidBody(
      s.physics.RAPIER.RigidBodyDesc.fixed().setTranslation(door.x + 0.15, door.y + 0.8, door.z),
    );
    s.physics.world.createCollider(s.physics.RAPIER.ColliderDesc.cuboid(0.4, 1.5, 2.2), wallBody);
    s.physics.step(DT); // Index newly added fixed collider into Rapier query pipeline

    const safe = s.interaction.findSafeExitPosition(s.vehicle, s.charPhysics);
    expect(safe.doorSide).toBe('passenger');

    s.cleanup();
  });
});
