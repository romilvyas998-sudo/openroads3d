import type { BiomeId, GameSettings } from '@/app/AppState';
import { BIOME_LIST } from '@/world/terrain/BiomeRegistry';
import { VEHICLE_LIST, VEHICLE_SPECS, type VehicleId } from '@/vehicle/VehicleRegistry';
import type { CloudService, LeaderboardEntry } from '@/backend/CloudService';

export type MenuPanel = 'home' | 'environments' | 'vehicles' | 'leaderboard' | 'account' | 'about';

export interface MainMenuCallbacks {
  onPlay: () => void;
  onSelectBiome: (id: BiomeId) => void;
  onSelectVehicle: (id: VehicleId) => void;
  onOpenSettingsTab: (tab: 'graphics' | 'audio' | 'controls' | 'about') => void;
  onCloudSyncNow: () => Promise<string>;
  onSaveTripNow: () => Promise<string>;
  onCloudSettingsPulled: () => void;
}

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Premium translucent Main Menu floating cleanly over the live 3D driving world.
 * Gives instant access to Play, Environments, Vehicles, Leaderboard, Account & Cloud Sync,
 * Graphics, Audio, Controls, and About without covering the scenery with an opaque wall.
 */
export class MainMenu {
  private readonly el: HTMLElement;
  private readonly callbacks: MainMenuCallbacks;
  private readonly cloud: CloudService;
  private settings: GameSettings;
  private activePanel: MenuPanel = 'home';

  // Leaderboard & Account panel transient state
  private lbBiome: BiomeId | 'all' = 'all';
  private lbSort: 'distance' | 'speed' = 'distance';
  private lbRows: LeaderboardEntry[] = [];
  private lbLoading = false;
  private myTrips: LeaderboardEntry[] = [];
  private authMode: 'signin' | 'signup' = 'signin';
  private cloudMessage = '';

  constructor(
    root: HTMLElement,
    settings: GameSettings,
    cloud: CloudService,
    callbacks: MainMenuCallbacks,
  ) {
    this.settings = settings;
    this.cloud = cloud;
    this.callbacks = callbacks;

    this.el = document.createElement('div');
    this.el.id = 'main-menu';
    this.el.className = 'main-menu hidden';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', 'OpenRoads3D Main Menu');
    root.appendChild(this.el);

    this.render();
  }

  public show(panel: MenuPanel = 'home'): void {
    this.activePanel = panel;
    this.el.classList.remove('hidden');
    document.body.classList.add('menu-open');
    this.render();
    if (panel === 'leaderboard') void this.loadLeaderboard();
    if (panel === 'account') void this.loadMyTrips();
  }

  public hide(): void {
    this.el.classList.add('hidden');
    document.body.classList.remove('menu-open');
  }

  public isVisible(): boolean {
    return !this.el.classList.contains('hidden');
  }

  public syncSettings(settings: GameSettings): void {
    this.settings = settings;
    if (this.isVisible() && this.activePanel !== 'account' && this.activePanel !== 'leaderboard') {
      this.render();
    }
  }

  private async loadLeaderboard(): Promise<void> {
    this.lbLoading = true;
    this.render();
    this.lbRows = await this.cloud.fetchLeaderboard(this.lbBiome, this.lbSort, 20);
    this.lbLoading = false;
    if (this.isVisible() && this.activePanel === 'leaderboard') this.render();
  }

  private async loadMyTrips(): Promise<void> {
    if (!this.cloud.user) {
      this.myTrips = [];
      return;
    }
    this.myTrips = await this.cloud.fetchMyTrips(15);
    if (this.isVisible() && this.activePanel === 'account') this.render();
  }

  private renderLeaderboardHtml(): string {
    const biomeOpts = [
      `<option value="all" ${this.lbBiome === 'all' ? 'selected' : ''}>All Biomes</option>`,
      ...BIOME_LIST.map(
        (b) => `<option value="${b.id}" ${this.lbBiome === b.id ? 'selected' : ''}>${esc(b.name)}</option>`,
      ),
    ].join('');

    const rowsHtml = !this.cloud.configured
      ? `<div class="lb-empty">Cloud leaderboard unavailable offline.</div>`
      : this.lbLoading
        ? `<div class="lb-empty">Loading leaderboard...</div>`
        : this.lbRows.length === 0
          ? `<div class="lb-empty">No trips recorded yet. Sign in under Account &amp; Cloud and save your first drive!</div>`
          : `<table class="lb-table">
              <thead><tr><th>#</th><th>Driver</th><th>Distance</th><th>Top Speed</th><th>Biome</th><th>Car</th><th>Crashes</th></tr></thead>
              <tbody>
                ${this.lbRows
                  .map((r, i) => {
                    const carName = VEHICLE_SPECS[r.vehicle_id]?.name ?? r.vehicle_id;
                    return `<tr>
                      <td>${i + 1}</td>
                      <td><strong>${esc(r.driver_name)}</strong></td>
                      <td>${r.distance_km.toFixed(2)} km</td>
                      <td>${Math.round(r.top_speed_kmh)} km/h</td>
                      <td>${esc(r.biome)}</td>
                      <td>${esc(carName)}</td>
                      <td>${r.crash_count}</td>
                    </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>`;

    return `
      <div class="menu-subpanel">
        <div class="menu-subhead">
          <h3>Global Leaderboard</h3>
          <button class="menu-back-btn" data-nav="home" type="button">Back</button>
        </div>
        <div class="cloud-toolbar">
          <select id="lb-biome">${biomeOpts}</select>
          <select id="lb-sort">
            <option value="distance" ${this.lbSort === 'distance' ? 'selected' : ''}>Longest Trip</option>
            <option value="speed" ${this.lbSort === 'speed' ? 'selected' : ''}>Top Speed</option>
          </select>
          <button id="lb-refresh" class="small-btn" type="button">Refresh</button>
        </div>
        <div class="lb-table-wrap">${rowsHtml}</div>
      </div>
    `;
  }

  private renderAccountHtml(): string {
    if (!this.cloud.configured) {
      return `
        <div class="menu-subpanel">
          <div class="menu-subhead">
            <h3>Account &amp; Cloud Save</h3>
            <button class="menu-back-btn" data-nav="home" type="button">Back</button>
          </div>
          <p class="menu-about-copy">Supabase cloud backend is not configured in this environment. Progress stays safely saved locally.</p>
        </div>
      `;
    }

    if (!this.cloud.user) {
      const isUp = this.authMode === 'signup';
      return `
        <div class="menu-subpanel">
          <div class="menu-subhead">
            <h3>Account &amp; Cloud Save</h3>
            <button class="menu-back-btn" data-nav="home" type="button">Back</button>
          </div>
          <div class="cloud-toolbar">
            <button class="chip-btn ${!isUp ? 'active' : ''}" data-auth-mode="signin" type="button">Sign In</button>
            <button class="chip-btn ${isUp ? 'active' : ''}" data-auth-mode="signup" type="button">Create Account</button>
          </div>
          <form id="cloud-auth-form" class="cloud-form">
            ${isUp ? `<input id="auth-name" type="text" maxlength="32" placeholder="Driver Name (shown on leaderboard)" required />` : ''}
            <input id="auth-email" type="email" placeholder="Email address" required autocomplete="email" />
            <input id="auth-pass" type="password" minlength="6" placeholder="Password (min 6 chars)" required autocomplete="${isUp ? 'new-password' : 'current-password'}" />
            <button class="primary-btn" type="submit">${isUp ? 'Create Account' : 'Sign In'}</button>
          </form>
          <div class="cloud-status">${esc(this.cloudMessage)}</div>
          <p style="font-size:0.76rem;color:var(--text-muted);margin-top:8px;">
            Sign in to sync settings &amp; lifetime odometer across PC and Android, track crash history, and post trips to the global leaderboard.
          </p>
        </div>
      `;
    }

    const tripsHtml =
      this.myTrips.length === 0
        ? `<div class="lb-empty">No cloud trips yet. Drive a bit and click <strong>Save Current Trip</strong>!</div>`
        : `<table class="lb-table">
            <thead><tr><th>Distance</th><th>Top Speed</th><th>Biome</th><th>Crashes</th><th>Max Hit</th></tr></thead>
            <tbody>
              ${this.myTrips
                .map(
                  (t) => `<tr>
                    <td>${t.distance_km.toFixed(2)} km</td>
                    <td>${Math.round(t.top_speed_kmh)} km/h</td>
                    <td>${esc(t.biome)}</td>
                    <td>${t.crash_count}</td>
                    <td>${Math.round(t.max_crash_severity * 100)}%</td>
                  </tr>`,
                )
                .join('')}
            </tbody>
          </table>`;

    return `
      <div class="menu-subpanel">
        <div class="menu-subhead">
          <h3>Driver Profile &amp; Cloud</h3>
          <button class="menu-back-btn" data-nav="home" type="button">Back</button>
        </div>
        <p style="font-size:0.8rem;color:var(--text-muted);margin-bottom:8px;">
          Signed in as <strong>${esc(this.cloud.user.email ?? this.cloud.getDriverName())}</strong>
        </p>
        <div class="cloud-form-row" style="margin-bottom:10px;">
          <input id="profile-name" type="text" maxlength="32" value="${esc(this.cloud.getDriverName())}" placeholder="Driver Name" style="flex:1;min-width:140px;padding:7px 10px;border-radius:9px;border:1px solid rgba(255,255,255,0.18);background:rgba(15,23,42,0.78);color:var(--text-primary);font-size:0.82rem;" />
          <button id="btn-save-name" class="small-btn" type="button">Save Name</button>
        </div>
        <div class="cloud-toolbar">
          <button id="btn-sync-cloud" class="small-btn" type="button">Sync Settings Now</button>
          <button id="btn-save-trip" class="small-btn" type="button">Save Current Trip</button>
          <button id="btn-sign-out" class="small-btn" type="button" style="border-color:rgba(239,68,68,0.5);color:#fecaca;">Sign Out</button>
        </div>
        <div class="cloud-status" style="margin-bottom:10px;">${esc(this.cloudMessage)}</div>
        <h4 style="font-size:0.78rem;color:var(--text-muted);margin-bottom:6px;text-transform:uppercase;letter-spacing:0.06em;">Recent Trips &amp; Crash History</h4>
        <div class="lb-table-wrap">${tripsHtml}</div>
      </div>
    `;
  }

  private render(): void {
    const activeBiome = BIOME_LIST.find((b) => b.id === this.settings.biome) ?? BIOME_LIST[0];
    const activeVehicle = VEHICLE_LIST.find((v) => v.id === this.settings.vehicleId) ?? VEHICLE_LIST[0];

    let subPanelHtml = '';
    if (this.activePanel === 'environments') {
      subPanelHtml = `
        <div class="menu-subpanel">
          <div class="menu-subhead">
            <h3>Select Environment</h3>
            <button class="menu-back-btn" data-nav="home" type="button">Back</button>
          </div>
          <div class="menu-card-grid">
            ${BIOME_LIST.map(
              (b) => `
              <button class="menu-choice-card ${b.id === this.settings.biome ? 'active' : ''}" data-biome="${b.id}" type="button">
                <span class="card-swatch" style="background:linear-gradient(135deg,#${b.skyZenithDay.toString(16).padStart(6, '0')},#${b.grassColor.toString(16).padStart(6, '0')});"></span>
                <strong>${b.name}</strong>
                <span>${b.description}</span>
              </button>`,
            ).join('')}
          </div>
        </div>
      `;
    } else if (this.activePanel === 'vehicles') {
      subPanelHtml = `
        <div class="menu-subpanel">
          <div class="menu-subhead">
            <h3>Select Vehicle</h3>
            <button class="menu-back-btn" data-nav="home" type="button">Back</button>
          </div>
          <div class="menu-card-grid">
            ${VEHICLE_LIST.map(
              (v) => `
              <button class="menu-choice-card ${v.id === this.settings.vehicleId ? 'active' : ''}" data-vehicle="${v.id}" type="button">
                <span class="card-swatch" style="background:linear-gradient(135deg,#${v.bodyColor.toString(16).padStart(6, '0')},#${v.accentColor.toString(16).padStart(6, '0')});"></span>
                <strong>${v.name}</strong>
                <span>${v.maxEngineTorqueNm} Nm · ${v.massKg} kg · ${v.gearRatios.length === 1 ? 'EV Direct' : `${v.gearRatios.length}-Speed`}</span>
              </button>`,
            ).join('')}
          </div>
        </div>
      `;
    } else if (this.activePanel === 'leaderboard') {
      subPanelHtml = this.renderLeaderboardHtml();
    } else if (this.activePanel === 'account') {
      subPanelHtml = this.renderAccountHtml();
    } else if (this.activePanel === 'about') {
      subPanelHtml = `
        <div class="menu-subpanel">
          <div class="menu-subhead">
            <h3>About OpenRoads3D</h3>
            <button class="menu-back-btn" data-nav="home" type="button">Back</button>
          </div>
          <div class="menu-about-copy">
            <p class="about-stat">Developer: <strong>Romil Vyas</strong></p>
            <p><strong>OpenRoads3D</strong> is an original endless 3D driving simulator built with <strong>TypeScript</strong>, <strong>Three.js (WebGL 2)</strong>, <strong>Rapier 3D</strong> physics, <strong>Supabase</strong> cloud backend, <strong>Vite</strong>, and <strong>PWA</strong> offline support.</p>
            <p>Features 6 deterministic procedural biomes, 3 modular vehicles, real crash physics, 2-way traffic, cloud-synced profiles &amp; global leaderboards, dynamic weather &amp; day/night skies, procedural Web Audio synthesis, and cross-platform PC / Gamepad / Android touch controls.</p>
            <p class="about-stat">Lifetime Distance: <strong>${this.settings.totalOdometerKm.toFixed(1)} km</strong> · Seed: <strong>${this.settings.seed}</strong></p>
          </div>
        </div>
      `;
    }

    const accountLabel = this.cloud.user ? esc(this.cloud.getDriverName()) : 'Account & Cloud';

    this.el.innerHTML = `
      <div class="menu-rail">
        <div class="menu-brand">
          <div class="menu-badge">ENDLESS DRIVING SIMULATOR</div>
          <h1>OpenRoads<span>3D</span></h1>
          <p class="menu-current">${activeBiome.name} &middot; ${activeVehicle.name}</p>
        </div>

        <nav class="menu-nav" aria-label="Main Menu Navigation">
          <button class="menu-play-btn" data-action="play" type="button">Play</button>
          <button class="menu-item-btn ${this.activePanel === 'environments' ? 'active' : ''}" data-nav="environments" type="button">Select Environment</button>
          <button class="menu-item-btn ${this.activePanel === 'vehicles' ? 'active' : ''}" data-nav="vehicles" type="button">Select Vehicle</button>
          <button class="menu-item-btn ${this.activePanel === 'leaderboard' ? 'active' : ''}" data-nav="leaderboard" type="button">Leaderboard</button>
          <button class="menu-item-btn ${this.activePanel === 'account' ? 'active' : ''}" data-nav="account" type="button">${accountLabel}</button>
          <button class="menu-item-btn" data-settings="graphics" type="button">Graphics Settings</button>
          <button class="menu-item-btn" data-settings="audio" type="button">Audio Settings</button>
          <button class="menu-item-btn" data-settings="controls" type="button">Controls</button>
          <button class="menu-item-btn ${this.activePanel === 'about' ? 'active' : ''}" data-nav="about" type="button">About</button>
        </nav>

        <div class="menu-foot">Offline-Ready PWA &middot; Supabase &middot; Rapier 3D</div>
      </div>
      ${subPanelHtml}
    `;

    this.el.querySelector('[data-action="play"]')?.addEventListener('click', () => this.callbacks.onPlay());

    this.el.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = (btn as HTMLElement).dataset.nav as MenuPanel;
        this.activePanel = next;
        this.cloudMessage = '';
        this.render();
        if (next === 'leaderboard') void this.loadLeaderboard();
        if (next === 'account') void this.loadMyTrips();
      });
    });

    this.el.querySelectorAll('[data-settings]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = (btn as HTMLElement).dataset.settings as 'graphics' | 'audio' | 'controls' | 'about';
        this.callbacks.onOpenSettingsTab(tab);
      });
    });

    this.el.querySelectorAll('[data-biome]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = (btn as HTMLElement).dataset.biome as BiomeId;
        this.callbacks.onSelectBiome(id);
      });
    });

    this.el.querySelectorAll('[data-vehicle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = (btn as HTMLElement).dataset.vehicle as VehicleId;
        this.callbacks.onSelectVehicle(id);
      });
    });

    // Leaderboard events
    this.el.querySelector('#lb-biome')?.addEventListener('change', (e) => {
      this.lbBiome = (e.target as HTMLSelectElement).value as BiomeId | 'all';
      void this.loadLeaderboard();
    });
    this.el.querySelector('#lb-sort')?.addEventListener('change', (e) => {
      this.lbSort = (e.target as HTMLSelectElement).value as 'distance' | 'speed';
      void this.loadLeaderboard();
    });
    this.el.querySelector('#lb-refresh')?.addEventListener('click', () => void this.loadLeaderboard());

    // Account & Cloud Auth events
    this.el.querySelectorAll('[data-auth-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.authMode = (btn as HTMLElement).dataset.authMode as 'signin' | 'signup';
        this.cloudMessage = '';
        this.render();
      });
    });

    this.el.querySelector('#cloud-auth-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const email = (this.el.querySelector('#auth-email') as HTMLInputElement).value;
      const pass = (this.el.querySelector('#auth-pass') as HTMLInputElement).value;
      this.cloudMessage = 'Connecting...';
      this.render();
      if (this.authMode === 'signup') {
        const nameEl = this.el.querySelector('#auth-name') as HTMLInputElement | null;
        const name = nameEl?.value || 'Driver';
        void this.cloud.signUp(email, pass, name).then(async (res) => {
          this.cloudMessage = res.message;
          if (res.ok && this.cloud.user) {
            this.callbacks.onCloudSettingsPulled();
            await this.loadMyTrips();
          }
          this.render();
        });
      } else {
        void this.cloud.signIn(email, pass).then(async (res) => {
          this.cloudMessage = res.message;
          if (res.ok) {
            this.callbacks.onCloudSettingsPulled();
            await this.loadMyTrips();
          }
          this.render();
        });
      }
    });

    this.el.querySelector('#btn-save-name')?.addEventListener('click', () => {
      const name = (this.el.querySelector('#profile-name') as HTMLInputElement).value;
      void this.cloud.updateDisplayName(name).then((res) => {
        this.cloudMessage = res.message;
        this.render();
      });
    });

    this.el.querySelector('#btn-sync-cloud')?.addEventListener('click', () => {
      this.cloudMessage = 'Syncing...';
      this.render();
      void this.callbacks.onCloudSyncNow().then((msg) => {
        this.cloudMessage = msg;
        this.render();
      });
    });

    this.el.querySelector('#btn-save-trip')?.addEventListener('click', () => {
      this.cloudMessage = 'Saving trip...';
      this.render();
      void this.callbacks.onSaveTripNow().then(async (msg) => {
        this.cloudMessage = msg;
        await this.loadMyTrips();
        this.render();
      });
    });

    this.el.querySelector('#btn-sign-out')?.addEventListener('click', () => {
      void this.cloud.signOut().then(() => {
        this.myTrips = [];
        this.cloudMessage = 'Signed out.';
        this.render();
      });
    });
  }
}
