import { clamp, lerp, smootherstep } from '@/core/math/mathUtils';
import type { VehicleController } from '@/vehicle/VehicleController';
import type { VehicleRig } from '@/vehicle/VehicleRig';
import type { CharacterController } from '@/character/CharacterController';
import type { GameplayModeManager } from '@/gameplay/GameplayModeManager';
import type { ExitPlacement, VehicleInteraction } from './VehicleInteraction';

const TRANSITION_DURATION_S = 1.05;
const MAX_DOOR_ANGLE_RAD = 1.02; // ~58.4 degrees

/**
 * Orchestrates physical animated Enter & Exit vehicle sequences:
 * - ENTER: align to door -> open door -> animate character into driver seat -> close door -> hide/seat -> DRIVING
 * - EXIT:  check safe speed & obstacle clearance -> open door -> unhide character -> animate out -> close door -> ON_FOOT
 */
export class EnterExitSystem {
  private readonly modes: GameplayModeManager;
  private readonly interaction: VehicleInteraction;
  private readonly character: CharacterController;
  private readonly vehicle: VehicleController;
  private readonly vehicleRig: VehicleRig | null;

  private phaseTime = 0;
  private startX = 0;
  private startY = 0;
  private startZ = 0;
  private startYaw = 0;

  private targetX = 0;
  private targetY = 0;
  private targetZ = 0;
  private targetYaw = 0;
  private activeExit: ExitPlacement | null = null;

  private doorAngle = 0;

  constructor(
    modes: GameplayModeManager,
    interaction: VehicleInteraction,
    character: CharacterController,
    vehicle: VehicleController,
    vehicleRig: VehicleRig | null = null,
  ) {
    this.modes = modes;
    this.interaction = interaction;
    this.character = character;
    this.vehicle = vehicle;
    this.vehicleRig = vehicleRig;
  }

  public getDoorAngle(): number {
    return this.doorAngle;
  }

  public getProgress(): number {
    if (!this.modes.isTransitioning()) return 0;
    return clamp(this.phaseTime / TRANSITION_DURATION_S, 0, 1);
  }

  /** Attempts to start entering the vehicle if character is inside the driver's door zone. */
  public tryEnter(): boolean {
    if (!this.modes.isOnFoot()) return false;
    const feet = this.character.getPosition();
    const state = this.interaction.evaluate(true, false, feet.x, feet.y, feet.z, this.vehicle, false);
    if (!state.canEnter) return false;

    const seat = this.interaction.getDriverSeatWorldPos(this.vehicle);
    this.startX = feet.x;
    this.startY = feet.y;
    this.startZ = feet.z;
    this.startYaw = this.character.yaw;

    this.targetX = seat.x;
    this.targetY = seat.y - 0.35;
    this.targetZ = seat.z;
    this.targetYaw = this.vehicle.getHeadingRad();

    this.phaseTime = 0;
    this.character.physics.setEnabled(false); // Prevent capsule fighting vehicle chassis collider
    this.character.anim.setVisible(true);
    this.character.anim.setState('entering');
    this.modes.setMode('entering_vehicle');
    return true;
  }

  /** Attempts to start exiting the vehicle if safely stopped. */
  public tryExit(): { started: boolean; reason?: 'moving' | 'invalid_mode' } {
    if (!this.modes.isDriving()) return { started: false, reason: 'invalid_mode' };
    if (this.vehicle.speedMs > this.interaction.maxSafeExitSpeedMs) {
      return { started: false, reason: 'moving' };
    }

    const exitSpot = this.interaction.findSafeExitPosition(this.vehicle, this.character.physics);
    this.activeExit = exitSpot;

    const seat = this.interaction.getDriverSeatWorldPos(this.vehicle);
    this.startX = seat.x;
    this.startY = seat.y - 0.35;
    this.startZ = seat.z;
    this.startYaw = this.vehicle.getHeadingRad();

    this.targetX = exitSpot.x;
    this.targetY = exitSpot.feetY;
    this.targetZ = exitSpot.z;
    this.targetYaw = exitSpot.exitYaw;

    this.phaseTime = 0;
    this.character.physics.setEnabled(false);
    this.character.anim.setVisible(true);
    this.character.anim.setState('exiting');
    this.modes.setMode('exiting_vehicle');
    return { started: true };
  }

  public onOriginShift(shiftX: number, shiftZ: number): void {
    this.startX -= shiftX;
    this.startZ -= shiftZ;
    this.targetX -= shiftX;
    this.targetZ -= shiftZ;
  }

  public update(dt: number): void {
    if (!this.modes.isTransitioning()) {
      // Gently ensure door is shut outside transitions
      if (this.doorAngle > 0.001) {
        this.doorAngle = Math.max(0, this.doorAngle - dt * 4.5);
        this.vehicleRig?.setDriverDoorOpenAngle(this.doorAngle);
      }
      return;
    }

    this.phaseTime += dt;
    const rawT = clamp(this.phaseTime / TRANSITION_DURATION_S, 0, 1);

    // Smooth door swing profile: opens quickly (0..0.32), holds open (0.32..0.72), closes firmly (0.72..1.0)
    let targetDoor = 0;
    if (rawT < 0.32) targetDoor = smootherstep(0, 0.32, rawT);
    else if (rawT < 0.72) targetDoor = 1.0;
    else targetDoor = 1.0 - smootherstep(0.72, 1.0, rawT);

    // Only swing driver's left door when entering or exiting on driver's side
    const isDriverDoor = this.modes.getMode() === 'entering_vehicle' || this.activeExit?.doorSide === 'driver';
    this.doorAngle = isDriverDoor ? targetDoor * MAX_DOOR_ANGLE_RAD : 0;
    this.vehicleRig?.setDriverDoorOpenAngle(this.doorAngle);

    // Character moves smoothly between door & seat during middle 0.25..0.80 window
    const moveT = smootherstep(0.22, 0.8, rawT);
    const arcLift = Math.sin(moveT * Math.PI) * 0.14;
    const cx = lerp(this.startX, this.targetX, moveT);
    const cy = lerp(this.startY, this.targetY, moveT) + arcLift;
    const cz = lerp(this.startZ, this.targetZ, moveT);

    this.character.physics.setFeetPosition(cx, cy, cz);
    this.character.yaw = lerp(this.startYaw, this.targetYaw, moveT);
    this.character.horizontalSpeed = 0;
    this.character.syncVisual(dt, moveT);

    if (rawT >= 1.0) {
      this.doorAngle = 0;
      this.vehicleRig?.setDriverDoorOpenAngle(0);
      if (this.modes.getMode() === 'entering_vehicle') {
        this.character.anim.setState('seated');
        this.character.anim.setVisible(false); // Hidden cleanly in chase/cockpit view
        this.modes.setMode('driving');
      } else {
        this.character.physics.setFeetPosition(this.targetX, this.targetY, this.targetZ);
        this.character.physics.setEnabled(true);
        this.character.grounded = true;
        this.character.verticalVel = 0;
        this.character.anim.setState('idle');
        this.character.anim.setVisible(true);
        this.character.syncVisual(dt, 0);
        this.activeExit = null;
        this.modes.setMode('on_foot');
      }
    }
  }
}
