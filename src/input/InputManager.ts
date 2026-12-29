import { clamp, moveToward } from '@/core/math/mathUtils';
import type { TouchSteerMode } from '@/app/AppState';
import {
  applyAxisCurve,
  detectCurrentPlatform,
  mapGyroTiltToSteer,
  type PlatformInfo,
} from './PlatformDetector';

export interface UnifiedInputState {
  steer: number; // -1 (left) .. +1 (right)
  throttle: number; // 0..1
  brake: number; // 0..1
  handbrake: number; // 0..1
  sportBoost: boolean;
  lookBehind: boolean;
  shiftUp: boolean;
  shiftDown: boolean;
  horn: boolean;
  manualOverrideActive: boolean;
}

export interface OnFootInputState {
  moveX: number; // -1 (left) .. +1 (right)
  moveZ: number; // -1 (back) .. +1 (forward)
  sprint: boolean;
  jump: boolean;
}

export interface InputActionCallbacks {
  onToggleAutodrive: () => void;
  onToggleCruise: () => void;
  onInteract: () => void; // E key / Android Enter-Exit button
  onCycleCamera: () => void;
  onCycleHeadlights: () => void;
  onTurnLeftSignal?: () => void;
  onTurnRightSignal?: () => void;
  onToggleHazards?: () => void;
  onResetToRoad: () => void;
  onTogglePause: () => void;
  onToggleMute: () => void;
  onOrbitDelta: (dx: number, dy: number) => void;
  onUserGesture: () => void;
}

/**
 * Unified cross-platform input manager combining:
 * - Windows PC Keyboard (WASD / Arrows / Space / Q / E / F / C / L / H / R / M / Esc)
 * - Mouse Drag Orbit Camera
 * - Gamepad API (Xbox / DualSense / generic steering wheel axes)
 * - Android Touch (Buttons / Virtual Steering Wheel / Gyroscope Tilt)
 */
export class InputManager {
  public readonly platformInfo: PlatformInfo;
  public steerSensitivity = 1.0;
  public gamepadDeadzone = 0.08;
  public touchSteerMode: TouchSteerMode = 'buttons';
  public gyroSensitivity = 1.25;
  public gyroNeutralGamma = 0;
  public activeSource: 'keyboard' | 'touch' | 'gamepad' | 'gyro' = 'keyboard';

  // Digital keyboard states
  private readonly keys = new Set<string>();
  private keySteer = 0;
  private keyThrottle = 0;
  private keyBrake = 0;
  private pendingShiftUp = false;
  private pendingShiftDown = false;

  // Touch inputs (driven by TouchOverlay UI)
  public touchSteer = 0;
  public touchThrottle = 0;
  public touchBrake = 0;
  public touchHandbrake = 0;
  public touchHorn = false;
  // On-foot touch inputs (strictly isolated from driving!)
  public touchMoveX = 0;
  public touchMoveZ = 0;
  public touchSprint = false;
  public touchJump = false;

  // Gyroscope state
  private gyroEnabled = false;
  private gyroRawTilt = 0;
  private gyroAvailable = false;

  // Mouse drag state
  private dragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // Gamepad previous button states for edge triggers
  private prevGpButtons: boolean[] = [];

  private readonly callbacks: InputActionCallbacks;
  private readonly canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement, callbacks: InputActionCallbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.platformInfo = detectCurrentPlatform();
    this.activeSource = this.platformInfo.isTouch ? 'touch' : 'keyboard';
    this.attachEvents();
  }

  private attachEvents(): void {
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);

    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('touchmove', this.preventScroll, { passive: false });
    this.canvas.addEventListener('contextmenu', this.preventContext);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);
    window.addEventListener('deviceorientation', this.handleOrientation);
  }

  private readonly preventScroll = (e: TouchEvent): void => {
    e.preventDefault();
  };

  private readonly preventContext = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    this.callbacks.onUserGesture();
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
      return;
    }

    const code = e.code;
    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      e.preventDefault();
    }

    const isRepeat = this.keys.has(code);
    this.keys.add(code);
    if (isRepeat) return;

    if (code === 'KeyF') this.callbacks.onToggleAutodrive();
    else if (code === 'KeyG') this.callbacks.onToggleCruise();
    else if (code === 'KeyE') this.callbacks.onInteract();
    else if (code === 'KeyC') this.callbacks.onCycleCamera();
    else if (code === 'KeyL') this.callbacks.onCycleHeadlights();
    else if (code === 'KeyQ' || code === 'BracketLeft') this.callbacks.onTurnLeftSignal?.();
    else if (code === 'KeyY' || code === 'BracketRight') this.callbacks.onTurnRightSignal?.();
    else if (code === 'KeyB') this.callbacks.onToggleHazards?.();
    else if (code === 'KeyR') this.callbacks.onResetToRoad();
    else if (code === 'Escape' || code === 'KeyP') this.callbacks.onTogglePause();
    else if (code === 'KeyM') this.callbacks.onToggleMute();
    else if (code === 'KeyX') this.pendingShiftUp = true;
    else if (code === 'KeyZ') this.pendingShiftDown = true;
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly handleBlur = (): void => {
    this.keys.clear();
    this.touchSteer = 0;
    this.touchThrottle = 0;
    this.touchBrake = 0;
    this.touchHandbrake = 0;
    this.touchHorn = false;
    this.touchMoveX = 0;
    this.touchMoveZ = 0;
    this.touchSprint = false;
    this.touchJump = false;
    this.dragging = false;
  };

  private readonly handlePointerDown = (e: PointerEvent): void => {
    this.callbacks.onUserGesture();
    // Prevent emulated mouse events on mobile browsers from interfering with touch controls
    if (this.platformInfo.isMobile && e.pointerType === 'mouse') return;
    if (e.button === 0 || e.pointerType === 'touch') {
      this.dragging = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    }
  };

  private readonly handlePointerMove = (e: PointerEvent): void => {
    if (!this.dragging) return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.callbacks.onOrbitDelta(dx, dy);
  };

  private readonly handlePointerUp = (): void => {
    this.dragging = false;
  };

  private readonly handleOrientation = (e: DeviceOrientationEvent): void => {
    if (e.beta === null && e.gamma === null) return;
    this.gyroAvailable = true;
    if (!this.gyroEnabled || this.touchSteerMode !== 'gyro') return;

    // Landscape steering tilts device around its long axis (beta on most Android devices)
    const angle = screen.orientation?.angle ?? 0;
    let raw = 0;
    if (angle === 90) raw = e.beta ?? 0;
    else if (angle === -90 || angle === 270) raw = -(e.beta ?? 0);
    else raw = e.gamma ?? 0;

    this.gyroRawTilt = raw;
  };

  public async requestGyroPermission(): Promise<boolean> {
    const devOri = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof devOri?.requestPermission === 'function') {
      try {
        const res = await devOri.requestPermission();
        this.gyroEnabled = res === 'granted';
        return this.gyroEnabled;
      } catch {
        this.gyroEnabled = false;
        return false;
      }
    }
    this.gyroEnabled = true;
    return true;
  }

  public calibrateGyro(): void {
    this.gyroNeutralGamma = this.gyroRawTilt;
  }

  public isGyroAvailable(): boolean {
    return this.gyroAvailable || 'DeviceOrientationEvent' in window;
  }

  private lastRumbleTime = 0;

  public triggerHaptic(strong: number, weak: number, durationMs = 70): void {
    const now = performance.now();
    if (now - this.lastRumbleTime < 85) return;
    const pads = navigator.getGamepads?.() ?? [];
    const pad = pads.find((p) => p && p.connected);
    const act = (pad as unknown as {
      vibrationActuator?: {
        playEffect?: (type: string, opts: { duration: number; strongMagnitude: number; weakMagnitude: number }) => Promise<unknown>;
      };
    })?.vibrationActuator;
    if (act?.playEffect) {
      this.lastRumbleTime = now;
      void act
        .playEffect('dual-rumble', {
          duration: durationMs,
          strongMagnitude: clamp(strong, 0, 1),
          weakMagnitude: clamp(weak, 0, 1),
        })
        .catch(() => undefined);
    }
  }

  public poll(dt: number): UnifiedInputState {
    // 1. Keyboard progressive smoothing with fast counter-steer snap
    const wantLeft = this.keys.has('KeyA') || this.keys.has('ArrowLeft');
    const wantRight = this.keys.has('KeyD') || this.keys.has('ArrowRight');
    const wantThrottle = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const wantBrake = this.keys.has('KeyS') || this.keys.has('ArrowDown');
    const wantHandbrake = this.keys.has('Space');
    const wantHorn = this.keys.has('KeyH');
    const wantSportBoost = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const wantLookBehind = this.keys.has('KeyB');

    const targetKeySteer = (wantRight ? 1 : 0) - (wantLeft ? 1 : 0);
    const isCounterSteer = targetKeySteer !== 0 && Math.sign(targetKeySteer) !== Math.sign(this.keySteer) && Math.abs(this.keySteer) > 0.08;
    const baseTurnRate = 3.2 * this.steerSensitivity;
    const steerRate =
      targetKeySteer === 0
        ? 8.5 // Crisp effortless self-centering release
        : isCounterSteer
          ? baseTurnRate * 2.4 // Instant calm counter-steer when catching slides or S-bends
          : baseTurnRate;
    this.keySteer = moveToward(this.keySteer, targetKeySteer, steerRate * dt);
    // Smooth non-linear shaping gives ultra-calm straight-line control while still hitting full lock easily
    const curvedKeySteer = Math.sign(this.keySteer) * Math.pow(Math.abs(this.keySteer), 1.45);

    const throttleRate = wantThrottle ? (wantSportBoost ? 6.5 : 4.2) : 6.4;
    this.keyThrottle = moveToward(this.keyThrottle, wantThrottle ? 1 : 0, throttleRate * dt);
    this.keyBrake = moveToward(this.keyBrake, wantBrake ? 1 : 0, (wantBrake ? 5.6 : 7.8) * dt);

    // 2. Gamepad polling (XInput / DualSense / Steering Wheel)
    let gpSteer = 0;
    let gpThrottle = 0;
    let gpBrake = 0;
    let gpHandbrake = 0;
    let gpShiftUp = false;
    let gpShiftDown = false;
    let gpHorn = false;

    const pads = navigator.getGamepads?.() ?? [];
    const pad = pads.find((p) => p && p.connected);
    if (pad) {
      gpSteer = applyAxisCurve(pad.axes[0] ?? 0, this.gamepadDeadzone, 1.35, this.steerSensitivity);
      gpThrottle = pad.buttons[7]?.value ?? 0; // RT
      gpBrake = pad.buttons[6]?.value ?? 0; // LT
      gpHandbrake = pad.buttons[0]?.pressed ? 1 : 0; // A / Cross

      const edge = (idx: number) => Boolean(pad.buttons[idx]?.pressed && !this.prevGpButtons[idx]);
      if (edge(3)) this.callbacks.onToggleAutodrive(); // Y
      if (edge(8)) this.callbacks.onCycleCamera(); // Select/View
      if (edge(1)) this.callbacks.onResetToRoad(); // B
      if (edge(9)) this.callbacks.onTogglePause(); // Start/Menu
      if (edge(12)) this.callbacks.onCycleHeadlights(); // D-Pad Up
      if (edge(5)) gpShiftUp = true; // RB
      if (edge(4)) gpShiftDown = true; // LB
      gpHorn = Boolean(pad.buttons[10]?.pressed); // L3

      // Right Stick smooth free-look camera orbit while driving
      const rx = applyAxisCurve(pad.axes[2] ?? 0, 0.14, 1.2, 1.0);
      const ry = applyAxisCurve(pad.axes[3] ?? 0, 0.14, 1.2, 1.0);
      if (Math.abs(rx) > 0 || Math.abs(ry) > 0) {
        this.callbacks.onOrbitDelta(rx * 18, ry * 14);
      }

      if (Math.abs(gpSteer) > 0.05 || gpThrottle > 0.05 || gpBrake > 0.05) {
        this.activeSource = 'gamepad';
      }
      this.prevGpButtons = pad.buttons.map((b) => b.pressed);
    }

    // 3. Gyroscope steer when enabled on Android
    let gyroSteer = 0;
    if (this.touchSteerMode === 'gyro' && this.gyroEnabled) {
      gyroSteer = mapGyroTiltToSteer(this.gyroRawTilt, this.gyroNeutralGamma, 2.0, this.gyroSensitivity);
      if (Math.abs(gyroSteer) > 0.05) this.activeSource = 'gyro';
    }

    // Keep PC keyboard inputs isolated from active Android touchscreen controls
    let steer = 0;
    let throttle = 0;
    let brake = 0;
    let handbrake = 0;

    if (this.platformInfo.isTouch && !this.platformInfo.isAndroid && this.activeSource === 'keyboard') {
      steer = curvedKeySteer;
      throttle = this.keyThrottle;
      brake = this.keyBrake;
      handbrake = wantHandbrake ? 1 : 0;
    } else if (this.platformInfo.isTouch) {
      // Touch platform: prioritize active touch/gyro/gamepad; keyboard still works if user connects BT keyboard
      const activeTouchSteer = this.touchSteerMode === 'gyro' ? gyroSteer : this.touchSteer;
      steer = Math.abs(activeTouchSteer) >= Math.abs(gpSteer) ? activeTouchSteer : gpSteer;
      if (Math.abs(curvedKeySteer) > Math.abs(steer)) steer = curvedKeySteer;
      throttle = Math.max(this.touchThrottle, gpThrottle, this.keyThrottle);
      brake = Math.max(this.touchBrake, gpBrake, this.keyBrake);
      handbrake = Math.max(this.touchHandbrake, gpHandbrake, wantHandbrake ? 1 : 0);
    } else {
      // Desktop platform: keyboard + gamepad (never affected by stale touch values)
      steer = Math.abs(gpSteer) > Math.abs(curvedKeySteer) ? gpSteer : curvedKeySteer;
      throttle = Math.max(this.keyThrottle, gpThrottle);
      brake = Math.max(this.keyBrake, gpBrake);
      handbrake = Math.max(wantHandbrake ? 1 : 0, gpHandbrake);
    }

    if (wantLeft || wantRight || wantThrottle || wantBrake) this.activeSource = 'keyboard';
    if (this.touchThrottle > 0 || this.touchBrake > 0 || Math.abs(this.touchSteer) > 0.01) {
      this.activeSource = 'touch';
    }

    const shiftUp = this.pendingShiftUp || gpShiftUp;
    const shiftDown = this.pendingShiftDown || gpShiftDown;
    this.pendingShiftUp = false;
    this.pendingShiftDown = false;

    const manualOverrideActive =
      Math.abs(steer) > 0.25 || brake > 0.3 || handbrake > 0.3 || wantLeft || wantRight || wantBrake;

    return {
      steer: clamp(steer, -1, 1),
      throttle: clamp(throttle, 0, 1),
      brake: clamp(brake, 0, 1),
      handbrake: clamp(handbrake, 0, 1),
      sportBoost: wantSportBoost,
      lookBehind: wantLookBehind,
      shiftUp,
      shiftDown,
      horn: wantHorn || gpHorn || this.touchHorn,
      manualOverrideActive,
    };
  }

  /** Dedicated normalized on-foot input polling (mutually exclusive from vehicle controls). */
  public pollOnFoot(): OnFootInputState {
    const left = this.keys.has('KeyA') || this.keys.has('ArrowLeft');
    const right = this.keys.has('KeyD') || this.keys.has('ArrowRight');
    const fwd = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const back = this.keys.has('KeyS') || this.keys.has('ArrowDown');
    const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchSprint;
    const jump = this.keys.has('Space') || this.touchJump;

    let moveX = (right ? 1 : 0) - (left ? 1 : 0);
    let moveZ = (fwd ? 1 : 0) - (back ? 1 : 0);

    // Gamepad left stick support on foot
    const pad = (navigator.getGamepads?.() ?? []).find((p) => p && p.connected);
    if (pad) {
      const gx = applyAxisCurve(pad.axes[0] ?? 0, this.gamepadDeadzone, 1.15, 1.0);
      const gy = applyAxisCurve(-(pad.axes[1] ?? 0), this.gamepadDeadzone, 1.15, 1.0);
      if (Math.abs(gx) > Math.abs(moveX)) moveX = gx;
      if (Math.abs(gy) > Math.abs(moveZ)) moveZ = gy;
    }

    if (Math.abs(this.touchMoveX) > Math.abs(moveX)) moveX = this.touchMoveX;
    if (Math.abs(this.touchMoveZ) > Math.abs(moveZ)) moveZ = this.touchMoveZ;

    // Right-stick camera orbit on foot too
    if (pad) {
      const rx = applyAxisCurve(pad.axes[2] ?? 0, 0.14, 1.2, 1.0);
      const ry = applyAxisCurve(pad.axes[3] ?? 0, 0.14, 1.2, 1.0);
      if (Math.abs(rx) > 0 || Math.abs(ry) > 0) this.callbacks.onOrbitDelta(rx * 18, ry * 14);
    }

    return {
      moveX: clamp(moveX, -1, 1),
      moveZ: clamp(moveZ, -1, 1),
      sprint,
      jump,
    };
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('touchmove', this.preventScroll);
    this.canvas.removeEventListener('contextmenu', this.preventContext);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);
    window.removeEventListener('deviceorientation', this.handleOrientation);
  }
}
