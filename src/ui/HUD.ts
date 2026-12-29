import type {
  BiomeId,
  GameSettings,
  HandlingPresetId,
  PerfSnapshot,
  QualityTierId,
  ShadowQualityId,
  TextureQualityId,
  TouchSteerMode,
  VehicleTelemetry,
  WeatherId,
} from '@/app/AppState';
import { BIOME_LIST } from '@/world/terrain/BiomeRegistry';
import { VEHICLE_LIST, type VehicleId } from '@/vehicle/VehicleRegistry';

export type SettingsTabId = 'world' | 'graphics' | 'audio' | 'controls' | 'about';

export interface HUDCallbacks {
  onSettingChange: (patch: Partial<GameSettings>) => void;
  onToggleAutodrive: () => void;
  onInteract: () => void;
  onCycleCamera: () => void;
  onCycleHeadlights: () => void;
  onToggleDayNight: () => void;
  onTurnLeftSignal: () => void;
  onTurnRightSignal: () => void;
  onToggleHazards: () => void;
  onResetToRoad: () => void;
  onRandomSeed: () => void;
  onCalibrateGyro: () => void;
  onRequestGyro: () => void;
  onToggleFullscreen: () => void;
  onInstallPwa: () => void;
  onOpenMainMenu: () => void;
  onDrawerStateChange: (open: boolean) => void;
}

/**
 * Clean, responsive HTML/CSS HUD + Collapsible Settings Drawer + Debug Overlay.
 * Uses throttled DOM text updates for near-zero runtime overhead.
 */
export class HUD {
  private readonly root: HTMLElement;
  private readonly callbacks: HUDCallbacks;

  private autodriveBtn!: HTMLButtonElement;
  private exitCarBtn!: HTMLButtonElement;
  private interactPillEl!: HTMLElement;
  private lightsBtn!: HTMLButtonElement;
  private dayNightBtn!: HTMLButtonElement;
  private sigLeftBtn!: HTMLButtonElement;
  private sigRightBtn!: HTMLButtonElement;
  private sigHazardBtn!: HTMLButtonElement;
  private camBtn!: HTMLButtonElement;
  private muteBtn!: HTMLButtonElement;
  private installBtn!: HTMLButtonElement;

  private speedValueEl!: HTMLElement;
  private speedUnitEl!: HTMLElement;
  private gearEl!: HTMLElement;
  private rpmFillEl!: HTMLElement;
  private rpmValEl!: HTMLElement;
  private absDotEl!: HTMLElement;
  private tcDotEl!: HTMLElement;
  private hbDotEl!: HTMLElement;
  private damageEl!: HTMLElement;
  private tripEl!: HTMLElement;
  private headingEl!: HTMLElement;
  private surfaceEl!: HTMLElement;
  private elevEl!: HTMLElement;
  private toastEl!: HTMLElement;
  private debugEl!: HTMLElement;

  private drawerEl!: HTMLElement;
  private backdropEl!: HTMLElement;
  private drawerOpen = false;
  private activeTab: SettingsTabId = 'world';
  private toastTimer = 0;

  private settings: GameSettings;

  constructor(root: HTMLElement, settings: GameSettings, callbacks: HUDCallbacks) {
    this.root = root;
    this.settings = settings;
    this.callbacks = callbacks;
    this.buildDOM();
    this.syncSettingsUI(settings);
  }

  private buildDOM(): void {
    const biomeOptions = BIOME_LIST.map((b) => `<option value="${b.id}">${b.name}</option>`).join('');
    const vehicleOptions = VEHICLE_LIST.map((v) => `<option value="${v.id}">${v.name}</option>`).join('');
    const weatherButtons: Array<{ id: WeatherId; label: string }> = [
      { id: 'clear', label: 'Clear' },
      { id: 'overcast', label: 'Cloudy' },
      { id: 'fog', label: 'Fog' },
      { id: 'rain', label: 'Rain' },
      { id: 'snow', label: 'Snow' },
    ];
    const qualityOptions: Array<{ id: QualityTierId; label: string }> = [
      { id: 'auto', label: 'Auto' },
      { id: 'ultra-low', label: 'Ultra-Low' },
      { id: 'low', label: 'Low' },
      { id: 'medium', label: 'Medium' },
      { id: 'high', label: 'High' },
      { id: 'ultra', label: 'Ultra' },
    ];

    this.root.innerHTML = `
      <div class="hud-bar-top">
        <div class="hud-group">
          <button id="btn-exit-car" class="hud-pill" type="button" title="Enter / Exit Vehicle (E)">Exit Car</button>
          <button id="btn-autodrive" class="hud-pill" type="button" title="Toggle Autodrive (F)">Autodrive</button>
          <button id="btn-camera" class="hud-pill" type="button" title="Cycle Camera (C)">Chase</button>
          <button id="btn-lights" class="hud-pill" type="button" title="Headlights (L)">Lights</button>
          <button id="btn-day-night" class="hud-pill" type="button" title="Switch Day / Night Mode (T)">Night</button>
          <button id="btn-reset" class="hud-pill" type="button" title="Reset to Road (R)">Reset</button>
        </div>
        <div class="hud-group">
          <button id="btn-install" class="hud-pill hidden" type="button">Install App</button>
          <button id="btn-fullscreen" class="hud-pill" type="button" title="Fullscreen">Full</button>
          <button id="btn-mute" class="hud-pill" type="button" title="Mute Audio (M)">Sound</button>
          <button id="btn-settings" class="hud-pill" type="button" title="Pause / Settings (Esc)">Pause</button>
        </div>
      </div>

      <div id="debug-overlay" class="debug-overlay hidden"></div>
      <div id="hud-toast" class="toast" role="status" aria-live="polite"></div>
      <div id="interaction-prompt" class="interaction-prompt hidden" role="status"></div>
      <div class="rotate-banner">Rotate device to landscape for best driving view</div>

      <div class="hud-trip">
        <span id="biome-val" style="color:var(--accent-sky);font-weight:600;">Alpine Mountains</span>
        <span id="weather-val" class="hud-meta-chip">Clear</span>
        <span>Trip <strong id="trip-val">0.0 km</strong></span>
        <span>Hdg <strong id="hdg-val">N</strong></span>
        <span>Alt <strong id="elev-val">0 m</strong></span>
        <span id="surf-val">Asphalt</span>
      </div>

      <div class="hud-cluster">
        <div class="signal-strip" aria-label="Turn signals">
          <button id="btn-sig-left" class="sig-btn" type="button" title="Left Turn Signal (Q / [)">&#9664;</button>
          <button id="btn-sig-haz" class="sig-btn hazard" type="button" title="Hazard Lights (B)">&#9888;</button>
          <button id="btn-sig-right" class="sig-btn" type="button" title="Right Turn Signal (Y / ])">&#9654;</button>
        </div>
        <div id="damage-val" class="damage-chip hidden" title="Vehicle Integrity (Press R to Repair & Reset)">100%</div>
        <div class="rpm-bar-wrap">
          <div class="status-dots">
            <span id="dot-abs">ABS</span>
            <span id="dot-tc">TC</span>
            <span id="dot-hb">HB</span>
          </div>
          <div class="rpm-bar"><div id="rpm-fill" class="rpm-bar-fill"></div></div>
          <span id="rpm-val" style="font-size:0.62rem;color:var(--text-muted);text-align:right;">900 RPM</span>
        </div>
        <div id="gear-val" class="gear-badge">1</div>
        <div class="speed-readout">
          <span id="speed-val" class="speed-value">0</span>
          <span id="speed-unit" class="speed-unit">km/h</span>
        </div>
      </div>

      <div id="settings-backdrop" class="settings-backdrop hidden"></div>
      <aside id="settings-drawer" class="settings-drawer hidden" aria-label="Game Settings">
        <div class="drawer-header">
          <h2>Paused · OpenRoads3D</h2>
          <button id="drawer-close" class="icon-close-btn" type="button" aria-label="Resume game">&times;</button>
        </div>
        <div style="display:flex;gap:8px;">
          <button id="btn-resume" class="primary-btn" type="button" style="flex:1;">Resume</button>
          <button id="btn-main-menu" class="small-btn" type="button" style="padding:0.6rem 0.9rem;border-radius:999px;">Main Menu</button>
        </div>

        <div class="drawer-tabs" role="tablist">
          <button class="drawer-tab active" data-tab="world" type="button">World</button>
          <button class="drawer-tab" data-tab="graphics" type="button">Graphics</button>
          <button class="drawer-tab" data-tab="audio" type="button">Audio</button>
          <button class="drawer-tab" data-tab="controls" type="button">Controls</button>
          <button class="drawer-tab" data-tab="about" type="button">About</button>
        </div>

        <section class="setting-section" data-tab-panel="world">
          <h3>World &amp; Environment</h3>
          <div class="setting-row">
            <label for="sel-biome">Biome</label>
            <select id="sel-biome">${biomeOptions}</select>
          </div>
          <div class="setting-row">
            <label for="chk-auto-biome">Endless Biome Journey</label>
            <input id="chk-auto-biome" type="checkbox" />
          </div>
          <div class="setting-row">
            <label for="chk-traffic">Two-Way Traffic</label>
            <input id="chk-traffic" type="checkbox" />
          </div>
          <div class="setting-row">
            <label for="inp-seed">World Seed</label>
            <div style="display:flex;gap:6px;">
              <input id="inp-seed" type="number" style="width:96px;" />
              <button id="btn-rand-seed" class="small-btn" type="button">New</button>
            </div>
          </div>
          <div class="chip-grid" id="weather-chips">
            ${weatherButtons.map((w) => `<button class="chip-btn" data-weather="${w.id}" type="button">${w.label}</button>`).join('')}
          </div>
          <div class="chip-grid" id="tod-chips" style="grid-template-columns:repeat(4,1fr);">
            <button class="chip-btn" data-tod="6.3" type="button">Dawn</button>
            <button class="chip-btn" data-tod="12.5" type="button">Day</button>
            <button class="chip-btn" data-tod="17.8" type="button">Sunset</button>
            <button class="chip-btn" data-tod="22.8" type="button">Night</button>
          </div>
          <div class="setting-row">
            <label for="rng-time">Time of Day (<span id="lbl-time">15:30</span>)</label>
            <input id="rng-time" type="range" min="0" max="24" step="0.1" />
          </div>
          <div class="setting-row">
            <label for="chk-cycle-time">Cycle Time</label>
            <input id="chk-cycle-time" type="checkbox" />
          </div>
        </section>

        <section class="setting-section" data-tab-panel="world">
          <h3>Vehicle &amp; Assists</h3>
          <div class="setting-row">
            <label for="sel-vehicle">Vehicle</label>
            <select id="sel-vehicle">${vehicleOptions}</select>
          </div>
          <div class="setting-row">
            <label for="rng-cruise">Autodrive Speed (<span id="lbl-cruise">85</span>)</label>
            <input id="rng-cruise" type="range" min="40" max="150" step="5" />
          </div>
          <div class="setting-row">
            <label for="sel-handling">Handling Feel</label>
            <select id="sel-handling">
              <option value="comfort">Comfort (Smooth)</option>
              <option value="balanced">Balanced</option>
              <option value="sport">Sport (Sharp)</option>
              <option value="drift">Drift (Loose Rear)</option>
            </select>
          </div>
          <div class="setting-row">
            <label for="sel-gearbox">Gearbox</label>
            <select id="sel-gearbox">
              <option value="auto">Automatic</option>
              <option value="manual">Manual (Q / E)</option>
            </select>
          </div>
          <div class="setting-row">
            <label for="chk-abs">ABS Braking</label>
            <input id="chk-abs" type="checkbox" />
          </div>
          <div class="setting-row">
            <label for="chk-tc">Traction Control</label>
            <input id="chk-tc" type="checkbox" />
          </div>
          <div class="setting-row">
            <label for="sel-units">Units</label>
            <select id="sel-units">
              <option value="kmh">km/h</option>
              <option value="mph">mph</option>
            </select>
          </div>
        </section>

        <section class="setting-section hidden" data-tab-panel="controls">
          <h3>Controls &amp; Sensitivity</h3>
          <div class="setting-row">
            <label for="sel-touch-mode">Android Steer</label>
            <select id="sel-touch-mode">
              <option value="buttons">Buttons</option>
              <option value="wheel">Steering Wheel</option>
              <option value="gyro">Tilt / Gyro</option>
            </select>
          </div>
          <div class="setting-row" id="gyro-row">
            <label>Gyro Controls</label>
            <div style="display:flex;gap:6px;">
              <button id="btn-gyro-enable" class="small-btn" type="button">Enable</button>
              <button id="btn-gyro-cal" class="small-btn" type="button">Calibrate</button>
            </div>
          </div>
          <div class="setting-row">
            <label for="rng-steer-sens">Steer Sensitivity</label>
            <input id="rng-steer-sens" type="range" min="0.5" max="1.8" step="0.05" />
          </div>
          <div class="setting-row">
            <label for="rng-gyro-sens">Gyro Sensitivity</label>
            <input id="rng-gyro-sens" type="range" min="0.5" max="2.5" step="0.1" />
          </div>
          <div class="setting-row">
            <label for="rng-gp-dz">Gamepad Deadzone</label>
            <input id="rng-gp-dz" type="range" min="0.02" max="0.25" step="0.01" />
          </div>
          <div class="keybind-list">
            <div><span>Drive</span><kbd>WASD / Arrows</kbd></div>
            <div><span>Handbrake</span><kbd>Space</kbd></div>
            <div><span>Camera</span><kbd>C</kbd></div>
            <div><span>Reset</span><kbd>R</kbd></div>
            <div><span>Autodrive</span><kbd>F</kbd></div>
            <div><span>Cruise Hold</span><kbd>G</kbd></div>
            <div><span>Look Behind</span><kbd>B</kbd></div>
            <div><span>Sport Boost</span><kbd>Shift</kbd></div>
            <div><span>Lights / Horn</span><kbd>L / H</kbd></div>
            <div><span>Manual Shift</span><kbd>Z / X</kbd></div>
            <div><span>Enter / Exit</span><kbd>E</kbd></div>
            <div><span>Jump (On Foot)</span><kbd>Space</kbd></div>
            <div><span>Pause</span><kbd>Esc / P</kbd></div>
          </div>
        </section>

        <section class="setting-section hidden" data-tab-panel="graphics">
          <h3>Graphics &amp; Performance</h3>
          <div class="chip-grid" id="quality-chips" style="grid-template-columns:repeat(4,1fr);">
            <button class="chip-btn" data-tier="low" type="button">LOW</button>
            <button class="chip-btn" data-tier="medium" type="button">MED</button>
            <button class="chip-btn" data-tier="high" type="button">HIGH</button>
            <button class="chip-btn" data-tier="ultra" type="button">ULTRA</button>
          </div>
          <div class="setting-row">
            <label for="sel-quality">Profile Mode</label>
            <select id="sel-quality">
              ${qualityOptions.map((q) => `<option value="${q.id}">${q.label}</option>`).join('')}
            </select>
          </div>
          <div class="setting-row">
            <label for="rng-res-scale">Resolution Scale (<span id="lbl-res-scale">Auto</span>)</label>
            <input id="rng-res-scale" type="range" min="0.55" max="1.0" step="0.05" />
          </div>
          <div class="setting-row">
            <label for="sel-shadow">Shadow Quality</label>
            <select id="sel-shadow">
              <option value="preset">Auto (Profile)</option>
              <option value="off">Off</option>
              <option value="low">Low (512)</option>
              <option value="medium">Medium (1024)</option>
              <option value="high">High (2048)</option>
              <option value="ultra">Ultra (4096)</option>
            </select>
          </div>
          <div class="setting-row">
            <label for="rng-draw-dist">Draw Distance (<span id="lbl-draw-dist">Auto</span>)</label>
            <input id="rng-draw-dist" type="range" min="800" max="3000" step="100" />
          </div>
          <div class="setting-row">
            <label for="sel-tex-qual">Texture Quality</label>
            <select id="sel-tex-qual">
              <option value="preset">Auto (Profile)</option>
              <option value="standard">Standard (512px)</option>
              <option value="high">High (1024px)</option>
            </select>
          </div>
          <div class="setting-row">
            <label>Fullscreen Mode</label>
            <button id="btn-settings-fs" class="small-btn" type="button">Toggle Fullscreen</button>
          </div>
          <div class="setting-row">
            <label for="chk-fx-clouds">Animated Clouds</label>
            <input id="chk-fx-clouds" type="checkbox" />
          </div>
          <div class="setting-row">
            <label for="chk-fx-wet">Wet Road Reflections</label>
            <input id="chk-fx-wet" type="checkbox" />
          </div>
          <div class="setting-row">
            <label for="chk-fx-precip">Rain / Snow Particles</label>
            <input id="chk-fx-precip" type="checkbox" />
          </div>
          <div class="setting-row">
            <label for="chk-fx-ao">Ambient Occlusion</label>
            <input id="chk-fx-ao" type="checkbox" />
          </div>
          <div class="setting-row">
            <label for="chk-fx-beams">Headlight Beams</label>
            <input id="chk-fx-beams" type="checkbox" />
          </div>
          <div class="setting-row">
            <label for="chk-speed-fx">Speed Effects <span style="font-size:0.72rem;color:var(--text-muted);">(Blur, Shake &amp; Bloom)</span></label>
            <input id="chk-speed-fx" type="checkbox" />
          </div>
          <div class="setting-row">
            <label for="chk-drs">Dynamic Resolution</label>
            <input id="chk-drs" type="checkbox" />
          </div>
          <div class="setting-row">
            <label for="chk-30fps">30 FPS Battery Saver</label>
            <input id="chk-30fps" type="checkbox" />
          </div>
          <div class="setting-row">
            <label for="chk-reduced">Reduced Motion</label>
            <input id="chk-reduced" type="checkbox" />
          </div>
          <div class="setting-row">
            <label for="chk-debug">Performance Overlay</label>
            <input id="chk-debug" type="checkbox" />
          </div>
        </section>

        <section class="setting-section hidden" data-tab-panel="audio" style="border-bottom:none;">
          <h3>Audio</h3>
          <div class="setting-row">
            <label for="rng-vol">Master Volume</label>
            <input id="rng-vol" type="range" min="0" max="1" step="0.05" />
          </div>
          <div class="setting-row">
            <label for="rng-eng-vol">Engine &amp; Tyres</label>
            <input id="rng-eng-vol" type="range" min="0" max="1" step="0.05" />
          </div>
          <div class="setting-row">
            <label for="rng-amb-vol">Environment Ambience</label>
            <input id="rng-amb-vol" type="range" min="0" max="1" step="0.05" />
          </div>
          <div class="setting-row">
            <label for="chk-mute">Mute All Audio</label>
            <input id="chk-mute" type="checkbox" />
          </div>
          <div class="setting-row">
            <label>Lifetime Odometer</label>
            <span id="lbl-odo" style="font-weight:700;">0.0 km</span>
          </div>
        </section>

        <section class="setting-section hidden" data-tab-panel="about" style="border-bottom:none;">
          <h3>About OpenRoads3D</h3>
          <p style="font-size:0.86rem;line-height:1.5;color:var(--text-primary);margin-bottom:0.45rem;">
            Developer: <strong>Romil Vyas</strong>
          </p>
          <p style="font-size:0.84rem;line-height:1.5;color:var(--text-muted);">
            Original endless 3D driving simulator powered by <strong>TypeScript</strong>, <strong>Three.js (WebGL 2)</strong>, <strong>Rapier 3D</strong> physics, and offline-capable <strong>PWA</strong> storage.
          </p>
          <p style="font-size:0.8rem;color:var(--text-muted);">
            All settings and lifetime odometer persist automatically in local storage.
          </p>
        </section>
      </aside>
    `;

    this.autodriveBtn = this.q('#btn-autodrive');
    this.exitCarBtn = this.q('#btn-exit-car');
    this.interactPillEl = this.q('#interaction-prompt');
    this.camBtn = this.q('#btn-camera');
    this.lightsBtn = this.q('#btn-lights');
    this.dayNightBtn = this.q('#btn-day-night');
    this.sigLeftBtn = this.q('#btn-sig-left');
    this.sigHazardBtn = this.q('#btn-sig-haz');
    this.sigRightBtn = this.q('#btn-sig-right');
    this.muteBtn = this.q('#btn-mute');
    this.installBtn = this.q('#btn-install');

    this.speedValueEl = this.q('#speed-val');
    this.speedUnitEl = this.q('#speed-unit');
    this.gearEl = this.q('#gear-val');
    this.rpmFillEl = this.q('#rpm-fill');
    this.rpmValEl = this.q('#rpm-val');
    this.absDotEl = this.q('#dot-abs');
    this.tcDotEl = this.q('#dot-tc');
    this.hbDotEl = this.q('#dot-hb');
    this.damageEl = this.q('#damage-val');
    this.tripEl = this.q('#trip-val');
    this.headingEl = this.q('#hdg-val');
    this.elevEl = this.q('#elev-val');
    this.surfaceEl = this.q('#surf-val');
    this.toastEl = this.q('#hud-toast');
    this.debugEl = this.q('#debug-overlay');
    this.drawerEl = this.q('#settings-drawer');
    this.backdropEl = this.q('#settings-backdrop');

    this.bindEvents();
  }

  private q<T extends HTMLElement>(sel: string): T {
    return this.root.querySelector(sel) as T;
  }

  private bindEvents(): void {
    this.autodriveBtn.addEventListener('click', () => this.callbacks.onToggleAutodrive());
    this.exitCarBtn.addEventListener('click', () => this.callbacks.onInteract());
    this.camBtn.addEventListener('click', () => this.callbacks.onCycleCamera());
    this.lightsBtn.addEventListener('click', () => this.callbacks.onCycleHeadlights());
    this.dayNightBtn.addEventListener('click', () => this.callbacks.onToggleDayNight());
    this.sigLeftBtn.addEventListener('click', () => this.callbacks.onTurnLeftSignal());
    this.sigHazardBtn.addEventListener('click', () => this.callbacks.onToggleHazards());
    this.sigRightBtn.addEventListener('click', () => this.callbacks.onTurnRightSignal());
    this.q('#btn-reset').addEventListener('click', () => this.callbacks.onResetToRoad());
    this.interactPillEl.addEventListener('click', () => this.callbacks.onInteract());
    this.q('#btn-fullscreen').addEventListener('click', () => this.callbacks.onToggleFullscreen());
    this.muteBtn.addEventListener('click', () =>
      this.callbacks.onSettingChange({ muted: !this.settings.muted }),
    );
    this.installBtn.addEventListener('click', () => this.callbacks.onInstallPwa());

    this.q('#btn-settings').addEventListener('click', () => this.toggleDrawer());
    this.q('#drawer-close').addEventListener('click', () => this.setDrawerOpen(false));
    this.q('#btn-resume').addEventListener('click', () => this.setDrawerOpen(false));
    this.q('#btn-main-menu').addEventListener('click', () => {
      this.setDrawerOpen(false);
      this.callbacks.onOpenMainMenu();
    });
    this.q('#btn-settings-fs').addEventListener('click', () => this.callbacks.onToggleFullscreen());
    this.backdropEl.addEventListener('click', () => this.setDrawerOpen(false));

    this.root.querySelectorAll('.drawer-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setActiveTab((btn as HTMLElement).dataset.tab as SettingsTabId);
      });
    });

    this.q<HTMLSelectElement>('#sel-vehicle').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({ vehicleId: (e.target as HTMLSelectElement).value as VehicleId });
    });
    this.q<HTMLSelectElement>('#sel-biome').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({ biome: (e.target as HTMLSelectElement).value as BiomeId });
    });
    this.q<HTMLInputElement>('#chk-auto-biome').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({ autoBiomeTransitions: (e.target as HTMLInputElement).checked });
    });
    this.q<HTMLInputElement>('#chk-traffic').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({ trafficEnabled: (e.target as HTMLInputElement).checked });
    });
    this.q<HTMLInputElement>('#inp-seed').addEventListener('change', (e) => {
      const val = parseInt((e.target as HTMLInputElement).value, 10);
      if (Number.isFinite(val)) this.callbacks.onSettingChange({ seed: Math.abs(val) >>> 0 });
    });
    this.q('#btn-rand-seed').addEventListener('click', () => this.callbacks.onRandomSeed());

    this.q('#weather-chips').addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button[data-weather]') as HTMLButtonElement | null;
      if (!btn) return;
      this.callbacks.onSettingChange({ weather: btn.dataset.weather as WeatherId });
    });

    this.q('#tod-chips').addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button[data-tod]') as HTMLButtonElement | null;
      if (!btn) return;
      const tod = parseFloat(btn.dataset.tod ?? '12.5');
      this.callbacks.onSettingChange({ timeOfDay: tod, cycleTime: false });
    });

    this.q('#quality-chips').addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button[data-tier]') as HTMLButtonElement | null;
      if (!btn) return;
      this.callbacks.onSettingChange({ qualityTier: btn.dataset.tier as QualityTierId });
    });

    this.q<HTMLInputElement>('#rng-time').addEventListener('input', (e) => {
      const val = parseFloat((e.target as HTMLInputElement).value);
      this.q('#lbl-time').textContent = this.formatTime(val);
      this.callbacks.onSettingChange({ timeOfDay: val });
    });
    this.q<HTMLInputElement>('#chk-cycle-time').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({ cycleTime: (e.target as HTMLInputElement).checked });
    });

    this.q<HTMLInputElement>('#rng-cruise').addEventListener('input', (e) => {
      const val = parseInt((e.target as HTMLInputElement).value, 10);
      this.q('#lbl-cruise').textContent = String(val);
      this.callbacks.onSettingChange({ autodriveSpeedKmh: val });
    });
    this.q<HTMLSelectElement>('#sel-handling').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({
        handlingPreset: (e.target as HTMLSelectElement).value as HandlingPresetId,
      });
    });
    this.q<HTMLSelectElement>('#sel-gearbox').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({
        gearboxMode: (e.target as HTMLSelectElement).value as 'auto' | 'manual',
      });
    });
    this.q<HTMLInputElement>('#chk-abs').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({ absEnabled: (e.target as HTMLInputElement).checked });
    });
    this.q<HTMLInputElement>('#chk-tc').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({ tcEnabled: (e.target as HTMLInputElement).checked });
    });
    this.q<HTMLSelectElement>('#sel-units').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({ speedUnits: (e.target as HTMLSelectElement).value as 'kmh' | 'mph' });
    });

    this.q<HTMLSelectElement>('#sel-touch-mode').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({
        touchSteerMode: (e.target as HTMLSelectElement).value as TouchSteerMode,
      });
    });
    this.q('#btn-gyro-enable').addEventListener('click', () => this.callbacks.onRequestGyro());
    this.q('#btn-gyro-cal').addEventListener('click', () => this.callbacks.onCalibrateGyro());
    this.q<HTMLInputElement>('#rng-steer-sens').addEventListener('input', (e) => {
      this.callbacks.onSettingChange({ steerSensitivity: parseFloat((e.target as HTMLInputElement).value) });
    });
    this.q<HTMLInputElement>('#rng-gyro-sens').addEventListener('input', (e) => {
      this.callbacks.onSettingChange({ gyroSensitivity: parseFloat((e.target as HTMLInputElement).value) });
    });
    this.q<HTMLInputElement>('#rng-gp-dz').addEventListener('input', (e) => {
      this.callbacks.onSettingChange({ gamepadDeadzone: parseFloat((e.target as HTMLInputElement).value) });
    });

    this.q<HTMLSelectElement>('#sel-quality').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({
        qualityTier: (e.target as HTMLSelectElement).value as QualityTierId,
      });
    });
    this.q<HTMLInputElement>('#rng-res-scale').addEventListener('input', (e) => {
      const val = parseFloat((e.target as HTMLInputElement).value);
      this.q('#lbl-res-scale').textContent = `${Math.round(val * 100)}%`;
      this.callbacks.onSettingChange({ resolutionScaleOverride: val, dynamicResolution: false });
    });
    this.q<HTMLSelectElement>('#sel-shadow').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({ shadowQuality: (e.target as HTMLSelectElement).value as ShadowQualityId });
    });
    this.q<HTMLInputElement>('#rng-draw-dist').addEventListener('input', (e) => {
      const val = parseInt((e.target as HTMLInputElement).value, 10);
      this.q('#lbl-draw-dist').textContent = `${val} m`;
      this.callbacks.onSettingChange({ drawDistanceOverride: val });
    });
    this.q<HTMLSelectElement>('#sel-tex-qual').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({ textureQuality: (e.target as HTMLSelectElement).value as TextureQualityId });
    });
    this.q<HTMLInputElement>('#chk-fx-clouds').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({ fxClouds: (e.target as HTMLInputElement).checked });
    });
    this.q<HTMLInputElement>('#chk-fx-wet').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({ fxWetReflections: (e.target as HTMLInputElement).checked });
    });
    this.q<HTMLInputElement>('#chk-fx-precip').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({ fxPrecipitation: (e.target as HTMLInputElement).checked });
    });
    this.q<HTMLInputElement>('#chk-fx-ao').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({ fxAO: (e.target as HTMLInputElement).checked });
    });
    this.q<HTMLInputElement>('#chk-fx-beams').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({ fxHeadlightBeams: (e.target as HTMLInputElement).checked });
    });
    this.q<HTMLInputElement>('#chk-speed-fx').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({ speedEffects: (e.target as HTMLInputElement).checked });
    });
    this.q<HTMLInputElement>('#chk-drs').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({ dynamicResolution: (e.target as HTMLInputElement).checked });
    });
    this.q<HTMLInputElement>('#chk-30fps').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({ batterySaver30Fps: (e.target as HTMLInputElement).checked });
    });
    this.q<HTMLInputElement>('#chk-reduced').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({ reducedMotion: (e.target as HTMLInputElement).checked });
    });
    this.q<HTMLInputElement>('#chk-debug').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({ showDebug: (e.target as HTMLInputElement).checked });
    });
    this.q<HTMLInputElement>('#rng-vol').addEventListener('input', (e) => {
      this.callbacks.onSettingChange({ volume: parseFloat((e.target as HTMLInputElement).value) });
    });
    this.q<HTMLInputElement>('#rng-eng-vol').addEventListener('input', (e) => {
      this.callbacks.onSettingChange({ engineVolume: parseFloat((e.target as HTMLInputElement).value) });
    });
    this.q<HTMLInputElement>('#rng-amb-vol').addEventListener('input', (e) => {
      this.callbacks.onSettingChange({ ambienceVolume: parseFloat((e.target as HTMLInputElement).value) });
    });
    this.q<HTMLInputElement>('#chk-mute').addEventListener('change', (e) => {
      this.callbacks.onSettingChange({ muted: (e.target as HTMLInputElement).checked });
    });
  }

  public setActiveTab(tab: SettingsTabId): void {
    this.activeTab = tab;
    this.root.querySelectorAll('.drawer-tab').forEach((btn) => {
      btn.classList.toggle('active', (btn as HTMLElement).dataset.tab === tab);
    });
    this.root.querySelectorAll('[data-tab-panel]').forEach((panel) => {
      panel.classList.toggle('hidden', (panel as HTMLElement).dataset.tabPanel !== tab);
    });
  }

  public openDrawerOnTab(tab: SettingsTabId): void {
    this.setActiveTab(tab);
    this.setDrawerOpen(true);
  }

  private formatTime(hours: number): string {
    const h = Math.floor(hours) % 24;
    const m = Math.floor((hours - Math.floor(hours)) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  public showInstallButton(visible: boolean): void {
    this.installBtn.classList.toggle('hidden', !visible);
  }

  public toggleDrawer(): void {
    this.setDrawerOpen(!this.drawerOpen);
  }

  public setDrawerOpen(open: boolean): void {
    this.drawerOpen = open;
    this.drawerEl.classList.toggle('hidden', !open);
    this.backdropEl.classList.toggle('hidden', !open);
    this.callbacks.onDrawerStateChange(open);
  }

  public isDrawerOpen(): boolean {
    return this.drawerOpen;
  }

  public showToast(message: string, durationMs = 2000): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.add('visible');
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('visible');
    }, durationMs);
  }

  public syncSettingsUI(s: GameSettings): void {
    this.settings = s;
    this.q<HTMLSelectElement>('#sel-vehicle').value = s.vehicleId;
    this.q<HTMLSelectElement>('#sel-biome').value = s.biome;
    this.q<HTMLInputElement>('#chk-auto-biome').checked = s.autoBiomeTransitions;
    this.q<HTMLInputElement>('#chk-traffic').checked = s.trafficEnabled;
    this.q<HTMLInputElement>('#inp-seed').value = String(s.seed);
    this.q<HTMLInputElement>('#rng-time').value = String(s.timeOfDay);
    this.q('#lbl-time').textContent = this.formatTime(s.timeOfDay);
    this.q<HTMLInputElement>('#chk-cycle-time').checked = s.cycleTime;
    this.q<HTMLInputElement>('#rng-cruise').value = String(s.autodriveSpeedKmh);
    this.q('#lbl-cruise').textContent = String(s.autodriveSpeedKmh);
    this.q<HTMLSelectElement>('#sel-handling').value = s.handlingPreset;
    this.q<HTMLSelectElement>('#sel-gearbox').value = s.gearboxMode;
    this.q<HTMLInputElement>('#chk-abs').checked = s.absEnabled;
    this.q<HTMLInputElement>('#chk-tc').checked = s.tcEnabled;
    this.q<HTMLSelectElement>('#sel-units').value = s.speedUnits;
    this.q<HTMLSelectElement>('#sel-touch-mode').value = s.touchSteerMode;
    this.q<HTMLInputElement>('#rng-steer-sens').value = String(s.steerSensitivity);
    this.q<HTMLInputElement>('#rng-gyro-sens').value = String(s.gyroSensitivity);
    this.q<HTMLInputElement>('#rng-gp-dz').value = String(s.gamepadDeadzone);
    this.q<HTMLSelectElement>('#sel-quality').value = s.qualityTier;
    this.q<HTMLInputElement>('#rng-res-scale').value = String(s.resolutionScaleOverride > 0 ? s.resolutionScaleOverride : 1.0);
    this.q('#lbl-res-scale').textContent =
      s.resolutionScaleOverride > 0 ? `${Math.round(s.resolutionScaleOverride * 100)}%` : 'Auto';
    this.q<HTMLSelectElement>('#sel-shadow').value = s.shadowQuality;
    this.q<HTMLInputElement>('#rng-draw-dist').value = String(s.drawDistanceOverride > 0 ? s.drawDistanceOverride : 1600);
    this.q('#lbl-draw-dist').textContent = s.drawDistanceOverride > 0 ? `${s.drawDistanceOverride} m` : 'Auto';
    this.q<HTMLSelectElement>('#sel-tex-qual').value = s.textureQuality;
    this.q<HTMLInputElement>('#chk-fx-clouds').checked = s.fxClouds;
    this.q<HTMLInputElement>('#chk-fx-wet').checked = s.fxWetReflections;
    this.q<HTMLInputElement>('#chk-fx-precip').checked = s.fxPrecipitation;
    this.q<HTMLInputElement>('#chk-fx-ao').checked = s.fxAO;
    this.q<HTMLInputElement>('#chk-fx-beams').checked = s.fxHeadlightBeams;
    this.q<HTMLInputElement>('#chk-speed-fx').checked = s.speedEffects;
    this.q<HTMLInputElement>('#chk-drs').checked = s.dynamicResolution;
    this.q<HTMLInputElement>('#chk-30fps').checked = s.batterySaver30Fps;
    this.q<HTMLInputElement>('#chk-reduced').checked = s.reducedMotion;
    this.q<HTMLInputElement>('#chk-debug').checked = s.showDebug;
    this.q<HTMLInputElement>('#rng-vol').value = String(s.volume);
    this.q<HTMLInputElement>('#rng-eng-vol').value = String(s.engineVolume);
    this.q<HTMLInputElement>('#rng-amb-vol').value = String(s.ambienceVolume);
    this.q<HTMLInputElement>('#chk-mute').checked = s.muted;
    this.q('#lbl-odo').textContent = `${s.totalOdometerKm.toFixed(1)} km`;
    const weatherEl = this.root.querySelector('#weather-val');
    if (weatherEl) {
      weatherEl.textContent = s.weather.charAt(0).toUpperCase() + s.weather.slice(1);
    }
    this.setActiveTab(this.activeTab);

    this.debugEl.classList.toggle('hidden', !s.showDebug);
    this.muteBtn.classList.toggle('active', s.muted);
    this.muteBtn.textContent = s.muted ? 'Muted' : 'Sound';
    this.camBtn.textContent = s.cameraMode.charAt(0).toUpperCase() + s.cameraMode.slice(1);

    const chips = this.root.querySelectorAll('#weather-chips .chip-btn');
    chips.forEach((chip) => {
      const el = chip as HTMLButtonElement;
      el.classList.toggle('active', el.dataset.weather === s.weather);
    });

    const qChips = this.root.querySelectorAll('#quality-chips .chip-btn');
    qChips.forEach((chip) => {
      const el = chip as HTMLButtonElement;
      el.classList.toggle('active', el.dataset.tier === s.qualityTier);
    });
  }

  public setDayNightState(isDark: boolean): void {
    const label = isDark ? 'Night' : 'Day';
    if (this.dayNightBtn.textContent !== label) {
      this.dayNightBtn.textContent = label;
    }
    this.dayNightBtn.classList.toggle('active', !isDark);
  }

  public setTurnSignalUI(mode: 'off' | 'left' | 'right' | 'hazard', blinkOn: boolean): void {
    this.sigLeftBtn.classList.toggle('blinking', blinkOn && (mode === 'left' || mode === 'hazard'));
    this.sigRightBtn.classList.toggle('blinking', blinkOn && (mode === 'right' || mode === 'hazard'));
    this.sigHazardBtn.classList.toggle('blinking-haz', blinkOn && mode === 'hazard');
  }

  public setDamageHealth(health: number): void {
    const pct = Math.round(Math.max(0, Math.min(100, health)));
    if (pct >= 100) {
      this.damageEl.classList.add('hidden');
      this.damageEl.classList.remove('warn', 'crit');
      return;
    }
    this.damageEl.classList.remove('hidden');
    this.damageEl.textContent = pct <= 0 ? 'WRECK' : `${pct}%`;
    this.damageEl.classList.toggle('warn', pct < 65 && pct >= 35);
    this.damageEl.classList.toggle('crit', pct < 35);
  }

  public setActiveBiomeLabel(name: string): void {
    const el = this.root.querySelector('#biome-val');
    if (el) el.textContent = name;
  }

  public setInteractionPrompt(visible: boolean, text: string, canTrigger: boolean): void {
    this.interactPillEl.classList.toggle('hidden', !visible);
    this.interactPillEl.classList.toggle('ready', canTrigger);
    if (text) this.interactPillEl.textContent = text;
  }

  public setGameplayModeUI(mode: 'on_foot' | 'driving' | 'entering_vehicle' | 'exiting_vehicle'): void {
    const cluster = this.root.querySelector('.hud-cluster') as HTMLElement | null;
    if (cluster) cluster.classList.toggle('hidden', mode !== 'driving');
    this.autodriveBtn.classList.toggle('hidden', mode !== 'driving');
    if (mode === 'on_foot') {
      this.exitCarBtn.textContent = 'Enter Car';
      this.exitCarBtn.classList.add('active');
    } else if (mode === 'driving') {
      this.exitCarBtn.textContent = 'Exit Car';
      this.exitCarBtn.classList.remove('active');
    } else {
      this.exitCarBtn.textContent = mode === 'entering_vehicle' ? 'Entering...' : 'Exiting...';
      this.exitCarBtn.classList.add('active');
    }
  }

  public updateTelemetry(t: VehicleTelemetry): void {
    const isMph = this.settings.speedUnits === 'mph';
    const spd = Math.round(isMph ? t.speedKmh * 0.621371 : t.speedKmh);
    this.speedValueEl.textContent = String(spd);
    this.speedUnitEl.textContent = isMph ? 'mph' : 'km/h';
    this.gearEl.textContent = t.gear === -1 ? 'R' : t.gear === 0 ? 'N' : String(t.gear);

    const rpmPct = Math.min(100, Math.max(8, (t.rpm / t.maxRpm) * 100));
    this.rpmFillEl.style.width = `${rpmPct.toFixed(1)}%`;
    this.rpmValEl.textContent = `${Math.round(t.rpm).toLocaleString()} RPM`;

    this.absDotEl.className = t.absActive ? 'warn' : '';
    this.tcDotEl.className = t.tcActive ? 'on' : '';
    this.hbDotEl.className = t.handbrakeActive ? 'warn' : '';

    this.autodriveBtn.classList.toggle('active', t.autodrive);
    this.lightsBtn.classList.toggle('active', t.headlightsMode > 0);
    this.lightsBtn.textContent = t.headlightsMode === 2 ? 'High' : t.headlightsMode === 1 ? 'Low' : 'Lights';

    this.tripEl.textContent = `${(t.tripMeters * 0.001).toFixed(1)} km`;
    this.elevEl.textContent = `${Math.round(t.elevationM)} m`;
    this.surfaceEl.textContent = t.surfaceName;

    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const normDeg = ((t.headingDeg % 360) + 360) % 360;
    this.headingEl.textContent = dirs[Math.round(normDeg / 45) % 8];
  }

  public updatePerf(p: PerfSnapshot): void {
    if (!this.settings.showDebug) return;
    this.debugEl.textContent =
      `FPS: ${p.fps.toFixed(0)} (${p.avgFrameMs.toFixed(1)} ms | p95 ${p.p95FrameMs.toFixed(1)} ms)\n` +
      `Backend: ${p.backendName} | Tier: ${p.resolvedTier} | Scale: ${p.renderScale.toFixed(2)}x\n` +
      `Draws: ${p.drawCalls} | Tris: ${(p.triangles / 1000).toFixed(1)}k | Geo: ${p.geometries} | Tex: ${p.textures}\n` +
      `Chunks: ${p.activeChunks} (${p.lodBreakdown}) | Disposed: ${p.disposedChunks} | Inst: ${p.instancedMeshes} | Col: ${p.activeColliders}\n` +
      `Origin Shifts: ${p.originShifts} | Heap: ${p.heapMb > 0 ? `${p.heapMb.toFixed(1)} MB` : 'n/a'}`;
  }
}
