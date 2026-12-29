import type { TouchSteerMode } from '@/app/AppState';
import { clamp } from '@/core/math/mathUtils';
import type { InputManager } from '@/input/InputManager';

/**
 * Android / touchscreen overlay with TRUE simultaneous multi-touch pointerId isolation:
 * - Selectable Left/Right steering buttons, Virtual Steering Wheel, or Gyroscope tilt
 * - Progressive analog Gas & Brake pedals
 * - Always-available Handbrake (HB) button across ALL 3 touch modes
 * - Dynamic viewport scaling via CSS `--touch-scale`
 * - Strict scroll/zoom suppression inside touch play zones
 */
export class TouchOverlay {
  private readonly layer: HTMLElement;
  private readonly input: InputManager;
  private readonly isTouchDevice: boolean;
  private mode: TouchSteerMode = 'buttons';

  private leftZone!: HTMLElement;
  private rightZone!: HTMLElement;
  private interactBtn!: HTMLButtonElement;
  private gameplayMode: 'on_foot' | 'driving' = 'driving';
  private onInteract: (() => void) | null = null;
  private wheelEl: HTMLElement | null = null;
  private wheelActiveId: number | null = null;
  private wheelCenterX = 0;
  private wheelCenterY = 0;
  private wheelAngle = 0;

  constructor(root: HTMLElement, input: InputManager) {
    this.input = input;
    this.isTouchDevice = input.platformInfo.isTouch;

    if (this.isTouchDevice) {
      document.body.classList.add('is-touch');
      this.applyScale();
    }

    this.layer = document.createElement('div');
    this.layer.className = 'touch-layer';
    if (!this.isTouchDevice) {
      this.layer.classList.add('hidden');
    }

    this.layer.innerHTML = `
      <div class="touch-zone-left" id="touch-left"></div>
      <button class="touch-btn touch-interact hidden" id="touch-interact" type="button" aria-label="Enter or exit vehicle">ENTER</button>
      <div class="touch-zone-right" id="touch-right">
        <button class="touch-btn touch-hb" id="touch-hb" type="button" aria-label="Handbrake">HB</button>
        <button class="touch-btn touch-pedal-brake" id="touch-brake" type="button" aria-label="Brake pedal">BRAKE</button>
        <button class="touch-btn touch-pedal-gas" id="touch-gas" type="button" aria-label="Accelerator pedal">GAS</button>
      </div>
    `;

    // Prevent browser page scroll/zoom on touch controls without blocking Settings Drawer scroll
    this.layer.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
    this.layer.addEventListener('contextmenu', (e) => e.preventDefault());

    root.appendChild(this.layer);
    this.leftZone = this.layer.querySelector('#touch-left') as HTMLElement;
    this.rightZone = this.layer.querySelector('#touch-right') as HTMLElement;
    this.interactBtn = this.layer.querySelector('#touch-interact') as HTMLButtonElement;
    this.interactBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.hapticTap();
      this.onInteract?.();
    });

    this.bindPedalsAndHandbrake();
    this.setMode('buttons');
    window.addEventListener('resize', this.handleResize);
  }

  public setInteractCallback(cb: () => void): void {
    this.onInteract = cb;
  }

  public setInteractPrompt(visible: boolean, label: string): void {
    if (!this.isTouchDevice) return;
    this.interactBtn.classList.toggle('hidden', !visible);
    if (label) this.interactBtn.textContent = label;
  }

  /** Switches touch UI seamlessly between Driving controls and On-Foot walking/jump/sprint controls. */
  public setGameplayMode(mode: 'on_foot' | 'driving'): void {
    if (this.gameplayMode === mode) return;
    this.gameplayMode = mode;
    this.input.touchSteer = 0;
    this.input.touchThrottle = 0;
    this.input.touchBrake = 0;
    this.input.touchHandbrake = 0;
    this.input.touchMoveX = 0;
    this.input.touchMoveZ = 0;
    this.input.touchSprint = false;
    this.input.touchJump = false;

    if (mode === 'driving') {
      this.rightZone.innerHTML = `
        <button class="touch-btn touch-hb" id="touch-hb" type="button" aria-label="Handbrake">HB</button>
        <button class="touch-btn touch-pedal-brake" id="touch-brake" type="button" aria-label="Brake pedal">BRAKE</button>
        <button class="touch-btn touch-pedal-gas" id="touch-gas" type="button" aria-label="Accelerator pedal">GAS</button>
      `;
      this.bindPedalsAndHandbrake();
      this.setMode(this.mode);
    } else {
      this.leftZone.innerHTML = `
        <div class="touch-dpad">
          <button class="touch-btn touch-dpad-btn" id="walk-up" type="button" aria-label="Walk forward">&#9650;</button>
          <div class="touch-dpad-row">
            <button class="touch-btn touch-dpad-btn" id="walk-l" type="button" aria-label="Move left">&#9664;</button>
            <button class="touch-btn touch-dpad-btn" id="walk-d" type="button" aria-label="Walk back">&#9660;</button>
            <button class="touch-btn touch-dpad-btn" id="walk-r" type="button" aria-label="Move right">&#9654;</button>
          </div>
        </div>
      `;
      this.rightZone.innerHTML = `
        <button class="touch-btn touch-hb" id="walk-sprint" type="button" aria-label="Sprint">RUN</button>
        <button class="touch-btn touch-pedal-gas" id="walk-jump" type="button" style="height:82px;" aria-label="Jump">JUMP</button>
      `;
      let u = false, d = false, l = false, r = false;
      const syncWalk = () => {
        this.input.touchMoveZ = (u ? 1 : 0) - (d ? 1 : 0);
        this.input.touchMoveX = (r ? 1 : 0) - (l ? 1 : 0);
      };
      this.bindMultiTouchHold(this.leftZone.querySelector('#walk-up') as HTMLElement, (v) => { u = v; syncWalk(); });
      this.bindMultiTouchHold(this.leftZone.querySelector('#walk-d') as HTMLElement, (v) => { d = v; syncWalk(); });
      this.bindMultiTouchHold(this.leftZone.querySelector('#walk-l') as HTMLElement, (v) => { l = v; syncWalk(); });
      this.bindMultiTouchHold(this.leftZone.querySelector('#walk-r') as HTMLElement, (v) => { r = v; syncWalk(); });
      const spBtn = this.rightZone.querySelector('#walk-sprint') as HTMLElement;
      this.bindMultiTouchHold(spBtn, (v) => { this.input.touchSprint = v; spBtn.classList.toggle('pressed', v); });
      const jBtn = this.rightZone.querySelector('#walk-jump') as HTMLElement;
      this.bindMultiTouchHold(jBtn, (v) => { this.input.touchJump = v; jBtn.classList.toggle('pressed', v); });
    }
  }

  private readonly handleResize = (): void => {
    this.applyScale();
  };

  private applyScale(): void {
    const minDim = Math.min(window.innerWidth, window.innerHeight);
    let scale = 1.0;
    if (minDim < 380) scale = 0.82;
    else if (minDim < 460) scale = 0.92;
    else if (minDim >= 768) scale = 1.1;
    document.documentElement.style.setProperty('--touch-scale', String(scale));
  }

  private hapticTap(): void {
    try {
      if (typeof navigator !== 'undefined' && navigator.userActivation?.hasBeenActive) {
        navigator.vibrate?.(10);
      }
    } catch {
      // ignore unsupported vibration API
    }
  }

  public setMode(mode: TouchSteerMode): void {
    this.mode = mode;
    if (this.gameplayMode !== 'driving') return;
    this.input.touchSteer = 0;
    this.wheelAngle = 0;
    this.wheelEl = null;
    this.wheelActiveId = null;

    if (mode === 'buttons') {
      this.leftZone.innerHTML = `
        <button class="touch-btn" id="touch-steer-l" type="button" aria-label="Steer left">&#9664;</button>
        <button class="touch-btn" id="touch-steer-r" type="button" aria-label="Steer right">&#9654;</button>
      `;
      const btnL = this.leftZone.querySelector('#touch-steer-l') as HTMLElement;
      const btnR = this.leftZone.querySelector('#touch-steer-r') as HTMLElement;
      let leftHeld = false;
      let rightHeld = false;

      const sync = () => {
        this.input.touchSteer = (rightHeld ? 1 : 0) - (leftHeld ? 1 : 0);
        btnL.classList.toggle('pressed', leftHeld);
        btnR.classList.toggle('pressed', rightHeld);
      };

      this.bindMultiTouchHold(btnL, (down) => {
        leftHeld = down;
        sync();
      });
      this.bindMultiTouchHold(btnR, (down) => {
        rightHeld = down;
        sync();
      });
    } else if (mode === 'wheel') {
      this.leftZone.innerHTML = `<div class="touch-wheel" id="touch-wheel" aria-label="Steering wheel"></div>`;
      this.wheelEl = this.leftZone.querySelector('#touch-wheel') as HTMLElement;
      this.bindWheel(this.wheelEl);
    } else {
      // Gyro mode keeps left side open and minimal
      this.leftZone.innerHTML = `<div class="hud-pill" style="opacity:0.78;pointer-events:none;">Tilt to Steer</div>`;
    }
  }

  private bindPedalsAndHandbrake(): void {
    const gas = this.layer.querySelector('#touch-gas') as HTMLElement;
    const brake = this.layer.querySelector('#touch-brake') as HTMLElement;
    const hb = this.layer.querySelector('#touch-hb') as HTMLElement;

    const bindAnalogPad = (el: HTMLElement, onValue: (v: number) => void) => {
      const activePointers = new Set<number>();

      const updateFromEvent = (e: PointerEvent) => {
        const rect = el.getBoundingClientRect();
        const relY = 1 - clamp((e.clientY - rect.top) / rect.height, 0, 1);
        const val = clamp(0.32 + relY * 0.68, 0, 1);
        // Live visual fill bar inside pedal matching analog pressure
        const tint = el.id === 'touch-gas' ? '16, 185, 129' : '239, 68, 68';
        const pct = Math.round(val * 100);
        el.style.background = `linear-gradient(0deg, rgba(${tint}, 0.62) ${pct}%, rgba(15, 23, 42, 0.62) ${pct}%)`;
        onValue(val);
      };

      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        activePointers.add(e.pointerId);
        el.setPointerCapture(e.pointerId);
        el.classList.add('pressed');
        this.hapticTap();
        updateFromEvent(e);
      });
      el.addEventListener('pointermove', (e) => {
        if (!activePointers.has(e.pointerId)) return;
        updateFromEvent(e);
      });
      const release = (e: PointerEvent) => {
        activePointers.delete(e.pointerId);
        if (activePointers.size === 0) {
          el.classList.remove('pressed');
          el.style.background = '';
          onValue(0);
        }
      };
      el.addEventListener('pointerup', release);
      el.addEventListener('pointercancel', release);
    };

    bindAnalogPad(gas, (v) => {
      this.input.touchThrottle = v;
    });
    bindAnalogPad(brake, (v) => {
      this.input.touchBrake = v;
    });
    this.bindMultiTouchHold(hb, (down) => {
      this.input.touchHandbrake = down ? 1 : 0;
      hb.classList.toggle('pressed', down);
    });
  }

  /** Tracks exact active pointerIds so unrelated finger lifts never cancel steering/handbrake. */
  private bindMultiTouchHold(el: HTMLElement, cb: (down: boolean) => void): void {
    const active = new Set<number>();
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      active.add(e.pointerId);
      el.setPointerCapture(e.pointerId);
      this.hapticTap();
      cb(true);
    });
    const end = (e: PointerEvent) => {
      active.delete(e.pointerId);
      if (active.size === 0) cb(false);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  private bindWheel(el: HTMLElement): void {
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.wheelActiveId !== null) return;
      const rect = el.getBoundingClientRect();
      this.wheelCenterX = rect.left + rect.width * 0.5;
      this.wheelCenterY = rect.top + rect.height * 0.5;
      this.wheelActiveId = e.pointerId;
      el.setPointerCapture(e.pointerId);
      this.updateWheelFromPointer(e.clientX, e.clientY);
    });
    el.addEventListener('pointermove', (e) => {
      if (this.wheelActiveId !== e.pointerId) return;
      this.updateWheelFromPointer(e.clientX, e.clientY);
    });
    const end = (e: PointerEvent) => {
      if (this.wheelActiveId !== e.pointerId) return;
      this.wheelActiveId = null;
      this.wheelAngle = 0;
      this.input.touchSteer = 0;
      el.style.transition = 'transform 0.16s cubic-bezier(0.22, 1, 0.36, 1)';
      el.style.transform = 'rotate(0deg)';
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  private updateWheelFromPointer(x: number, y: number): void {
    if (!this.wheelEl || this.mode !== 'wheel') return;
    this.wheelEl.style.transition = 'none';
    const dx = x - this.wheelCenterX;
    const dy = y - this.wheelCenterY;
    const ang = Math.atan2(dx, Math.max(12, -dy)) * (180 / Math.PI);
    this.wheelAngle = clamp(ang * 1.45, -105, 105);
    this.wheelEl.style.transform = `rotate(${this.wheelAngle}deg)`;
    this.input.touchSteer = clamp(this.wheelAngle / 95, -1, 1);
  }

  public setVisible(visible: boolean): void {
    if (!this.isTouchDevice) return;
    this.layer.classList.toggle('hidden', !visible);
  }

  public dispose(): void {
    window.removeEventListener('resize', this.handleResize);
  }
}
