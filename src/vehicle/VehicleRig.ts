import * as THREE from 'three';
import type { ProceduralTextureSet } from '@/rendering/ProceduralTextures';
import type { VehicleController } from './VehicleController';
import type { VehicleSpec } from './VehicleSpec';
import {
  VEHICLE_GLB_MODELS,
  loadGlbCarModel,
  type GlbWheelRig,
} from './GlbCarLoader';
import {
  NEON_BLOOM_LAYER,
  createNeonUnderglowRig,
  resolveNeonColor,
  type NeonUnderglowRig,
} from '@/rendering/NeonUnderglow';
import {
  createBodySuspensionState,
  stepBodySuspension,
} from './BodySuspension';

export type TurnSignalMode = 'off' | 'left' | 'right' | 'hazard';

interface WheelVisual {
  steerPivot: THREE.Group;
  spinGroup: THREE.Group;
}

/**
 * Modular multi-archetype vehicle visual rig adapting body proportions,
 * ride height, wheels, calipers, lights & cockpit shell cleanly to any VehicleSpec.
 * Includes proper GPU disposal on vehicle swaps and clear cockpit visibility mode.
 */
export class VehicleRig {
  public readonly root = new THREE.Group();
  public bodyGroup = new THREE.Group();
  private steeringWheelMesh!: THREE.Group;
  private driverDoorPivot!: THREE.Group;
  private hoodMesh!: THREE.Mesh;
  private rearDeckMesh!: THREE.Mesh;
  private splitterMesh!: THREE.Mesh;
  private diffuserMesh!: THREE.Mesh;
  private baseHoodY = 0.46;
  private baseHoodRotX = 0.095;
  private baseBodyL = 4.46;
  private baseRearDeckY = 0.44;
  private frontLightsBroken = false;
  private rearLightsBroken = false;

  private readonly scene: THREE.Scene;
  private readonly textures: ProceduralTextureSet;
  private wheelVisuals: WheelVisual[] = [];
  private brakeLightMat!: THREE.MeshStandardMaterial;
  private reverseLightMat!: THREE.MeshStandardMaterial;
  private headlightMat!: THREE.MeshStandardMaterial;
  private glassMat!: THREE.MeshPhysicalMaterial;
  private paintMat!: THREE.MeshPhysicalMaterial;
  private beamMat!: THREE.MeshBasicMaterial;
  private beamL!: THREE.Mesh;
  private beamR!: THREE.Mesh;
  private beamsAllowed = true;
  private roofMesh!: THREE.Mesh;
  private cabinMesh!: THREE.Mesh;
  private windshieldMesh!: THREE.Mesh;
  private headlightL!: THREE.SpotLight;
  private headlightR!: THREE.SpotLight;
  private headlightBloomL!: THREE.Mesh;
  private headlightBloomR!: THREE.Mesh;
  private headlightBloomEnabled = true;
  private brakeLightGlow!: THREE.PointLight;
  private contactShadow!: THREE.Mesh;
  private underglow: NeonUnderglowRig | null = null;
  private blinkerLeftMat!: THREE.MeshBasicMaterial;
  private blinkerRightMat!: THREE.MeshBasicMaterial;
  private blinkerLeftMeshes: THREE.Mesh[] = [];
  private blinkerRightMeshes: THREE.Mesh[] = [];
  private turnSignalMode: TurnSignalMode = 'off';
  private turnSignalTimer = 0;
  private bodySuspension = createBodySuspensionState();
  private isSuvSpec = false;
  private proceduralShellGroup = new THREE.Group();
  private glbGroup: THREE.Group | null = null;
  private glbWheels: GlbWheelRig[] = [];
  private readonly wheelSpinScratch = new THREE.Quaternion();
  private glbActive = false;
  private glbLoadToken = 0;
  private inCockpitView = false;
  private readonly trackedGeos: THREE.BufferGeometry[] = [];
  private readonly trackedMats: THREE.Material[] = [];

  private readonly qPrev = new THREE.Quaternion();
  private readonly qCurr = new THREE.Quaternion();

  constructor(scene: THREE.Scene, spec: VehicleSpec, textures: ProceduralTextureSet) {
    this.scene = scene;
    this.textures = textures;
    scene.add(this.root);
    this.build(spec);
  }

  public setSpec(spec: VehicleSpec): void {
    this.disposeParts();
    this.build(spec);
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.trackedGeos.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.trackedMats.push(m);
    return m;
  }

  private build(spec: VehicleSpec): void {
    const isSuv = spec.id === 'overland_suv';
    const isEv = spec.id === 'ev_sedan';
    this.isSuvSpec = isSuv;
    this.bodySuspension = createBodySuspensionState();
    const bodyW = spec.chassisHalfExtents.x * 2.02;
    const bodyL = spec.chassisHalfExtents.z * 2.0;
    const cabinH = isSuv ? 0.62 : isEv ? 0.46 : 0.44;
    const cabinL = isSuv ? 2.85 : isEv ? 2.35 : 1.95;
    const cabinZ = isSuv ? -0.35 : isEv ? -0.15 : -0.2;

    this.bodyGroup = new THREE.Group();
    this.root.add(this.bodyGroup);

    this.paintMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: spec.bodyColor,
        metalness: isEv ? 0.72 : 0.62,
        roughness: 0.2,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
        envMapIntensity: 1.55,
      }),
    );
    const paintMat = this.paintMat;

    const trimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: spec.accentColor,
        metalness: 0.35,
        roughness: 0.48,
      }),
    );

    this.glassMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x0f1724,
        metalness: 0.15,
        roughness: 0.04,
        transparent: true,
        opacity: 0.72,
        clearcoat: 1.0,
        envMapIntensity: 1.75,
      }),
    );

    const alloyMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc8ced6,
        metalness: 0.85,
        roughness: 0.22,
      }),
    );

    const tireMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x16181c,
        roughness: 0.88,
        metalness: 0.04,
      }),
    );

    const caliperMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: isEv ? 0x38bdf8 : isSuv ? 0xd97706 : 0xe6a117,
        metalness: 0.45,
        roughness: 0.3,
      }),
    );

    this.headlightMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf4f8ff,
        emissive: 0xfff7e2,
        emissiveIntensity: 0.8,
        roughness: 0.1,
      }),
    );

    this.brakeLightMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x6b0f14,
        emissive: 0xff1e24,
        emissiveIntensity: 0.55,
        roughness: 0.2,
      }),
    );

    this.reverseLightMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe2e8f0,
        emissive: 0xffffff,
        emissiveIntensity: 0.0,
        roughness: 0.2,
      }),
    );

    // Main lower chassis body
    const lowerH = isSuv ? 0.66 : 0.52;
    const lowerBody = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(bodyW, lowerH, bodyL)), paintMat);
    lowerBody.position.set(0, isSuv ? 0.32 : 0.24, 0.02);
    lowerBody.castShadow = true;
    lowerBody.receiveShadow = true;
    this.bodyGroup.add(lowerBody);

    // Hood slope (saved for real crash crumple deformation!)
    this.baseBodyL = bodyL;
    this.baseHoodY = isSuv ? 0.62 : 0.46;
    this.baseHoodRotX = isSuv ? 0.05 : 0.095;
    this.hoodMesh = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(bodyW * 0.93, 0.22, isSuv ? 1.5 : 1.85)), paintMat);
    this.hoodMesh.position.set(0, this.baseHoodY, isSuv ? 1.48 : 1.24);
    this.hoodMesh.rotation.x = this.baseHoodRotX;
    this.hoodMesh.castShadow = true;
    this.bodyGroup.add(this.hoodMesh);

    // Rear deck / tailgate
    this.baseRearDeckY = isSuv ? 0.6 : 0.44;
    this.rearDeckMesh = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(bodyW * 1.01, 0.32, isSuv ? 1.45 : 1.55)), paintMat);
    this.rearDeckMesh.position.set(0, this.baseRearDeckY, isSuv ? -1.52 : -1.32);
    this.rearDeckMesh.castShadow = true;
    this.bodyGroup.add(this.rearDeckMesh);

    // Front splitter & rear diffuser / skid plates
    this.splitterMesh = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(bodyW * 1.0, 0.09, 0.48)), trimMat);
    this.splitterMesh.position.set(0, isSuv ? 0.01 : -0.02, bodyL * 0.48);
    this.bodyGroup.add(this.splitterMesh);

    this.diffuserMesh = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(bodyW * 0.96, 0.14, 0.34)), trimMat);
    this.diffuserMesh.position.set(0, isSuv ? 0.05 : 0.03, -bodyL * 0.475);
    this.bodyGroup.add(this.diffuserMesh);

    // Side skirts
    for (const side of [-1, 1]) {
      const skirt = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.12, 0.1, bodyL * 0.54)), trimMat);
      skirt.position.set(side * (bodyW * 0.48), 0.0, 0.02);
      this.bodyGroup.add(skirt);
    }

    // Exhaust tips (omitted on EV sedan for clean silhouette!)
    if (!isEv) {
      const exhaustGeo = this.trackGeo(new THREE.CylinderGeometry(0.065, 0.065, 0.18, 12));
      exhaustGeo.rotateX(Math.PI / 2);
      const tips = isSuv ? [-0.54, 0.54] : [-0.52, -0.36, 0.36, 0.52];
      for (const ex of tips) {
        const tip = new THREE.Mesh(exhaustGeo, alloyMat);
        tip.position.set(ex, 0.05, -bodyL * 0.5 - 0.02);
        this.bodyGroup.add(tip);
      }
    }

    // Greenhouse cabin & roof
    const cabinY = (isSuv ? 0.92 : 0.72);
    this.cabinMesh = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(bodyW * 0.82, cabinH, cabinL)), this.glassMat);
    this.cabinMesh.position.set(0, cabinY, cabinZ);
    this.cabinMesh.castShadow = true;
    this.bodyGroup.add(this.cabinMesh);

    this.roofMesh = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(bodyW * 0.78, 0.08, isSuv ? 2.6 : isEv ? 1.65 : 1.24)),
      paintMat,
    );
    this.roofMesh.position.set(0, cabinY + cabinH * 0.5 + 0.01, isSuv ? -0.38 : -0.3);
    this.roofMesh.castShadow = true;
    this.bodyGroup.add(this.roofMesh);

    // Windshield & rear glass
    this.windshieldMesh = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(bodyW * 0.78, 0.05, 0.82)), this.glassMat);
    this.windshieldMesh.position.set(0, cabinY + 0.02, cabinZ + cabinL * 0.45);
    this.windshieldMesh.rotation.x = isSuv ? 0.38 : 0.56;
    this.bodyGroup.add(this.windshieldMesh);

    const rearGlass = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(bodyW * 0.76, 0.05, 0.92)), this.glassMat);
    rearGlass.position.set(0, cabinY + 0.01, cabinZ - cabinL * 0.48);
    rearGlass.rotation.x = isSuv ? -0.18 : -0.38;
    this.bodyGroup.add(rearGlass);

    // Side wing mirrors (passenger fixed, driver attached to hinged door below)
    const passMirror = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.24, 0.1, 0.14)), paintMat);
    passMirror.position.set(-(bodyW * 0.52), cabinY - 0.1, 0.42);
    this.bodyGroup.add(passMirror);

    // Real Hinged Driver's Left Door (pivots outward around front A-pillar hinge +X side!)
    this.driverDoorPivot = new THREE.Group();
    this.driverDoorPivot.position.set(bodyW * 0.5, isSuv ? 0.34 : 0.25, 0.72);
    const doorPanel = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.08, lowerH * 0.92, 1.18)),
      paintMat,
    );
    doorPanel.position.set(0.0, 0.0, -0.59);
    doorPanel.castShadow = true;
    const doorHandle = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.04, 0.045, 0.18)),
      trimMat,
    );
    doorHandle.position.set(0.045, 0.1, -0.96);
    const drvMirror = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.24, 0.1, 0.14)),
      paintMat,
    );
    drvMirror.position.set(0.08, 0.28, -0.22);
    this.driverDoorPivot.add(doorPanel, doorHandle, drvMirror);
    this.bodyGroup.add(this.driverDoorPivot);

    // Ducktail spoiler on coupe / roof rack rails on SUV
    if (isSuv) {
      for (const side of [-1, 1]) {
        const rail = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.06, 0.06, 2.35)), alloyMat);
        rail.position.set(side * 0.58, cabinY + cabinH * 0.5 + 0.08, -0.4);
        this.bodyGroup.add(rail);
      }
    } else {
      const spoiler = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(bodyW * 0.86, 0.07, 0.28)), trimMat);
      spoiler.position.set(0, 0.68, -bodyL * 0.45);
      spoiler.rotation.x = 0.22;
      this.bodyGroup.add(spoiler);
    }

    // Grille / light strip
    const grille = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(bodyW * 0.56, isEv ? 0.1 : 0.22, 0.08)), trimMat);
    grille.position.set(0, isSuv ? 0.34 : 0.18, bodyL * 0.5 + 0.01);
    this.bodyGroup.add(grille);

    // Headlights
    for (const side of [-1, 1]) {
      const hl = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.42, 0.11, 0.14)), this.headlightMat);
      hl.position.set(side * (bodyW * 0.35), isSuv ? 0.48 : 0.36, bodyL * 0.49);
      this.bodyGroup.add(hl);
    }

    // Real red brake light pool illuminating the wet asphalt behind the car while braking
    this.brakeLightGlow = new THREE.PointLight(0xff1a22, 2.2, 11.5, 2.0);
    this.brakeLightGlow.position.set(0, isSuv ? 0.56 : 0.42, -bodyL * 0.58);
    this.brakeLightGlow.castShadow = false;
    this.bodyGroup.add(this.brakeLightGlow);

    // LED taillight bar + reverse accents
    const tailBar = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(bodyW * 0.86, 0.09, 0.08)), this.brakeLightMat);
    tailBar.position.set(0, isSuv ? 0.56 : 0.42, -bodyL * 0.495);
    this.bodyGroup.add(tailBar);

    for (const side of [-1, 1]) {
      const rev = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.22, 0.055, 0.09)), this.reverseLightMat);
      rev.position.set(side * 0.56, isSuv ? 0.46 : 0.32, -bodyL * 0.497);
      this.bodyGroup.add(rev);
    }

    // Interior Cockpit Dashboard + Working Steering Wheel
    const dash = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(bodyW * 0.74, 0.24, 0.48)), trimMat);
    dash.position.set(0, isSuv ? 0.74 : 0.56, 0.32);
    this.bodyGroup.add(dash);

    const cluster = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.46, 0.12, 0.04)),
      this.trackMat(new THREE.MeshStandardMaterial({ color: 0x0b1220, emissive: 0x1e3a5f, emissiveIntensity: 0.9 })),
    );
    cluster.position.set(0.36, isSuv ? 0.81 : 0.63, 0.22);
    this.bodyGroup.add(cluster);

    this.steeringWheelMesh = new THREE.Group();
    this.steeringWheelMesh.position.set(0.36, isSuv ? 0.76 : 0.58, 0.08);
    this.steeringWheelMesh.rotation.x = -0.35;
    const wheelRim = new THREE.Mesh(this.trackGeo(new THREE.TorusGeometry(0.165, 0.022, 8, 22)), trimMat);
    const wheelHub = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.28, 0.045, 0.03)), alloyMat);
    this.steeringWheelMesh.add(wheelRim, wheelHub);
    this.bodyGroup.add(this.steeringWheelMesh);

    // Night Headlight SpotLights
    this.headlightL = new THREE.SpotLight(0xfff4dd, 0, 110, Math.PI * 0.23, 0.55, 1.35);
    this.headlightL.position.set(0.66, isSuv ? 0.52 : 0.42, bodyL * 0.5);
    this.headlightL.target.position.set(0.45, -0.8, 28);
    this.bodyGroup.add(this.headlightL, this.headlightL.target);

    // Headlight lens bloom discs: feathered radial gradient tucked flush inside headlight housings
    const hlBloomGeo = this.trackGeo(new THREE.CircleGeometry(0.16, 16));
    const hlBloomMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: this.textures.contactShadowMap ? this.createSoftHaloTexture() : undefined,
        color: new THREE.Color(0xfff4d8).multiplyScalar(1.05),
        transparent: true,
        opacity: 0.48,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.headlightBloomL = new THREE.Mesh(hlBloomGeo, hlBloomMat);
    this.headlightBloomL.position.set(0.64, isSuv ? 0.48 : 0.36, bodyL * 0.44);
    this.headlightBloomL.layers.set(NEON_BLOOM_LAYER);
    this.headlightBloomR = new THREE.Mesh(hlBloomGeo, hlBloomMat);
    this.headlightBloomR.position.set(-0.64, isSuv ? 0.48 : 0.36, bodyL * 0.44);
    this.headlightBloomR.layers.set(NEON_BLOOM_LAYER);
    this.bodyGroup.add(this.headlightBloomL, this.headlightBloomR);

    this.headlightR = new THREE.SpotLight(0xfff4dd, 0, 110, Math.PI * 0.23, 0.55, 1.35);
    this.headlightR.position.set(-0.66, isSuv ? 0.52 : 0.42, bodyL * 0.5);
    this.headlightR.target.position.set(-0.45, -0.8, 28);
    this.bodyGroup.add(this.headlightR, this.headlightR.target);

    // Amber Left / Right Turn-Signal Indicator LEDs (visible on BOTH GLB & procedural cars!)
    this.blinkerLeftMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xffa800 }));
    this.blinkerRightMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xffa800 }));
    const blGeo = this.trackGeo(new THREE.BoxGeometry(0.22, 0.08, 0.12));
    const zFront = bodyL * 0.44;
    const zRear = -bodyL * 0.44;
    const blY = isSuv ? 0.54 : 0.44;
    const blX = bodyW * 0.36;

    const fl = new THREE.Mesh(blGeo, this.blinkerLeftMat);
    fl.position.set(blX, blY, zFront);
    const rl = new THREE.Mesh(blGeo, this.blinkerLeftMat);
    rl.position.set(blX, blY, zRear);
    const fr = new THREE.Mesh(blGeo, this.blinkerRightMat);
    fr.position.set(-blX, blY, zFront);
    const rr = new THREE.Mesh(blGeo, this.blinkerRightMat);
    rr.position.set(-blX, blY, zRear);
    for (const m of [fl, rl, fr, rr]) {
      m.visible = false;
      m.layers.enable(NEON_BLOOM_LAYER);
      this.bodyGroup.add(m);
    }
    this.blinkerLeftMeshes = [fl, rl];
    this.blinkerRightMeshes = [fr, rr];

    // Soft atmospheric additive headlight haze cones (feathered fade, zero hard polygonal edges!)
    this.beamMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: this.createBeamFadeTexture(),
        color: 0xfff3d4,
        transparent: true,
        opacity: 0.028,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.FrontSide,
      }),
    );
    const coneGeo = this.trackGeo(new THREE.ConeGeometry(1.15, 11.5, 14, 1, true));
    coneGeo.rotateX(-Math.PI / 2);
    coneGeo.translate(0, 0, 5.75);
    this.beamL = new THREE.Mesh(coneGeo, this.beamMat);
    this.beamL.position.set(0.72, isSuv ? 0.48 : 0.38, bodyL * 0.5);
    this.beamL.visible = false;
    this.beamR = new THREE.Mesh(coneGeo, this.beamMat);
    this.beamR.position.set(-0.72, isSuv ? 0.48 : 0.38, bodyL * 0.5);
    this.beamR.visible = false;
    this.bodyGroup.add(this.beamL, this.beamR);

    // 4 Independently Articulated Wheels
    this.wheelVisuals = [];
    for (const ws of spec.wheels) {
      const steerPivot = new THREE.Group();
      const spinGroup = new THREE.Group();

      const tireGeo = this.trackGeo(new THREE.CylinderGeometry(ws.radius, ws.radius, ws.width, 20));
      tireGeo.rotateZ(Math.PI / 2);
      const tireMesh = new THREE.Mesh(tireGeo, tireMat);
      tireMesh.castShadow = true;
      spinGroup.add(tireMesh);

      const rimGeo = this.trackGeo(new THREE.CylinderGeometry(ws.radius * 0.66, ws.radius * 0.66, ws.width + 0.015, 14));
      rimGeo.rotateZ(Math.PI / 2);
      const rimMesh = new THREE.Mesh(rimGeo, alloyMat);
      spinGroup.add(rimMesh);

      const spokeGeo = this.trackGeo(new THREE.BoxGeometry(ws.width + 0.028, ws.radius * 1.15, 0.048));
      for (let s = 0; s < 3; s++) {
        const sp = new THREE.Mesh(spokeGeo, trimMat);
        sp.rotation.x = (s * Math.PI) / 3;
        spinGroup.add(sp);
      }

      const calGeo = this.trackGeo(new THREE.BoxGeometry(ws.width * 0.5, 0.14, 0.12));
      const caliper = new THREE.Mesh(calGeo, caliperMat);
      caliper.position.set(ws.x > 0 ? 0.02 : -0.02, 0.02, ws.isFront ? -ws.radius * 0.45 : ws.radius * 0.45);
      steerPivot.add(caliper);

      steerPivot.add(spinGroup);
      this.scene.add(steerPivot);
      this.wheelVisuals.push({ steerPivot, spinGroup });
    }

    // Contact shadow decal
    const shadowGeo = this.trackGeo(new THREE.PlaneGeometry(bodyW * 1.32, bodyL * 1.18));
    shadowGeo.rotateX(-Math.PI / 2);
    this.contactShadow = new THREE.Mesh(
      shadowGeo,
      this.trackMat(
        new THREE.MeshBasicMaterial({
          map: this.textures.contactShadowMap,
          transparent: true,
          opacity: 0.72,
          depthWrite: false,
        }),
      ),
    );
    this.scene.add(this.contactShadow);

    // Attach car-matched neon underglow kit (LED tubes on bloom layer + 2m wet-reflective spill + PointLight)
    this.underglow = createNeonUnderglowRig(
      resolveNeonColor(spec.bodyColor),
      bodyW,
      bodyL,
      isSuv ? -0.68 : -0.54,
      true,
    );
    this.bodyGroup.add(this.underglow.group);

    // Mount all procedural body parts under a switchable shell so a loaded .glb can cleanly replace them
    // while keeping SpotLights, additive beams, door pivot, steering wheel & neon underglow functional!
    this.proceduralShellGroup = new THREE.Group();
    const keepVisible = new Set<THREE.Object3D>([
      this.headlightL,
      this.headlightL.target,
      this.headlightR,
      this.headlightR.target,
      this.headlightBloomL,
      this.headlightBloomR,
      this.beamL,
      this.beamR,
      this.brakeLightGlow,
      this.driverDoorPivot,
      this.steeringWheelMesh,
      this.underglow.group,
      ...this.blinkerLeftMeshes,
      ...this.blinkerRightMeshes,
    ]);
    const toMove = this.bodyGroup.children.filter((ch) => !keepVisible.has(ch));
    for (const ch of toMove) {
      this.bodyGroup.remove(ch);
      this.proceduralShellGroup.add(ch);
    }
    this.bodyGroup.add(this.proceduralShellGroup);

    // Asynchronously load custom .glb car model if mapped in VEHICLE_GLB_MODELS (Corvette / Supra / Jeep)
    this.glbActive = false;
    this.glbWheels = [];
    this.glbGroup = null;
    const glbCfg = VEHICLE_GLB_MODELS[spec.id];
    const token = ++this.glbLoadToken;
    if (glbCfg && typeof window !== 'undefined') {
      void loadGlbCarModel(glbCfg)
        .then((loaded) => {
          if (token !== this.glbLoadToken) return;
          // Ground tires cleanly relative to chassis physics origin
          loaded.group.position.y = isSuv ? -0.68 : -0.54;
          loaded.group.visible = !this.inCockpitView;
          this.bodyGroup.add(loaded.group);
          this.glbGroup = loaded.group;
          this.glbWheels = loaded.wheels;
          this.glbActive = true;
          this.proceduralShellGroup.visible = false;
          this.driverDoorPivot.visible = false;
          this.steeringWheelMesh.visible = this.inCockpitView;
          for (const wv of this.wheelVisuals) {
            wv.steerPivot.visible = false;
          }
        })
        .catch((err) => {
          console.warn(`[OpenRoads3D] Could not load GLB model "${glbCfg.url}". Using procedural car.`, err);
        });
    }
  }

  public setCockpitView(inCockpit: boolean): void {
    this.inCockpitView = inCockpit;
    if (this.glbGroup) {
      this.glbGroup.visible = !inCockpit;
    }
    // In cockpit view with a GLB car, reveal the procedural hood + dashboard + cluster (roof/cabin stay hidden!)
    this.proceduralShellGroup.visible = !this.glbActive || inCockpit;
    this.steeringWheelMesh.visible = !this.glbActive || inCockpit;
    // Keep view crystal clear from driver's seat without tinted cabin box blocking sightlines
    this.cabinMesh.visible = !inCockpit;
    this.windshieldMesh.visible = !inCockpit;
    this.roofMesh.visible = !inCockpit;
  }

  /** Visually crumples hood, bumpers, rear deck, and breaks lights based on real per-zone damage. */
  public applyDamageVisuals(front: number, rear: number, left: number, right: number, frontBroken: boolean, rearBroken: boolean): void {
    this.frontLightsBroken = frontBroken;
    this.rearLightsBroken = rearBroken;
    // Buckled hood pops upward and tilts slightly ajar on heavy front hits
    this.hoodMesh.rotation.x = this.baseHoodRotX - front * 0.24;
    this.hoodMesh.rotation.z = (left - right) * 0.09;
    this.hoodMesh.position.y = this.baseHoodY + front * 0.08;
    this.hoodMesh.scale.z = 1 - front * 0.18;
    this.splitterMesh.position.z = this.baseBodyL * 0.48 - front * 0.34;
    this.splitterMesh.rotation.z = (right - left) * 0.08;

    if (this.glbGroup) {
      this.glbGroup.rotation.z = (left - right) * 0.04;
      this.glbGroup.rotation.x = (rear - front) * 0.03;
    }
    // Crumpled rear deck & pushed-in diffuser
    this.rearDeckMesh.position.y = this.baseRearDeckY + rear * 0.06;
    this.rearDeckMesh.scale.z = 1 - rear * 0.16;
    this.diffuserMesh.position.z = -this.baseBodyL * 0.475 + rear * 0.32;
  }

  /** Swings the hinged driver's left door open outward (rad >= 0). */
  public setDriverDoorOpenAngle(rad: number): void {
    if (this.driverDoorPivot) {
      // Positive rotation around Y opens driver (+X) door backward-outward? Check RHR:
      // Door extends along -Z from hinge. Rotating by -rad around +Y swings -Z toward +X (OUTWARD)!
      this.driverDoorPivot.rotation.y = -Math.max(0, rad);
    }
  }

  public setHeadlightBloomEnabled(enabled: boolean): void {
    this.headlightBloomEnabled = enabled;
  }

  public setWeatherFinish(wetness: number, snowCover: number, beamsAllowed: boolean): void {
    this.beamsAllowed = beamsAllowed;
    // Wet rain lowers clearcoat roughness for crisp specular beads; frost slightly dulls it
    this.paintMat.clearcoatRoughness = Math.max(0.03, 0.08 - wetness * 0.05 + snowCover * 0.28);
    this.paintMat.roughness = Math.max(0.14, 0.24 - wetness * 0.08 + snowCover * 0.22);
    this.underglow?.setWetness(wetness);
  }

  /** Enables or disables player car neon underglow (turned OFF automatically in Day mode). */
  public setNeonEnabled(enabled: boolean): void {
    this.underglow?.setEnabled(enabled);
  }

  /** Sets active vehicle turn signal mode ('off' | 'left' | 'right' | 'hazard'). */
  public setTurnSignal(mode: TurnSignalMode): void {
    this.turnSignalMode = mode;
    if (mode === 'off') {
      this.turnSignalTimer = 0;
      for (const m of this.blinkerLeftMeshes) m.visible = false;
      for (const m of this.blinkerRightMeshes) m.visible = false;
    }
  }

  public sync(
    controller: VehicleController,
    alpha: number,
    headlightsMode: 0 | 1 | 2,
    isBraking: boolean,
    isReversing: boolean,
    dt = 1 / 60,
    throttle = 0,
    brake = isBraking ? 1 : 0,
  ): void {
    this.qPrev.set(controller.prevQuat.x, controller.prevQuat.y, controller.prevQuat.z, controller.prevQuat.w);
    this.qCurr.set(controller.currQuat.x, controller.currQuat.y, controller.currQuat.z, controller.currQuat.w);
    this.root.position.set(
      controller.prevPos.x + (controller.currPos.x - controller.prevPos.x) * alpha,
      controller.prevPos.y + (controller.currPos.y - controller.prevPos.y) * alpha,
      controller.prevPos.z + (controller.currPos.z - controller.prevPos.z) * alpha,
    );
    this.root.quaternion.slerpQuaternions(this.qPrev, this.qCurr, alpha);

    // Sprung body suspension: wheels stay planted on the road while body rolls, pitches & bounces!
    const susp = stepBodySuspension(
      this.bodySuspension,
      dt,
      controller.forwardSpeedMs,
      controller.steerAngle,
      throttle,
      brake,
      isBraking,
      this.isSuvSpec,
    );
    this.bodyGroup.position.set(0, susp.heave, 0);
    this.bodyGroup.rotation.set(susp.pitch, 0, susp.roll);

    // Steering wheel rotates accurately with Ackermann steering angle
    this.steeringWheelMesh.rotation.z = -controller.steerAngle * 3.8;

    // Rhythmic automotive turn-signal blinker flash (~1.6 Hz)
    if (this.turnSignalMode !== 'off') {
      this.turnSignalTimer += dt;
      const blinkOn = Math.floor(this.turnSignalTimer * 3.2) % 2 === 0;
      const showL = blinkOn && (this.turnSignalMode === 'left' || this.turnSignalMode === 'hazard');
      const showR = blinkOn && (this.turnSignalMode === 'right' || this.turnSignalMode === 'hazard');
      for (const m of this.blinkerLeftMeshes) m.visible = showL;
      for (const m of this.blinkerRightMeshes) m.visible = showR;
    }

    // Ground contact shadow follows car yaw
    this.contactShadow.position.set(this.root.position.x, this.root.position.y - 0.36, this.root.position.z);
    const eulerY = Math.atan2(
      2 * (this.root.quaternion.w * this.root.quaternion.y + this.root.quaternion.x * this.root.quaternion.z),
      1 - 2 * (this.root.quaternion.y * this.root.quaternion.y + this.root.quaternion.x * this.root.quaternion.x),
    );
    this.contactShadow.rotation.set(0, eulerY, 0);

    // Sync 4 independent wheel visuals (or GLB wheel nodes when a custom .glb is active)
    for (let i = 0; i < this.wheelVisuals.length; i++) {
      const wr = controller.wheels[i];
      const wv = this.wheelVisuals[i];
      wv.steerPivot.visible = !this.glbActive;
      wv.steerPivot.position.set(wr.worldPosX, wr.worldPosY, wr.worldPosZ);
      wv.steerPivot.quaternion.copy(this.root.quaternion);
      wv.steerPivot.rotateY(wr.steerAngle);
      wv.spinGroup.rotation.x = wr.spinAngle;
    }
    if (this.glbActive && this.glbWheels.length > 0 && controller.wheels[0]) {
      const spinAngle = controller.wheels[0].spinAngle;
      for (let i = 0; i < this.glbWheels.length; i++) {
        const w = this.glbWheels[i];
        this.wheelSpinScratch.setFromAxisAngle(w.localSpinAxis, spinAngle);
        w.node.quaternion.copy(w.baseQuat).multiply(this.wheelSpinScratch);
      }
    }

    // Reactive lights (dim/broken after severe front or rear crashes!)
    const beamIntensity = this.frontLightsBroken ? 0 : headlightsMode === 2 ? 120 : headlightsMode === 1 ? 65 : 0;
    this.headlightL.intensity = beamIntensity;
    this.headlightR.intensity = beamIntensity;
    this.headlightL.distance = headlightsMode === 2 ? 140 : 95;
    this.headlightR.distance = headlightsMode === 2 ? 140 : 95;
    this.headlightMat.emissiveIntensity = this.frontLightsBroken ? 0.05 : headlightsMode === 2 ? 3.2 : headlightsMode === 1 ? 2.1 : 0.35;

    const showBeams = this.beamsAllowed && headlightsMode > 0 && !this.frontLightsBroken && !this.inCockpitView;
    this.beamL.visible = showBeams;
    this.beamR.visible = showBeams;
    const showHlBloom = this.headlightBloomEnabled && headlightsMode > 0 && !this.frontLightsBroken && !this.inCockpitView;
    if (this.headlightBloomL && this.headlightBloomR) {
      this.headlightBloomL.visible = showHlBloom;
      this.headlightBloomR.visible = showHlBloom;
    }
    if (showBeams) {
      this.beamMat.opacity = headlightsMode === 2 ? 0.036 : 0.022;
    }

    this.brakeLightMat.emissiveIntensity = this.rearLightsBroken
      ? 0.08
      : isBraking
        ? 6.8
        : headlightsMode > 0
          ? 1.25
          : 0.25;
    if (this.brakeLightGlow) {
      this.brakeLightGlow.intensity = this.rearLightsBroken
        ? 0
        : isBraking
          ? 12
          : headlightsMode > 0
            ? 2.0
            : 0;
    }
    this.reverseLightMat.emissiveIntensity = isReversing ? 2.6 : 0.0;
  }

  private createSoftHaloTexture(): THREE.Texture {
    if (typeof document === 'undefined') {
      const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
      t.needsUpdate = true;
      return t;
    }
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,250,235,1)');
    g.addColorStop(0.45, 'rgba(255,244,210,0.45)');
    g.addColorStop(1, 'rgba(255,240,200,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  private createBeamFadeTexture(): THREE.Texture {
    if (typeof document === 'undefined') {
      const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 180]), 1, 1);
      t.needsUpdate = true;
      return t;
    }
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, 64);
    g.addColorStop(0, 'rgba(255,246,220,0.0)');
    g.addColorStop(0.45, 'rgba(255,246,220,0.28)');
    g.addColorStop(1, 'rgba(255,246,220,0.85)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  private disposeParts(): void {
    this.glbLoadToken++;
    this.glbGroup = null;
    this.glbWheels = [];
    this.glbActive = false;
    this.underglow?.dispose();
    this.underglow = null;
    this.root.remove(this.bodyGroup);
    for (const wv of this.wheelVisuals) this.scene.remove(wv.steerPivot);
    this.wheelVisuals = [];
    this.scene.remove(this.contactShadow);
    for (const g of this.trackedGeos) g.dispose();
    this.trackedGeos.length = 0;
    for (const m of this.trackedMats) m.dispose();
    this.trackedMats.length = 0;
  }

  public dispose(): void {
    this.disposeParts();
    this.scene.remove(this.root);
  }
}
