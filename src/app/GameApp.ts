import * as THREE from 'three';
import {
  type GameSettings,
  type ResolvedQualityTier,
  type VehicleTelemetry,
} from './AppState';
import { FixedTimestepLoop } from './FixedTimestepLoop';
import { FloatingOrigin } from '@/core/FloatingOrigin';
import { RAD2DEG } from '@/core/math/mathUtils';
import {
  DynamicResolutionScaler,
  QUALITY_PRESETS,
  detectBestQualityTier,
  type QualityPreset,
} from '@/rendering/QualityManager';
import { WebGL2Backend } from '@/rendering/WebGL2Backend';
import {
  detectCompressedTextureFormats,
  type CompressedTextureCapabilities,
} from '@/rendering/TextureCompression';
import { createProceduralTextures, type ProceduralTextureSet } from '@/rendering/ProceduralTextures';
import { SkyAtmosphere } from '@/rendering/SkyAtmosphere';
import { CUSTOM_DAY_HDRI_PATH, CUSTOM_HDRI_PATH } from '@/rendering/HdriEnvironment';
import { ShadowRig } from '@/rendering/ShadowRig';
import { WeatherFX } from '@/rendering/WeatherFX';
import { WorldStreamer } from '@/world/WorldStreamer';
import { BIOMES } from '@/world/terrain/BiomeRegistry';
import { BiomeManager } from '@/world/terrain/BiomeManager';
import { PhysicsWorld } from '@/physics/PhysicsWorld';
import { RoadColliderManager } from '@/physics/RoadColliderManager';
import { ROAD_4_LANE_WIDTH_M, isPointInsideCrossRoad } from '@/world/road/RoadNetwork';
import { SURFACES } from '@/physics/SurfaceTypes';
import { CrashPhysics, type CrashEvent } from '@/physics/CrashPhysics';
import { VEHICLE_SPECS, type VehicleId } from '@/vehicle/VehicleRegistry';
import { VehicleController, type VehicleControlInput } from '@/vehicle/VehicleController';
import { VehicleRig, type TurnSignalMode } from '@/vehicle/VehicleRig';
import { AutodriveController } from '@/vehicle/AutodriveController';
import { VehicleCamera } from '@/camera/VehicleCamera';
import { CharacterCamera } from '@/camera/CharacterCamera';
import { InputManager } from '@/input/InputManager';
import { ProceduralAudioEngine } from '@/audio/ProceduralAudioEngine';
import { HUD } from '@/ui/HUD';
import { MainMenu } from '@/ui/MainMenu';
import { TouchOverlay } from '@/ui/TouchOverlay';
import { StorageService } from '@/persistence/StorageService';
import { CloudService } from '@/backend/CloudService';
import { GameplayModeManager } from '@/gameplay/GameplayModeManager';
import { CharacterManager } from '@/character/CharacterManager';
import { InteractionManager } from '@/interaction/InteractionManager';
import { NPCSystem } from '@/npc/NPCSystem';
import { TrafficSystem } from '@/traffic/TrafficSystem';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * Root OpenRoads3D Game Orchestrator.
 * Connects rendering, physics, endless procedural world, floating origin,
 * vehicle dynamics, autodrive, audio, inputs, UI, persistence, and PWA hooks.
 */
export class GameApp {
  private readonly canvas: HTMLCanvasElement;
  private readonly uiRoot: HTMLElement;
  private readonly storage = new StorageService();
  private readonly cloud = new CloudService();
  private settings: GameSettings;

  private backend!: WebGL2Backend;
  private scene!: THREE.Scene;
  private textures!: ProceduralTextureSet;
  private sky!: SkyAtmosphere;
  private shadowRig!: ShadowRig;
  private weatherFX!: WeatherFX;
  private origin!: FloatingOrigin;
  private biomeMgr!: BiomeManager;
  private activeRegionIdx = 0;
  private world!: WorldStreamer;
  private physics!: PhysicsWorld;
  private colliders!: RoadColliderManager;
  private vehicle!: VehicleController;
  private vehicleRig!: VehicleRig;
  private crashPhysics!: CrashPhysics;
  private autodrive = new AutodriveController();
  private cruiseEnabled = false;
  private cruiseTargetMs = 0;
  private cameraMgr!: VehicleCamera;
  private modeMgr = new GameplayModeManager('driving');
  private characterMgr!: CharacterManager;
  private interactionMgr!: InteractionManager;
  private npcSystem!: NPCSystem;
  private trafficSystem!: TrafficSystem;
  private charCamera = new CharacterCamera();
  private input!: InputManager;
  private audio = new ProceduralAudioEngine();
  private hud!: HUD;
  private mainMenu!: MainMenu;
  private touchOverlay!: TouchOverlay;
  private loop!: FixedTimestepLoop;
  private drs = new DynamicResolutionScaler();

  private resolvedTier: ResolvedQualityTier = 'medium';
  private activePreset: QualityPreset = QUALITY_PRESETS.medium;
  private texCompression: CompressedTextureCapabilities = detectCompressedTextureFormats(null);
  private headlightsMode: 0 | 1 | 2 = 1;
  private turnSignalMode: TurnSignalMode = 'off';
  private lastHornActive = false;
  private userToggledLights = false;
  private elapsedTime = 0;
  private currentRoadS = 0;
  private currentRoadHalfW = 4.3;
  private currentRoadDist = 0;
  private tripMeters = 0;
  private lastOdoSaveMeters = 0;
  private tripTopSpeedKmh = 0;
  private tripCrashCount = 0;
  private tripMaxCrashSeverity = 0;
  private tripStartMs = Date.now();
  private lastCloudPushMs = 0;
  private telemetryAccum = 0;
  private perfAccum = 0;
  private lastInputState: VehicleControlInput = {
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: 0,
    shiftUp: false,
    shiftDown: false,
  };
  private deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
  private wakeLockSentinel: WakeLockSentinel | null = null;

  private readonly vehicleControlScratch: VehicleControlInput = {
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: 0,
    shiftUp: false,
    shiftDown: false,
  };
  private readonly carPosScratch = new THREE.Vector3();
  private readonly carQuatScratch = new THREE.Quaternion();
  private readonly qPrevScratch = new THREE.Quaternion();
  private readonly qCurrScratch = new THREE.Quaternion();
  private readonly hoodPosScratch = new THREE.Vector3();
  private readonly fwdVecScratch = new THREE.Vector3();
  private readonly leftVecScratch = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement, uiRoot: HTMLElement) {
    this.canvas = canvas;
    this.uiRoot = uiRoot;
    this.settings = this.storage.load();
    this.applyUrlOverrides();
  }

  private applyUrlOverrides(): void {
    const params = new URLSearchParams(window.location.search);
    const seedParam = params.get('seed');
    if (seedParam) {
      const parsed = parseInt(seedParam, 10);
      if (Number.isFinite(parsed)) this.settings.seed = Math.abs(parsed) >>> 0;
    }
    const biomeParam = params.get('biome');
    if (biomeParam && biomeParam in BIOMES) {
      this.settings.biome = biomeParam as GameSettings['biome'];
    }
    const tierParam = params.get('tier');
    if (tierParam && (tierParam === 'auto' || tierParam in QUALITY_PRESETS)) {
      this.settings.qualityTier = tierParam as GameSettings['qualityTier'];
    }
    const carParam = params.get('car');
    if (carParam && carParam in VEHICLE_SPECS) {
      this.settings.vehicleId = carParam as VehicleId;
    }
    if (params.get('debug') === '1') {
      this.settings.showDebug = true;
    }
  }

  public async init(onProgress: (pct: number, label: string) => void): Promise<void> {
    onProgress(12, 'Initializing WebGL 2 renderer...');

    // Probe device tier before creating final renderer antialias setting
    this.resolvedTier =
      this.settings.qualityTier === 'auto'
        ? detectBestQualityTier()
        : this.settings.qualityTier;
    this.activePreset = QUALITY_PRESETS[this.resolvedTier];

    this.backend = new WebGL2Backend(this.canvas, this.activePreset.antialias, this.activePreset.anisotropy);
    this.texCompression = detectCompressedTextureFormats(this.backend.capabilities.glContext);
    // Refine auto detection with actual unmasked WebGL renderer string
    if (this.settings.qualityTier === 'auto') {
      this.resolvedTier = detectBestQualityTier(this.backend.capabilities.glContext);
      this.activePreset = QUALITY_PRESETS[this.resolvedTier];
    }
    this.drs.enabled = this.settings.dynamicResolution;
    this.drs.reset(this.activePreset);

    this.scene = new THREE.Scene();
    this.cameraMgr = new VehicleCamera(window.innerWidth / Math.max(1, window.innerHeight));
    this.cameraMgr.setMode(this.settings.cameraMode);
    this.cameraMgr.reducedMotion = this.settings.reducedMotion;
    this.cameraMgr.speedEffectsEnabled = this.settings.speedEffects;

    onProgress(28, 'Generating procedural PBR textures...');
    this.textures = createProceduralTextures(
      this.backend.capabilities.maxAnisotropy,
      this.activePreset.highResTextures,
    );

    onProgress(42, 'Booting Rapier 3D physics engine...');
    this.physics = new PhysicsWorld();
    await this.physics.init();

    onProgress(58, 'Sculpting endless procedural world...');
    this.origin = new FloatingOrigin(1024);
    this.biomeMgr = new BiomeManager(
      this.settings.seed,
      this.settings.biome,
      this.settings.autoBiomeTransitions,
    );
    const biome = this.biomeMgr.selectBiome(this.settings.biome);
    this.audio.setAmbientProfile(biome.ambientSound);
    this.world = new WorldStreamer(
      this.scene,
      this.origin,
      this.textures,
      this.settings.seed,
      biome,
      this.activePreset,
    );

    this.sky = new SkyAtmosphere(this.backend.renderer, this.scene, biome);
    // Load night & day .hdr files from public/hdri/ (Aarfontein Night 2K & Spruit Sunrise 2K!)
    void this.sky.loadCustomHdri(CUSTOM_HDRI_PATH);
    void this.sky.loadDayHdri(CUSTOM_DAY_HDRI_PATH);
    this.shadowRig = new ShadowRig(this.sky.sunLight);
    this.shadowRig.configure(this.activePreset.shadowMapSize, this.activePreset.shadowRangeM);

    this.weatherFX = new WeatherFX(this.scene, this.textures);
    this.applyVisualEffects();

    onProgress(74, 'Assembling vehicle & suspension rig...');
    this.colliders = new RoadColliderManager(this.physics, this.origin, this.world.spline, this.world.terrain);
    const vehicleSpec = VEHICLE_SPECS[this.settings.vehicleId] ?? VEHICLE_SPECS.gt_coupe;
    this.vehicle = new VehicleController(this.physics, vehicleSpec);
    this.vehicle.surfaceSampler = (lx, lz) => {
      const wx = this.origin.toWorldX(lx);
      const wz = this.origin.toWorldZ(lz);
      const near = this.world.roadIndex.queryNearest(wx, wz);
      if (!near) return this.vehicle.biomeOffRoadGrip < 0.5 ? 'snow' : 'grass';
      const halfRoad = near.sample.width * 0.5;
      if (
        near.distance <= halfRoad + 0.15 ||
        isPointInsideCrossRoad(
          wx,
          wz,
          (s) => this.world.spline.sampleAtS(s),
          near.sample.s,
          0.4,
          0,
        )
      ) {
        return this.settings.weather === 'rain' ? 'wet_asphalt' : 'asphalt';
      }
      if (near.distance <= halfRoad + near.sample.shoulderWidth + 0.4) {
        return 'gravel';
      }
      return this.vehicle.biomeOffRoadGrip < 0.5 ? 'snow' : 'grass';
    };
    this.applyVehicleSettings();
    this.vehicleRig = new VehicleRig(this.scene, vehicleSpec, this.textures);
    this.vehicleRig.setCockpitView(this.settings.cameraMode === 'cockpit');
    this.crashPhysics = new CrashPhysics(this.scene);
    this.applyVisualEffects();
    this.npcSystem = new NPCSystem(this.scene, this.settings.seed, biome);
    this.npcSystem.seedInitial(24);
    this.trafficSystem = new TrafficSystem(this.scene, this.settings.seed, biome, this.physics);
    this.trafficSystem.enabled = this.settings.trafficEnabled;
    this.trafficSystem.seedInitial(24);

    // Third-person human character + Enter/Exit Vehicle system
    this.characterMgr = new CharacterManager(this.scene, this.physics, this.textures.contactShadowMap);
    this.interactionMgr = new InteractionManager(
      this.modeMgr,
      this.characterMgr.controller,
      this.vehicle,
      this.vehicleRig,
    );
    this.modeMgr.onChange((next) => {
      this.hud?.setGameplayModeUI(next);
      if (next === 'on_foot' || next === 'driving') {
        this.touchOverlay?.setGameplayMode(next);
      }
      if (next === 'on_foot') {
        const feet = this.characterMgr.getPosition();
        this.charCamera.snapBehind(feet.x, feet.y, feet.z, this.characterMgr.controller.yaw);
        this.vehicleRig.setCockpitView(false);
        this.hud?.showToast('On Foot · WASD Walk · Shift Sprint · Space Jump · E Enter', 2800);
      } else if (next === 'driving') {
        this.vehicleRig.setCockpitView(this.cameraMgr.mode === 'cockpit');
        this.hud?.showToast('Driving · E to Exit when stopped', 2200);
      }
    });

    // Wire atomic floating-origin listeners
    this.origin.onShift((sx, sz) => {
      this.physics.shiftAllBodies(sx, sz);
      this.vehicle.onOriginShift(sx, sz);
      this.characterMgr.onOriginShift(sx, sz);
      this.charCamera.onOriginShift(sx, sz);
      this.interactionMgr.onOriginShift(sx, sz);
      this.trafficSystem.onOriginShift(sx, sz);
      this.crashPhysics.onOriginShift(sx, sz);
      this.world.onOriginShift(sx, sz);
      this.cameraMgr.onOriginShift(sx, sz);
    });

    // Place vehicle cleanly at road start (s = 24m)
    this.placeVehicleOnRoad(24);
    this.world.prewarmImmediate(this.origin.toWorldX(this.vehicle.currPos.x), this.origin.toWorldZ(this.vehicle.currPos.z), 24);
    this.colliders.update(24);

    onProgress(88, 'Compiling shaders & preparing controls...');
    this.sky.update(this.scene, this.settings.timeOfDay, this.settings.weather, 0, this.cameraMgr.camera.position, true);
    this.applyResize();
    this.backend.compile(this.scene, this.cameraMgr.camera);

    // Controls & UI
    this.input = new InputManager(this.canvas, {
      onToggleAutodrive: () => {
        if (this.modeMgr.isDriving()) this.toggleAutodrive();
      },
      onToggleCruise: () => {
        if (this.modeMgr.isDriving()) this.toggleCruiseControl();
      },
      onInteract: () => this.handleInteract(),
      onCycleCamera: () => this.cycleCamera(),
      onCycleHeadlights: () => this.cycleHeadlights(),
      onTurnLeftSignal: () => this.toggleTurnSignal('left'),
      onTurnRightSignal: () => this.toggleTurnSignal('right'),
      onToggleHazards: () => this.toggleTurnSignal('hazard'),
      onResetToRoad: () => this.resetVehicleToRoad(),
      onTogglePause: () => this.hud.toggleDrawer(),
      onToggleMute: () => this.updateSettings({ muted: !this.settings.muted }),
      onOrbitDelta: (dx, dy) => {
        if (this.modeMgr.isOnFoot()) this.charCamera.addOrbitDelta(dx, dy);
        else this.cameraMgr.addOrbitDelta(dx, dy);
      },
      onUserGesture: () => {
        this.audio.unlock();
        void this.requestWakeLock();
      },
    });
    this.input.steerSensitivity = this.settings.steerSensitivity;
    this.input.gamepadDeadzone = this.settings.gamepadDeadzone;
    this.input.touchSteerMode = this.settings.touchSteerMode;
    this.input.gyroSensitivity = this.settings.gyroSensitivity;
    this.input.gyroNeutralGamma = this.settings.gyroNeutralGamma;

    this.hud = new HUD(this.uiRoot, this.settings, {
      onSettingChange: (patch) => this.updateSettings(patch),
      onToggleAutodrive: () => this.toggleAutodrive(),
      onInteract: () => this.handleInteract(),
      onCycleCamera: () => this.cycleCamera(),
      onCycleHeadlights: () => this.cycleHeadlights(),
      onToggleDayNight: () => this.toggleDayNight(),
      onTurnLeftSignal: () => this.toggleTurnSignal('left'),
      onTurnRightSignal: () => this.toggleTurnSignal('right'),
      onToggleHazards: () => this.toggleTurnSignal('hazard'),
      onResetToRoad: () => this.resetVehicleToRoad(),
      onRandomSeed: () => this.updateSettings({ seed: Math.floor(Math.random() * 999999) + 1 }),
      onCalibrateGyro: () => {
        this.input.calibrateGyro();
        this.hud.showToast('Gyro neutral position calibrated');
      },
      onRequestGyro: () => {
        void this.input.requestGyroPermission().then((ok) => {
          this.hud.showToast(ok ? 'Gyroscope enabled' : 'Gyro permission denied');
        });
      },
      onToggleFullscreen: () => this.toggleFullscreen(),
      onInstallPwa: () => void this.triggerPwaInstall(),
      onOpenMainMenu: () => {
        void this.saveCurrentTripIfSignificant();
        this.loop.setPaused(true);
        this.touchOverlay.setVisible(false);
        this.mainMenu.syncSettings(this.settings);
        this.mainMenu.show('home');
      },
      onDrawerStateChange: (open) => {
        this.loop.setPaused(open || this.mainMenu.isVisible());
        this.touchOverlay.setVisible(!open && !this.mainMenu.isVisible());
      },
    });
    this.mainMenu = new MainMenu(this.uiRoot, this.settings, this.cloud, {
      onPlay: () => {
        this.mainMenu.hide();
        this.loop.setPaused(false);
        this.touchOverlay.setVisible(true);
        this.audio.unlock();
        void this.requestWakeLock();
        this.hud.showToast(`${BIOMES[this.settings.biome].name} · ${VEHICLE_SPECS[this.settings.vehicleId].name}`, 2400);
      },
      onSelectBiome: (id) => {
        this.updateSettings({ biome: id });
        this.mainMenu.syncSettings(this.settings);
      },
      onSelectVehicle: (id) => {
        this.updateSettings({ vehicleId: id });
        this.mainMenu.syncSettings(this.settings);
      },
      onOpenSettingsTab: (tab) => {
        this.mainMenu.hide();
        this.hud.openDrawerOnTab(tab);
      },
      onCloudSyncNow: async () => {
        const res = await this.cloud.pushSettings(this.settings);
        return res.message;
      },
      onSaveTripNow: async () => {
        const res = await this.cloud.submitTrip({
          biome: this.settings.biome,
          vehicleId: this.settings.vehicleId,
          seed: this.settings.seed,
          distanceKm: this.tripMeters * 0.001,
          topSpeedKmh: this.tripTopSpeedKmh,
          crashCount: this.tripCrashCount,
          maxCrashSeverity: this.tripMaxCrashSeverity,
          durationSec: Math.max(1, (Date.now() - this.tripStartMs) / 1000),
        });
        if (res.ok) {
          this.resetTripStats();
        }
        return res.message;
      },
      onCloudSettingsPulled: () => {
        void this.pullAndMergeCloudSettings();
      },
    });
    // Non-blocking cloud session restore & initial settings pull (safe offline)
    void this.cloud.init().then(() => {
      if (this.cloud.user) {
        void this.pullAndMergeCloudSettings();
      }
    });
    this.touchOverlay = new TouchOverlay(this.uiRoot, this.input);
    this.touchOverlay.setInteractCallback(() => this.handleInteract());
    this.touchOverlay.setMode(this.settings.touchSteerMode);
    this.hud.setActiveBiomeLabel(biome.name);
    this.applyGraphicsOverrides();

    this.audio.setVolume(
      this.settings.volume,
      this.settings.muted,
      this.settings.engineVolume,
      this.settings.ambienceVolume,
    );
    this.bindPlatformEvents();

    // Start simulation loop
    this.loop = new FixedTimestepLoop(
      1 / 60,
      (dt) => this.fixedUpdate(dt),
      (alpha, frameDt) => this.renderFrame(alpha, frameDt),
      this.activePreset.maxPhysicsSubsteps,
      0.05,
    );
    this.loop.targetFpsCap = this.settings.batterySaver30Fps ? 30 : 0;

    // Render one live frame behind the loading card before revealing Drive button
    this.renderFrame(1, 1 / 60);
    this.loop.start();

    // Expose read-only runtime telemetry hook for automated QA & benchmarking
    (window as unknown as Record<string, unknown>).__OPENROADS_QA__ = () => {
      const ri = this.backend.getRenderInfo();
      const ws = this.world.getMemoryStats();
      const fs = this.loop.getFrameStats();
      const mem = (performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
      return {
        fps: +fs.fps.toFixed(1),
        avgFrameMs: +fs.avgMs.toFixed(2),
        p95FrameMs: +fs.p95Ms.toFixed(2),
        drawCalls: ri.drawCalls,
        triangles: ri.triangles,
        geometries: ri.geometries,
        textures: ri.textures,
        activeChunks: ws.activeTerrainChunks + ws.activeRoadChunks,
        activeTerrainChunks: ws.activeTerrainChunks,
        activeRoadChunks: ws.activeRoadChunks,
        disposedChunks: ws.disposedTerrainChunks + ws.disposedRoadChunks,
        instancedMeshes: ws.activeInstancedMeshes,
        activeColliders: this.colliders.getActiveColliderCount(),
        renderScale: this.drs.currentScale,
        resolvedTier: this.resolvedTier,
        backend: this.backend.name,
        compressedFormats: this.texCompression.supportedList,
        preferredTexFormat: this.texCompression.preferredFormat,
        heapMb: mem ? +(mem.usedJSHeapSize / (1024 * 1024)).toFixed(2) : null,
        speedKmh: +(this.vehicle.speedMs * 3.6).toFixed(1),
        gear: this.vehicle.gear,
        rpm: Math.round(this.vehicle.rpm),
        groundedWheels: this.vehicle.groundedWheels,
        cameraMode: this.cameraMgr.mode,
        biome: this.settings.biome,
        vehicleId: this.settings.vehicleId,
        weather: this.settings.weather,
        paused: this.loop.isPaused(),
        originShifts: this.origin.recenterCount,
        distanceAlongRoadM: +this.currentRoadS.toFixed(1),
        damageHealth: Math.round(this.crashPhysics.damage.health),
        crashedTrafficCars: this.trafficSystem.getStats().crashedCars,
      };
    };

    onProgress(100, 'Ready to drive');
  }

  public onUserStart(): void {
    this.audio.unlock();
    void this.requestWakeLock();
    this.loop.setPaused(true);
    this.touchOverlay.setVisible(false);
    this.mainMenu.syncSettings(this.settings);
    this.mainMenu.show('home');
  }

  private bindPlatformEvents(): void {
    window.addEventListener('resize', () => this.applyResize());
    document.addEventListener('visibilitychange', () => {
      const hidden = document.hidden;
      this.audio.setSuspended(hidden);
      if (this.loop) {
        this.loop.setPaused(hidden || this.hud.isDrawerOpen());
      }
      if (!hidden) void this.requestWakeLock();
    });

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.deferredInstallPrompt = e as BeforeInstallPromptEvent;
      this.hud.showInstallButton(true);
    });

    this.backend.onContextLost(() => {
      const el = document.getElementById('error-overlay');
      el?.classList.remove('hidden');
      this.loop.setPaused(true);
    });
    this.backend.onContextRestored(() => {
      const el = document.getElementById('error-overlay');
      el?.classList.add('hidden');
      this.loop.setPaused(this.hud.isDrawerOpen());
    });
  }

  private applyResize(): void {
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, this.activePreset.maxDpr);
    const scale =
      this.settings.resolutionScaleOverride > 0
        ? this.settings.resolutionScaleOverride
        : this.drs.currentScale;
    const effectivePixelRatio = Math.max(0.5, dpr * scale);
    this.backend.resize(w, h, effectivePixelRatio);
    this.cameraMgr.resize(w / h);
  }

  private applyGraphicsOverrides(): void {
    const shadowMap: Record<GameSettings['shadowQuality'], number> = {
      preset: this.activePreset.shadowMapSize,
      off: 0,
      low: 512,
      medium: 1024,
      high: 2048,
      ultra: 4096,
    };
    const smSize = shadowMap[this.settings.shadowQuality];
    this.backend.setShadowQuality(smSize);
    this.backend.setNeonBloomEnabled(this.settings.speedEffects && this.resolvedTier !== 'ultra-low');
    this.shadowRig.configure(smSize, this.activePreset.shadowRangeM);

    const drawDist =
      this.settings.drawDistanceOverride > 0
        ? this.settings.drawDistanceOverride
        : this.activePreset.drawDistanceM;
    this.world.setQuality({ ...this.activePreset, drawDistanceM: drawDist });
    this.applyResize();
  }

  private placeVehicleOnRoad(s: number): void {
    const p = this.world.spline.sampleAtS(s);
    const lx = this.origin.toLocalX(p.x);
    const lz = this.origin.toLocalZ(p.z);
    // Align to right lane slightly offset for natural highway immersion
    const laneOffset = p.width * 0.22;
    this.vehicle.resetTo(lx + p.rx * laneOffset, p.y + 0.95, lz + p.rz * laneOffset, p.heading);
    this.currentRoadS = s;
    this.currentRoadHalfW = p.width * 0.5;
    this.currentRoadDist = Math.abs(laneOffset);
    this.crashPhysics?.syncVelocityBaseline(0, 0, 0);
  }

  private resetVehicleToRoad(): void {
    const targetS = Math.max(12, this.currentRoadS);
    this.colliders.update(targetS);
    this.trafficSystem.clearZone(targetS, 32);
    this.placeVehicleOnRoad(targetS);
    this.crashPhysics.resetDamage();
    this.vehicleRig.applyDamageVisuals(0, 0, 0, 0, false, false);
    this.hud.setDamageHealth(100);
    this.hud.showToast('Repaired & reset to road');
  }

  private triggerCrashFeedback(ev: CrashEvent): void {
    this.tripCrashCount++;
    if (ev.severity > this.tripMaxCrashSeverity) {
      this.tripMaxCrashSeverity = ev.severity;
    }
    const d = this.crashPhysics.damage;
    this.vehicleRig.applyDamageVisuals(
      d.front,
      d.rear,
      d.left,
      d.right,
      d.frontBrokenLights,
      d.rearBrokenLights,
    );
    this.audio.playCrash(ev.severity);
    this.cameraMgr.addShake(ev.severity);
    this.input.triggerHaptic(Math.min(1, ev.severity), ev.severity * 0.85, 160);
    try {
      if (typeof navigator !== 'undefined' && navigator.userActivation?.hasBeenActive) {
        navigator.vibrate?.(Math.round(50 + ev.severity * 110));
      }
    } catch {
      // Ignore vibration blocks on unsupported browsers
    }
    this.hud?.setDamageHealth(d.health);
  }

  private toggleAutodrive(): void {
    this.autodrive.enabled = !this.autodrive.enabled;
    if (this.autodrive.enabled) this.cruiseEnabled = false;
    this.autodrive.targetSpeedKmh = this.settings.autodriveSpeedKmh;
    this.autodrive.laneOffsetFactor = this.settings.autodriveLaneOffset;
    this.hud.showToast(this.autodrive.enabled ? 'Autodrive engaged' : 'Manual control');
  }

  private toggleCruiseControl(): void {
    if (this.cruiseEnabled) {
      this.cruiseEnabled = false;
      this.hud.showToast('Cruise control off');
      return;
    }
    this.autodrive.enabled = false;
    this.cruiseEnabled = true;
    this.cruiseTargetMs = Math.max(8, this.vehicle.forwardSpeedMs);
    this.hud.showToast(`Cruise locked: ${Math.round(this.cruiseTargetMs * 3.6)} km/h`);
  }

  private cycleCamera(): void {
    const next = this.cameraMgr.cycleMode();
    this.updateSettings({ cameraMode: next }, true);
    this.hud.showToast(`Camera: ${next.charAt(0).toUpperCase() + next.slice(1)}`);
  }

  private toggleDayNight(): void {
    const currentlyDay = this.settings.timeOfDay >= 6.4 && this.settings.timeOfDay <= 18.8;
    const nextTime = currentlyDay ? 20.4 : 12.5;
    this.userToggledLights = false;
    this.updateSettings({ timeOfDay: nextTime }, true);
    this.hud.showToast(currentlyDay ? 'Night mode · Neon ON' : 'Day mode · Neon OFF');
  }

  private toggleTurnSignal(mode: Exclude<TurnSignalMode, 'off'>): void {
    this.turnSignalMode = this.turnSignalMode === mode ? 'off' : mode;
    this.vehicleRig.setTurnSignal(this.turnSignalMode);
    if (this.turnSignalMode === 'left') this.hud.showToast('Left turn signal ON (Q / [)');
    else if (this.turnSignalMode === 'right') this.hud.showToast('Right turn signal ON (Y / ])');
    else if (this.turnSignalMode === 'hazard') this.hud.showToast('Hazard lights ON (B)');
    else this.hud.showToast('Turn signals OFF');
  }

  private cycleHeadlights(): void {
    this.userToggledLights = true;
    this.headlightsMode = ((this.headlightsMode + 1) % 3) as 0 | 1 | 2;
    const labels = ['Headlights off', 'Low beams', 'High beams'];
    this.hud.showToast(labels[this.headlightsMode]);
  }

  private applyVisualEffects(): void {
    const p = this.activePreset;
    const isRain = this.settings.weather === 'rain';
    const isSnowWeather = this.settings.weather === 'snow';
    const isSnowBiome = this.settings.biome === 'alpine';

    const wetness = isRain ? 0.96 : 0;
    const snowCover = isSnowWeather ? 0.85 : isSnowBiome ? 0.14 : 0;
    const cloudsDetail = this.settings.fxClouds ? p.cloudDetail : 0;
    const wetRef = this.settings.fxWetReflections && p.wetReflections;
    const aoStrength = this.settings.fxAO && p.ambientOcclusion ? 1.0 : 0.0;
    const beamsAllowed = this.settings.fxHeadlightBeams && p.headlightBeams;

    this.sky?.setCloudDetail(cloudsDetail);
    this.world?.setRoadWetness(wetness);
    this.world?.setSurfaceVisuals(snowCover, aoStrength, wetRef);
    this.world?.setWindStrength(
      isRain ? 1.85 : isSnowWeather ? 1.45 : this.settings.weather === 'overcast' ? 1.25 : 0.85,
    );
    this.weatherFX?.configure(
      this.settings.weather,
      p.weatherParticleCount,
      this.settings.fxPrecipitation,
    );
    this.vehicleRig?.setWeatherFinish(wetness, snowCover, beamsAllowed);
    this.vehicleRig?.setHeadlightBloomEnabled(this.settings.speedEffects);
    this.trafficSystem?.setWetness(wetness);
  }

  private applyVehicleSettings(): void {
    const b = BIOMES[this.settings.biome];
    this.vehicle.gearboxMode = this.settings.gearboxMode;
    this.vehicle.handlingPreset = this.settings.handlingPreset;
    this.vehicle.absEnabled = this.settings.absEnabled;
    this.vehicle.tcEnabled = this.settings.tcEnabled;
    this.vehicle.biomeRoadGrip = b.roadGrip;
    this.vehicle.biomeOffRoadGrip = b.offRoadGrip;
    this.vehicle.isWetRoad = this.settings.weather === 'rain';
    this.vehicle.weatherGripMultiplier =
      this.settings.weather === 'snow' ? 0.72 : this.settings.weather === 'rain' ? 0.86 : 1.0;
    this.autodrive.targetSpeedKmh = this.settings.autodriveSpeedKmh;
    this.autodrive.laneOffsetFactor = this.settings.autodriveLaneOffset;
  }

  private updateSettings(patch: Partial<GameSettings>, silent = false): void {
    const prevBiome = this.settings.biome;
    const prevVehicle = this.settings.vehicleId;
    const prevSeed = this.settings.seed;
    const prevQuality = this.settings.qualityTier;
    const prevWeather = this.settings.weather;

    this.settings = { ...this.settings, ...patch };
    this.storage.save(this.settings);
    this.hud.syncSettingsUI(this.settings);
    this.mainMenu?.syncSettings(this.settings);

    if (this.settings.vehicleId !== prevVehicle) {
      const spec = VEHICLE_SPECS[this.settings.vehicleId];
      if (spec) {
        this.vehicle.setSpec(spec);
        this.vehicleRig.setSpec(spec);
        this.placeVehicleOnRoad(Math.max(12, this.currentRoadS));
        this.crashPhysics.resetDamage();
        this.vehicleRig.applyDamageVisuals(0, 0, 0, 0, false, false);
        this.hud.setDamageHealth(100);
        this.applyVisualEffects();
        this.hud.showToast(`Vehicle: ${spec.name}`);
      }
    }

    this.applyVehicleSettings();
    this.cameraMgr.setMode(this.settings.cameraMode);
    this.vehicleRig.setCockpitView(this.settings.cameraMode === 'cockpit');
    this.cameraMgr.reducedMotion = this.settings.reducedMotion;
    this.cameraMgr.speedEffectsEnabled = this.settings.speedEffects;
    this.vehicleRig.setHeadlightBloomEnabled(this.settings.speedEffects);
    this.backend.setNeonBloomEnabled(this.settings.speedEffects && this.resolvedTier !== 'ultra-low');
    this.input.steerSensitivity = this.settings.steerSensitivity;
    this.input.gamepadDeadzone = this.settings.gamepadDeadzone;
    this.input.gyroSensitivity = this.settings.gyroSensitivity;
    this.input.touchSteerMode = this.settings.touchSteerMode;
    this.touchOverlay.setMode(this.settings.touchSteerMode);
    this.audio.setVolume(
      this.settings.volume,
      this.settings.muted,
      this.settings.engineVolume,
      this.settings.ambienceVolume,
    );
    this.drs.enabled = this.settings.dynamicResolution;
    this.loop.targetFpsCap = this.settings.batterySaver30Fps ? 30 : 0;

    if (patch.weather !== undefined && patch.weather !== prevWeather) {
      this.applyVisualEffects();
    }
    if (
      patch.fxClouds !== undefined ||
      patch.fxWetReflections !== undefined ||
      patch.fxPrecipitation !== undefined ||
      patch.fxAO !== undefined ||
      patch.fxHeadlightBeams !== undefined
    ) {
      this.applyVisualEffects();
    }

    if (patch.qualityTier !== undefined && patch.qualityTier !== prevQuality) {
      this.resolvedTier =
        this.settings.qualityTier === 'auto'
          ? detectBestQualityTier(this.backend.capabilities.glContext)
          : this.settings.qualityTier;
      this.activePreset = QUALITY_PRESETS[this.resolvedTier];
      this.drs.reset(this.activePreset);
      this.loop.maxSubsteps = this.activePreset.maxPhysicsSubsteps;
      this.applyGraphicsOverrides();
      this.applyVisualEffects();
      if (!silent) this.hud.showToast(`Graphics: ${this.activePreset.label}`);
    } else if (
      patch.resolutionScaleOverride !== undefined ||
      patch.shadowQuality !== undefined ||
      patch.drawDistanceOverride !== undefined
    ) {
      this.applyGraphicsOverrides();
    }
    if (patch.textureQuality !== undefined && this.textures) {
      const highRes =
        patch.textureQuality === 'preset'
          ? this.activePreset.highResTextures
          : patch.textureQuality === 'high';
      const aniso = highRes ? Math.min(this.backend.capabilities.maxAnisotropy, 16) : 2;
      this.textures.asphaltMap.anisotropy = aniso;
      this.textures.asphaltMap.needsUpdate = true;
      this.textures.asphaltNormalMap.anisotropy = aniso;
      this.textures.asphaltNormalMap.needsUpdate = true;
      this.hud.showToast(`Textures: ${highRes ? 'High (1024px)' : 'Standard (512px)'}`);
    }

    if (patch.autoBiomeTransitions !== undefined) {
      this.biomeMgr.autoTransition = this.settings.autoBiomeTransitions;
    }
    if (patch.trafficEnabled !== undefined) {
      this.trafficSystem.enabled = this.settings.trafficEnabled;
      this.trafficSystem.seedInitial(this.currentRoadS);
    }

    if (this.settings.biome !== prevBiome || this.settings.seed !== prevSeed) {
      this.rebuildWorld(this.settings.seed, this.settings.biome);
    }
  }

  private rebuildWorld(seed: number, biomeId: GameSettings['biome']): void {
    this.biomeMgr = new BiomeManager(seed, biomeId, this.settings.autoBiomeTransitions);
    this.activeRegionIdx = 0;
    const biome = this.biomeMgr.selectBiome(biomeId);
    this.origin.reset(0, 0);
    this.world.rebuildWorld(seed, biome);
    this.sky.setBiome(biome);
    this.audio.setAmbientProfile(biome.ambientSound);
    this.colliders.setWorld(this.world.spline, this.world.terrain);
    this.placeVehicleOnRoad(24);
    this.world.prewarmImmediate(
      this.origin.toWorldX(this.vehicle.currPos.x),
      this.origin.toWorldZ(this.vehicle.currPos.z),
      24,
    );
    this.colliders.update(24);
    this.npcSystem.setBiome(biome);
    this.npcSystem.seedInitial(24);
    this.trafficSystem.setBiome(biome);
    this.trafficSystem.seedInitial(24);
    this.crashPhysics.resetDamage();
    this.vehicleRig.applyDamageVisuals(0, 0, 0, 0, false, false);
    this.hud.setDamageHealth(100);
    this.applyVisualEffects();
    this.hud.setActiveBiomeLabel(biome.name);
    this.resetTripStats();
    this.hud.showToast(`${biome.name} · Seed ${seed}`, 2400);
  }

  private resetTripStats(): void {
    const unsavedKm = Math.max(0, this.tripMeters - this.lastOdoSaveMeters) * 0.001;
    if (unsavedKm > 0) {
      this.settings.totalOdometerKm += unsavedKm;
      this.storage.save(this.settings);
    }
    this.tripMeters = 0;
    this.lastOdoSaveMeters = 0;
    this.tripTopSpeedKmh = 0;
    this.tripCrashCount = 0;
    this.tripMaxCrashSeverity = 0;
    this.tripStartMs = Date.now();
  }

  private async pullAndMergeCloudSettings(): Promise<void> {
    const merged = await this.cloud.pullSettings(this.settings);
    if (!merged) return;
    this.settings = merged;
    this.storage.save(this.settings);
    this.hud.syncSettingsUI(this.settings);
    this.mainMenu?.syncSettings(this.settings);
  }

  private async saveCurrentTripIfSignificant(): Promise<void> {
    if (!this.cloud.user || this.tripMeters < 50) return;
    const res = await this.cloud.submitTrip({
      biome: this.settings.biome,
      vehicleId: this.settings.vehicleId,
      seed: this.settings.seed,
      distanceKm: this.tripMeters * 0.001,
      topSpeedKmh: this.tripTopSpeedKmh,
      crashCount: this.tripCrashCount,
      maxCrashSeverity: this.tripMaxCrashSeverity,
      durationSec: Math.max(1, (Date.now() - this.tripStartMs) / 1000),
    });
    if (res.ok) {
      this.resetTripStats();
      void this.cloud.pushSettings(this.settings);
    }
  }

  private handleInteract(): void {
    if (this.loop.isPaused()) return;
    const res = this.interactionMgr.tryInteract();
    if (!res.started) {
      if (res.reason === 'moving') this.hud.showToast('Slow down to exit vehicle');
      else if (res.reason === 'too_far') this.hud.showToast('Walk closer to the driver door');
    } else if (res.action === 'exit') {
      this.autodrive.enabled = false;
      this.cruiseEnabled = false;
    }
  }

  private fixedUpdate(dt: number): void {
    // 1. Enter / Exit transition: strictly locks both walking & driving controls
    if (this.modeMgr.isTransitioning()) {
      this.interactionMgr.update(dt);
      this.vehicleControlScratch.steer = 0;
      this.vehicleControlScratch.throttle = 0;
      this.vehicleControlScratch.brake = 0.6;
      this.vehicleControlScratch.handbrake = 1;
      this.vehicleControlScratch.shiftUp = false;
      this.vehicleControlScratch.shiftDown = false;
      this.vehicle.step(dt, this.vehicleControlScratch, this.currentRoadDist, this.currentRoadHalfW);
      this.physics.step(dt);
      this.crashPhysics.syncVelocityBaseline(0, 0, 0);
      return;
    }

    // 2. ON FOOT Mode: Rapier capsule character controls (vehicle remains parked with handbrake)
    if (this.modeMgr.isOnFoot()) {
      const footInp = this.input.pollOnFoot();
      this.characterMgr.step(dt, footInp, this.charCamera.yaw);
      const feet = this.characterMgr.getPosition();

      const wx = this.origin.toWorldX(feet.x);
      const wz = this.origin.toWorldZ(feet.z);
      const closest = this.world.spline.findClosestPoint(wx, wz, this.currentRoadS, 60);
      this.currentRoadS = closest.sample.s;
      this.currentRoadHalfW = closest.sample.width * 0.5;
      this.currentRoadDist = closest.distance;
      this.colliders.update(this.currentRoadS);

      // Keep vehicle safely parked
      this.vehicleControlScratch.steer = 0;
      this.vehicleControlScratch.throttle = 0;
      this.vehicleControlScratch.brake = 0.5;
      this.vehicleControlScratch.handbrake = 1;
      this.vehicleControlScratch.shiftUp = false;
      this.vehicleControlScratch.shiftDown = false;
      this.vehicle.step(dt, this.vehicleControlScratch, this.currentRoadDist, this.currentRoadHalfW);
      this.physics.step(dt);
      this.crashPhysics.syncVelocityBaseline(0, 0, 0);

      const prompt = this.interactionMgr.evaluatePrompt(this.input.platformInfo.isTouch);
      this.hud.setInteractionPrompt(prompt.canEnter, prompt.promptText, prompt.canEnter);
      this.touchOverlay.setInteractPrompt(prompt.canEnter, 'ENTER');

      // Gentle ambient audio while on foot (quiet engine idle)
      this.audio.update({
        rpm: 750,
        maxRpm: this.vehicle.spec.redlineRpm,
        throttle: 0,
        brake: 0,
        speedMs: 0,
        skidIntensity: 0,
        offRoad: false,
        rainIntensity: this.settings.weather === 'rain' ? 1 : 0,
        isDark: this.settings.timeOfDay < 6.2 || this.settings.timeOfDay > 19.2,
        isEv: this.vehicle.spec.idleRpm === 0,
        hornActive: false,
        bumpImpulse: 0,
        dt,
      });

      this.origin.checkAndShift(feet.x, feet.z);
      return;
    }

    // 3. DRIVING Mode
    const inp = this.input.poll(dt);

    // Instant manual override when steering or braking in autodrive; braking cancels cruise
    if (this.autodrive.enabled && inp.manualOverrideActive) {
      this.autodrive.enabled = false;
      this.hud.showToast('Manual control');
    }
    if (this.cruiseEnabled && (inp.brake > 0.25 || inp.handbrake > 0.3)) {
      this.cruiseEnabled = false;
      this.hud.showToast('Cruise control off');
    }
    this.cameraMgr.lookBehind = inp.lookBehind;

    const wx = this.origin.toWorldX(this.vehicle.currPos.x);
    const wz = this.origin.toWorldZ(this.vehicle.currPos.z);

    // Track nearest point along endless road spine
    const closest = this.world.spline.findClosestPoint(wx, wz, this.currentRoadS, 60);
    this.currentRoadS = closest.sample.s;
    const onCrossRoad = isPointInsideCrossRoad(
      wx,
      wz,
      (s) => this.world.spline.sampleAtS(s),
      closest.sample.s,
      0.4,
      0,
    );
    this.currentRoadHalfW = onCrossRoad ? ROAD_4_LANE_WIDTH_M * 0.5 : closest.sample.width * 0.5;
    this.currentRoadDist = onCrossRoad ? 0 : closest.distance;

    // Auto-recover gently if player ever falls far beneath terrain/ocean
    if (this.vehicle.currPos.y < closest.sample.y - 38) {
      this.placeVehicleOnRoad(Math.max(12, this.currentRoadS));
      this.hud.showToast('Recovered to road');
    }

    // Update sliding Rapier collider window ahead/behind player
    this.colliders.update(this.currentRoadS);

    // Combine manual or autodrive controls
    if (this.autodrive.enabled) {
      const autoOut = this.autodrive.update(
        this.world.spline,
        this.currentRoadS,
        wx,
        wz,
        this.vehicle.getHeadingRad(),
        this.vehicle.forwardSpeedMs,
      );
      this.vehicleControlScratch.steer = autoOut.steer;
      this.vehicleControlScratch.throttle = autoOut.throttle;
      this.vehicleControlScratch.brake = autoOut.brake;
      this.vehicleControlScratch.handbrake = 0;
      this.vehicleControlScratch.shiftUp = false;
      this.vehicleControlScratch.shiftDown = false;
    } else {
      let throttleOut = inp.throttle;
      let brakeOut = inp.brake;
      if (this.cruiseEnabled && throttleOut < 0.08 && brakeOut < 0.08) {
        const err = this.cruiseTargetMs - this.vehicle.forwardSpeedMs;
        if (err > 0) throttleOut = Math.min(0.85, err * 0.28 + 0.14);
        else if (err < -1.8) brakeOut = Math.min(0.45, (-err - 1.8) * 0.16);
      }
      if (inp.sportBoost && throttleOut > 0.1) {
        throttleOut = Math.min(1.0, throttleOut * 1.15 + 0.1);
      }
      this.vehicleControlScratch.steer = inp.steer;
      this.vehicleControlScratch.throttle = throttleOut;
      this.vehicleControlScratch.brake = brakeOut;
      this.vehicleControlScratch.handbrake = inp.handbrake;
      this.vehicleControlScratch.shiftUp = inp.shiftUp;
      this.vehicleControlScratch.shiftDown = inp.shiftDown;
    }
    this.lastInputState = this.vehicleControlScratch;

    // Step 2-way highway traffic (obeys cycling red/amber/green traffic signals at intersections!)
    const mainSignal = this.world.updateTrafficSignals(this.elapsedTime);
    const closestPlayer = this.world.spline.findClosestPoint(wx, wz, this.currentRoadS, 40);
    const lightsActiveNow = this.settings.timeOfDay < 6.4 || this.settings.timeOfDay > 18.8 || this.settings.weather === 'rain' || this.settings.weather === 'fog';
    this.trafficSystem.update(
      dt,
      this.world.spline,
      this.origin.originX,
      this.origin.originZ,
      this.currentRoadS,
      this.vehicle.speedMs,
      closestPlayer.lateralOffset,
      lightsActiveNow,
      (ev) => {
        this.crashPhysics.spawnImpactBurst(ev.x, ev.y, ev.z, ev.severity);
        this.audio.playCrash(ev.severity * 0.72);
      },
      mainSignal,
    );

    // Step custom vehicle physics + Rapier rigid body world
    this.vehicle.step(dt, this.vehicleControlScratch, this.currentRoadDist, this.currentRoadHalfW);
    this.physics.step(dt);

    // Real Crash Physics: player-to-traffic knockback & solid guardrail/rock/terrain impacts
    const bodyTNow = this.vehicle.body.translation();
    const linVel = this.vehicle.body.linvel();
    this.qCurrScratch.set(
      this.vehicle.currQuat.x,
      this.vehicle.currQuat.y,
      this.vehicle.currQuat.z,
      this.vehicle.currQuat.w,
    );
    this.fwdVecScratch.set(0, 0, 1).applyQuaternion(this.qCurrScratch);
    this.leftVecScratch.set(1, 0, 0).applyQuaternion(this.qCurrScratch);

    const hitTraffic = this.trafficSystem.checkPlayerCollision(
      bodyTNow.x,
      bodyTNow.y,
      bodyTNow.z,
      linVel.x,
      linVel.z,
      this.fwdVecScratch.x,
      this.fwdVecScratch.z,
      this.leftVecScratch.x,
      this.leftVecScratch.z,
      this.vehicle.spec.chassisHalfExtents.x,
      this.vehicle.spec.chassisHalfExtents.z,
      this.vehicle.spec.massKg,
    );
    if (hitTraffic) {
      // Separate overlapping chassis cleanly so cars never stick together after low-speed hits
      this.vehicle.body.setTranslation(
        { x: bodyTNow.x + hitTraffic.sepX, y: bodyTNow.y, z: bodyTNow.z + hitTraffic.sepZ },
        true,
      );
      this.vehicle.body.setLinvel(
        {
          x: linVel.x + hitTraffic.recoilVx,
          y: Math.max(linVel.y, hitTraffic.severity * 1.9),
          z: linVel.z + hitTraffic.recoilVz,
        },
        true,
      );
      const angVel = this.vehicle.body.angvel();
      this.vehicle.body.setAngvel(
        {
          x: angVel.x + hitTraffic.recoilPitchVel,
          y: angVel.y + hitTraffic.recoilYawVel,
          z: angVel.z + hitTraffic.recoilRollVel,
        },
        true,
      );
      const ev = this.crashPhysics.applyCrash(
        hitTraffic.severity,
        hitTraffic.severity * 22,
        hitTraffic.zone,
        hitTraffic.hitX,
        hitTraffic.hitY,
        hitTraffic.hitZ,
      );
      this.triggerCrashFeedback(ev);
      const postVel = this.vehicle.body.linvel();
      this.crashPhysics.syncVelocityBaseline(postVel.x, postVel.y, postVel.z);
    } else {
      const ev = this.crashPhysics.sampleImpact(
        dt,
        linVel.x,
        linVel.y,
        linVel.z,
        bodyTNow.x,
        bodyTNow.y,
        bodyTNow.z,
        this.fwdVecScratch.x,
        this.fwdVecScratch.z,
        this.leftVecScratch.x,
        this.leftVecScratch.z,
      );
      if (ev) this.triggerCrashFeedback(ev);
    }

    // Subtle gamepad haptic feedback on bumps, ABS pulses & off-road gravel
    if (this.vehicle.lastBumpImpulse > 0.35) {
      this.input.triggerHaptic(this.vehicle.lastBumpImpulse * 0.7, 0.3, 90);
    } else if (this.vehicle.absActive || this.vehicle.handbrakeActive) {
      this.input.triggerHaptic(0.25, 0.35, 65);
    } else if (this.vehicle.offRoadFlag && this.vehicle.speedMs > 8) {
      this.input.triggerHaptic(0.08, 0.18, 55);
    }

    // Update trip & lifetime odometer
    const distDelta = Math.abs(this.vehicle.forwardSpeedMs) * dt;
    this.tripMeters += distDelta;
    const curKmh = this.vehicle.speedMs * 3.6;
    if (curKmh > this.tripTopSpeedKmh) this.tripTopSpeedKmh = curKmh;
    if (this.tripMeters - this.lastOdoSaveMeters > 100) {
      const addedKm = (this.tripMeters - this.lastOdoSaveMeters) * 0.001;
      this.settings.totalOdometerKm += addedKm;
      this.lastOdoSaveMeters = this.tripMeters;
      this.storage.save(this.settings);
      // Throttled cloud odometer sync every 30s when signed in
      const nowMs = Date.now();
      if (this.cloud.user && nowMs - this.lastCloudPushMs > 30000) {
        this.lastCloudPushMs = nowMs;
        void this.cloud.pushSettings(this.settings);
      }
    }

    // Atomic Floating Origin recenter when leaving [-1024, 1024]
    this.origin.checkAndShift(bodyTNow.x, bodyTNow.z);

    // Update exit prompt when stopped
    const exitPrompt = this.interactionMgr.evaluatePrompt(this.input.platformInfo.isTouch);
    this.hud.setInteractionPrompt(exitPrompt.canExit, exitPrompt.promptText, exitPrompt.canExit);
    this.touchOverlay.setInteractPrompt(exitPrompt.canExit, 'EXIT');

    // Update procedural audio engine
    let maxSkid = 0;
    for (let i = 0; i < this.vehicle.wheels.length; i++) {
      if (this.vehicle.wheels[i].skidIntensity > maxSkid) {
        maxSkid = this.vehicle.wheels[i].skidIntensity;
      }
    }
    const isDarkNow = this.settings.timeOfDay < 6.2 || this.settings.timeOfDay > 19.2;
    this.lastHornActive = inp.horn;
    this.audio.update({
      rpm: this.vehicle.rpm,
      maxRpm: this.vehicle.spec.redlineRpm,
      throttle: this.vehicleControlScratch.throttle,
      brake: this.vehicleControlScratch.brake,
      speedMs: this.vehicle.speedMs,
      skidIntensity: maxSkid,
      offRoad: this.vehicle.offRoadFlag,
      rainIntensity: this.settings.weather === 'rain' ? 1 : 0,
      isDark: isDarkNow,
      isEv: this.vehicle.spec.idleRpm === 0,
      hornActive: inp.horn,
      bumpImpulse: this.vehicle.lastBumpImpulse,
      dt,
    });
  }

  private renderFrame(alpha: number, frameDt: number): void {
    this.elapsedTime += frameDt;

    if (this.settings.cycleTime && !this.loop.isPaused()) {
      this.settings.timeOfDay = (this.settings.timeOfDay + (frameDt * this.settings.timeScale) / 60) % 24;
    }

    const isBraking = this.lastInputState.brake > 0.12 && this.vehicle.gear !== -1;
    const isReversing = this.vehicle.gear === -1;

    // Sync car mesh & interpolated camera pose (with spring-damper body suspension & bright brake lights)
    this.vehicleRig.sync(
      this.vehicle,
      alpha,
      this.headlightsMode,
      isBraking,
      isReversing,
      frameDt,
      this.lastInputState.throttle,
      this.lastInputState.brake,
    );

    this.carPosScratch.set(
      this.vehicle.prevPos.x + (this.vehicle.currPos.x - this.vehicle.prevPos.x) * alpha,
      this.vehicle.prevPos.y + (this.vehicle.currPos.y - this.vehicle.prevPos.y) * alpha,
      this.vehicle.prevPos.z + (this.vehicle.currPos.z - this.vehicle.prevPos.z) * alpha,
    );
    this.qPrevScratch.set(
      this.vehicle.prevQuat.x,
      this.vehicle.prevQuat.y,
      this.vehicle.prevQuat.z,
      this.vehicle.prevQuat.w,
    );
    this.qCurrScratch.set(
      this.vehicle.currQuat.x,
      this.vehicle.currQuat.y,
      this.vehicle.currQuat.z,
      this.vehicle.currQuat.w,
    );
    this.carQuatScratch.slerpQuaternions(this.qPrevScratch, this.qCurrScratch, alpha);

    if (this.modeMgr.isOnFoot() || this.modeMgr.isTransitioning()) {
      const feet = this.characterMgr.getPosition();
      this.charCamera.update(frameDt, this.cameraMgr.camera, feet.x, feet.y, feet.z, this.physics);
      this.carPosScratch.set(feet.x, feet.y + 1.0, feet.z);
    } else {
      this.cameraMgr.update(
        frameDt,
        this.carPosScratch,
        this.carQuatScratch,
        this.vehicle.speedMs,
        this.lastInputState.steer,
      );
    }

    // Update crash spark bursts, bouncing debris & soft airflow-drifting hood steam/smoke
    this.hoodPosScratch
      .set(0, 0.62, 1.38)
      .applyQuaternion(this.vehicleRig.root.quaternion)
      .add(this.vehicleRig.root.position);
    const carVel = this.vehicle.body.linvel();
    this.crashPhysics.updateParticles(
      frameDt,
      this.hoodPosScratch.x,
      this.hoodPosScratch.y,
      this.hoodPosScratch.z,
      carVel.x,
      carVel.z,
      this.vehicleRig.root.position.y,
    );

    // Update sky, shadows, water, weather, and chunk streaming
    const atmo = this.sky.update(
      this.scene,
      this.settings.timeOfDay,
      this.settings.weather,
      this.elapsedTime,
      this.cameraMgr.camera.position,
    );
    if (!this.userToggledLights) {
      this.headlightsMode = atmo.isDark ? 1 : 0;
    }
    const neonOn = atmo.isDark;
    this.vehicleRig.setNeonEnabled(neonOn);
    this.trafficSystem.setNeonEnabled(neonOn);
    this.world.setNightMode(atmo.isDark);
    this.world.updateStreetLampLights(this.currentRoadS, atmo.isDark);
    this.trafficSystem.updateUnderglowLights(this.carPosScratch.x, this.carPosScratch.z);
    this.hud.setDayNightState(atmo.isDark);
    const sigBlinkOn = this.turnSignalMode !== 'off' && Math.floor(this.elapsedTime * 3.2) % 2 === 0;
    this.hud.setTurnSignalUI(this.turnSignalMode, sigBlinkOn);
    this.shadowRig.update(this.carPosScratch.x, this.carPosScratch.y, this.carPosScratch.z, this.sky.sunDir);
    this.world.updateAtmosphereUniforms(
      this.elapsedTime,
      this.sky.sunDir,
      this.sky.sunLight.color,
      this.sky.fog.color,
      this.sky.fog.density,
      this.carPosScratch.x,
      this.carPosScratch.z,
    );

    const wx = this.origin.toWorldX(this.carPosScratch.x);
    const wz = this.origin.toWorldZ(this.carPosScratch.z);
    const carHeading = this.vehicle.getHeadingRad();

    // Endless Journey: smoothly blend palette & transition into next biome region along road distance
    if (this.biomeMgr.autoTransition) {
      const blendSample = this.biomeMgr.sampleAtS(this.currentRoadS);
      if (blendSample.blend > 0.001) {
        this.world.blendBiomePalette(blendSample.primary, blendSample.secondary, blendSample.blend);
      }
      if (blendSample.regionIndex !== this.activeRegionIdx && blendSample.blend < 0.05) {
        this.activeRegionIdx = blendSample.regionIndex;
        const nextB = blendSample.primary;
        this.sky.setBiome(nextB);
        this.audio.setAmbientProfile(nextB.ambientSound);
        this.npcSystem.setBiome(nextB);
        this.trafficSystem.setBiome(nextB);
        this.hud.setActiveBiomeLabel(nextB.name);
        this.hud.showToast(`Entering ${nextB.name}`, 2800);
      }
    }

    this.world.update(wx, wz, this.currentRoadS, Math.sin(carHeading), Math.cos(carHeading));
    this.npcSystem.update(
      frameDt,
      this.elapsedTime,
      this.world.spline,
      this.world.terrain,
      this.origin.originX,
      this.origin.originZ,
      this.currentRoadS,
      this.vehicle.currPos.x,
      this.vehicle.currPos.z,
      this.vehicle.speedMs,
      this.lastHornActive,
      atmo.isDark,
      this.settings.weather === 'rain',
    );
    this.weatherFX.update(frameDt, this.cameraMgr.camera.position, this.vehicle.speedMs, this.elapsedTime);

    // Update speed-scaled radial motion blur (0 when on foot, slow, or Speed Effects switch is off)
    this.backend.setSpeedEffects(
      this.settings.speedEffects && this.modeMgr.isDriving(),
      this.vehicle.speedMs,
    );

    // Render frame
    this.backend.render(this.scene, this.cameraMgr.camera);

    // Dynamic Resolution Scaling hysteresis check
    const frameStats = this.loop.getFrameStats();
    const newScale = this.drs.update(frameDt, frameStats.avgMs, this.activePreset);
    if (newScale !== null) {
      this.applyResize();
    }

    // Throttled HUD telemetry (20 Hz)
    this.telemetryAccum += frameDt;
    if (this.telemetryAccum >= 0.05) {
      this.telemetryAccum = 0;
      const telemetry: VehicleTelemetry = {
        speedMs: this.vehicle.speedMs,
        speedKmh: this.vehicle.speedMs * 3.6,
        rpm: this.vehicle.rpm,
        maxRpm: this.vehicle.spec.redlineRpm,
        gear: this.vehicle.gear,
        throttle: this.lastInputState.throttle,
        brake: this.lastInputState.brake,
        steerAngle: this.vehicle.steerAngle,
        absActive: this.vehicle.absActive,
        tcActive: this.vehicle.tcActive,
        handbrakeActive: this.vehicle.handbrakeActive,
        headlightsMode: this.headlightsMode,
        autodrive: this.autodrive.enabled,
        surfaceName: SURFACES[this.vehicle.activeSurface].name,
        tripMeters: this.tripMeters,
        headingDeg: this.vehicle.getHeadingRad() * RAD2DEG,
        elevationM: this.carPosScratch.y,
        distanceAlongRoadM: this.currentRoadS,
        worldX: wx,
        worldZ: wz,
        localX: this.carPosScratch.x,
        localZ: this.carPosScratch.z,
        groundedWheels: this.vehicle.groundedWheels,
        offRoad: this.vehicle.offRoadFlag,
      };
      this.hud.updateTelemetry(telemetry);
      this.hud.setDamageHealth(this.crashPhysics.damage.health);
    }

    // Throttled Debug perf overlay (4 Hz)
    this.perfAccum += frameDt;
    if (this.settings.showDebug && this.perfAccum >= 0.25) {
      this.perfAccum = 0;
      const ri = this.backend.getRenderInfo();
      const ws = this.world.getMemoryStats();
      const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
      this.hud.updatePerf({
        fps: frameStats.fps,
        frameMs: frameStats.frameMs,
        avgFrameMs: frameStats.avgMs,
        p95FrameMs: frameStats.p95Ms,
        drawCalls: ri.drawCalls,
        triangles: ri.triangles,
        geometries: ri.geometries,
        textures: ri.textures,
        activeChunks: ws.activeTerrainChunks + ws.activeRoadChunks,
        activeColliders: this.colliders.getActiveColliderCount(),
        disposedChunks: ws.disposedTerrainChunks + ws.disposedRoadChunks,
        instancedMeshes: ws.activeInstancedMeshes,
        lodBreakdown: `L0:${ws.lod0Chunks} L1:${ws.lod1Chunks} L2:${ws.lod2Chunks}`,
        renderScale: this.drs.currentScale,
        resolvedTier: this.resolvedTier,
        backendName: this.backend.name,
        originShifts: this.origin.recenterCount,
        heapMb: mem ? mem.usedJSHeapSize / (1024 * 1024) : 0,
      });
    }
  }

  private toggleFullscreen(): void {
    if (!document.fullscreenElement) {
      void document.documentElement
        .requestFullscreen?.()
        .then(() => {
          const ori = screen.orientation as unknown as { lock?: (o: string) => Promise<void> };
          return ori?.lock?.('landscape').catch(() => undefined);
        })
        .catch(() => undefined);
    } else {
      void document.exitFullscreen?.().catch(() => undefined);
    }
  }

  private async requestWakeLock(): Promise<void> {
    if (!('wakeLock' in navigator) || this.wakeLockSentinel) return;
    try {
      this.wakeLockSentinel = await navigator.wakeLock.request('screen');
      this.wakeLockSentinel.addEventListener('release', () => {
        this.wakeLockSentinel = null;
      });
    } catch {
      this.wakeLockSentinel = null;
    }
  }

  private async triggerPwaInstall(): Promise<void> {
    if (!this.deferredInstallPrompt) return;
    await this.deferredInstallPrompt.prompt();
    await this.deferredInstallPrompt.userChoice;
    this.deferredInstallPrompt = null;
    this.hud.showInstallButton(false);
  }
}
