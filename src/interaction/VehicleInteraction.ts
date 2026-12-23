import type { VehicleController } from '@/vehicle/VehicleController';
import type { CharacterPhysics } from '@/character/CharacterPhysics';

export interface InteractionPromptState {
  canEnter: boolean;
  canExit: boolean;
  nearDoor: boolean;
  safeToExit: boolean;
  promptText: string;
  doorWorldX: number;
  doorWorldY: number;
  doorWorldZ: number;
}

export interface ExitPlacement {
  x: number;
  feetY: number;
  z: number;
  doorSide: 'driver' | 'passenger' | 'rear' | 'front';
  exitYaw: number;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

function rotateLocal(q: { x: number; y: number; z: number; w: number }, v: Vec3, out: Vec3): Vec3 {
  const ix = q.w * v.x + q.y * v.z - q.z * v.y;
  const iy = q.w * v.y + q.z * v.x - q.x * v.z;
  const iz = q.w * v.z + q.x * v.y - q.y * v.x;
  const iw = -q.x * v.x - q.y * v.y - q.z * v.z;
  out.x = ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y;
  out.y = iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z;
  out.z = iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x;
  return out;
}

/**
 * Manages vehicle interaction zones (driver's door detection, safe exit speed checks,
 * and obstacle-aware exit placement via Rapier capsule clearance queries).
 */
export class VehicleInteraction {
  public readonly enterRadiusM = 2.85;
  public readonly maxSafeExitSpeedMs = 1.8; // ~6.5 km/h

  // Vehicle local coords: +X = driver's LEFT, +Z = forward, +Y = up
  private readonly driverDoorLocal: Vec3 = { x: 1.55, y: 0.0, z: 0.15 };
  private readonly driverSeatLocal: Vec3 = { x: 0.42, y: 0.02, z: -0.05 };
  private readonly passengerExitLocal: Vec3 = { x: -1.75, y: 0.0, z: 0.15 };
  private readonly rearExitLocal: Vec3 = { x: 0.0, y: 0.0, z: -2.95 };
  private readonly frontExitLocal: Vec3 = { x: 0.0, y: 0.0, z: 3.0 };

  private readonly tmpVec: Vec3 = { x: 0, y: 0, z: 0 };

  public getDriverDoorWorldPos(vehicle: VehicleController, out?: Vec3): Vec3 {
    const t = vehicle.body.translation();
    const q = vehicle.body.rotation();
    rotateLocal(q, this.driverDoorLocal, this.tmpVec);
    const res = out ?? { x: 0, y: 0, z: 0 };
    res.x = t.x + this.tmpVec.x;
    res.y = t.y + this.tmpVec.y;
    res.z = t.z + this.tmpVec.z;
    return res;
  }

  public getDriverSeatWorldPos(vehicle: VehicleController, out?: Vec3): Vec3 {
    const t = vehicle.body.translation();
    const q = vehicle.body.rotation();
    rotateLocal(q, this.driverSeatLocal, this.tmpVec);
    const res = out ?? { x: 0, y: 0, z: 0 };
    res.x = t.x + this.tmpVec.x;
    res.y = t.y + this.tmpVec.y;
    res.z = t.z + this.tmpVec.z;
    return res;
  }

  public evaluate(
    isOnFoot: boolean,
    isDriving: boolean,
    charFeetX: number,
    charFeetY: number,
    charFeetZ: number,
    vehicle: VehicleController,
    isTouch: boolean,
  ): InteractionPromptState {
    const door = this.getDriverDoorWorldPos(vehicle);
    const dist = Math.hypot(charFeetX - door.x, charFeetY - (door.y - 0.5), charFeetZ - door.z);
    const nearDoor = isOnFoot && dist <= this.enterRadiusM;
    const safeToExit = vehicle.speedMs <= this.maxSafeExitSpeedMs;

    let promptText = '';
    if (nearDoor) {
      promptText = isTouch ? 'Tap Enter to Drive' : '[E] Enter Vehicle';
    } else if (isDriving) {
      promptText = safeToExit
        ? isTouch
          ? 'Tap Exit'
          : '[E] Exit Vehicle'
        : 'Stop vehicle to exit';
    }

    return {
      canEnter: nearDoor,
      canExit: isDriving && safeToExit,
      nearDoor,
      safeToExit,
      promptText,
      doorWorldX: door.x,
      doorWorldY: door.y,
      doorWorldZ: door.z,
    };
  }

  /**
   * Finds the safest obstacle-free standing position next to the vehicle.
   * Checks: driver door side -> passenger side -> rear -> front.
   */
  public findSafeExitPosition(
    vehicle: VehicleController,
    charPhysics: CharacterPhysics,
  ): ExitPlacement {
    const t = vehicle.body.translation();
    const q = vehicle.body.rotation();
    const heading = vehicle.getHeadingRad();

    const candidates: Array<{ local: Vec3; side: ExitPlacement['doorSide']; yawOffset: number }> = [
      { local: { x: 1.78, y: 0.0, z: 0.12 }, side: 'driver', yawOffset: -Math.PI * 0.5 },
      { local: this.passengerExitLocal, side: 'passenger', yawOffset: Math.PI * 0.5 },
      { local: this.rearExitLocal, side: 'rear', yawOffset: Math.PI },
      { local: this.frontExitLocal, side: 'front', yawOffset: 0 },
    ];

    for (const c of candidates) {
      rotateLocal(q, c.local, this.tmpVec);
      const wx = t.x + this.tmpVec.x;
      const wz = t.z + this.tmpVec.z;

      // Cast downward to find road/shoulder surface; reject if an obstacle wall blocks waist/chest height
      const rayHit = charPhysics.physics.castRay(wx, t.y + 0.9, wz, 0, -1, 0, 4.5, vehicle.body);
      if (rayHit && rayHit.pointY > t.y + 0.45) {
        continue; // Blocked by high wall/obstacle roof
      }
      const feetY = rayHit ? rayHit.pointY + 0.02 : t.y - 0.5;

      // Also check horizontal segment from vehicle center to candidate exit point isn't blocked by a wall
      const sideDx = wx - t.x;
      const sideDz = wz - t.z;
      const sideLen = Math.hypot(sideDx, sideDz);
      const sideHit =
        sideLen > 0.1
          ? charPhysics.physics.castRay(
              t.x,
              t.y + 0.45,
              t.z,
              sideDx / sideLen,
              0,
              sideDz / sideLen,
              sideLen + 0.25,
              vehicle.body,
            )
          : null;
      if (sideHit && sideHit.colliderHandle !== charPhysics.collider.handle) {
        continue; // Wall/guardrail sits directly beside door!
      }

      if (charPhysics.isPositionClear(wx, feetY, wz, vehicle.body)) {
        return {
          x: wx,
          feetY,
          z: wz,
          doorSide: c.side,
          exitYaw: heading + c.yawOffset,
        };
      }
    }

    // Fallback: roof-clear offset right beside driver door
    rotateLocal(q, { x: 1.78, y: 0.85, z: 0.12 }, this.tmpVec);
    return {
      x: t.x + this.tmpVec.x,
      feetY: t.y + 0.4,
      z: t.z + this.tmpVec.z,
      doorSide: 'driver',
      exitYaw: heading,
    };
  }
}
