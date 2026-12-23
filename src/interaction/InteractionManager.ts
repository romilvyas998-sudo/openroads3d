import type { CharacterController } from '@/character/CharacterController';
import type { GameplayModeManager } from '@/gameplay/GameplayModeManager';
import type { VehicleController } from '@/vehicle/VehicleController';
import type { VehicleRig } from '@/vehicle/VehicleRig';
import { EnterExitSystem } from './EnterExitSystem';
import { VehicleInteraction, type InteractionPromptState } from './VehicleInteraction';

/**
 * Facade managing vehicle proximity detection, interaction prompts,
 * obstacle-checked exit placement, and animated enter/exit transitions.
 */
export class InteractionManager {
  public readonly vehicleInteraction = new VehicleInteraction();
  public readonly enterExit: EnterExitSystem;

  private readonly modes: GameplayModeManager;
  private readonly character: CharacterController;
  private readonly vehicle: VehicleController;

  constructor(
    modes: GameplayModeManager,
    character: CharacterController,
    vehicle: VehicleController,
    vehicleRig: VehicleRig | null = null,
  ) {
    this.modes = modes;
    this.character = character;
    this.vehicle = vehicle;
    this.enterExit = new EnterExitSystem(
      modes,
      this.vehicleInteraction,
      character,
      vehicle,
      vehicleRig,
    );
  }

  public evaluatePrompt(isTouch: boolean): InteractionPromptState {
    const feet = this.character.getPosition();
    return this.vehicleInteraction.evaluate(
      this.modes.isOnFoot(),
      this.modes.isDriving(),
      feet.x,
      feet.y,
      feet.z,
      this.vehicle,
      isTouch,
    );
  }

  public tryInteract(): {
    action: 'enter' | 'exit' | 'none';
    started: boolean;
    reason?: 'moving' | 'too_far' | 'invalid_mode';
  } {
    if (this.modes.isDriving()) {
      const res = this.enterExit.tryExit();
      return { action: 'exit', started: res.started, reason: res.reason };
    }
    if (this.modes.isOnFoot()) {
      const ok = this.enterExit.tryEnter();
      return { action: 'enter', started: ok, reason: ok ? undefined : 'too_far' };
    }
    return { action: 'none', started: false, reason: 'invalid_mode' };
  }

  public update(dt: number): void {
    this.enterExit.update(dt);
  }

  public onOriginShift(shiftX: number, shiftZ: number): void {
    this.enterExit.onOriginShift(shiftX, shiftZ);
  }
}
