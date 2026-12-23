import * as THREE from 'three';
import { clamp, damp, lerp } from '@/core/math/mathUtils';

export type CharacterAnimState = 'idle' | 'walk' | 'run' | 'sprint' | 'jump' | 'entering' | 'exiting' | 'seated';

/**
 * Original mobile-friendly articulated 3D human character rig & procedural animation state machine.
 * Uses hierarchical limb pivots (hips, spine, head, shoulders, elbows, thighs, knees) with smooth
 * cross-faded idle, walk, run, sprint, jump, entering, exiting, and seated animations.
 * Zero external asset downloads — 100% offline PWA ready!
 */
export class CharacterAnimation {
  public readonly root = new THREE.Group();
  private readonly hips = new THREE.Group();
  private readonly spine = new THREE.Group();
  private readonly headGroup = new THREE.Group();

  private readonly leftArm = new THREE.Group();
  private readonly leftForearm = new THREE.Group();
  private readonly rightArm = new THREE.Group();
  private readonly rightForearm = new THREE.Group();

  private readonly leftLeg = new THREE.Group();
  private readonly leftShin = new THREE.Group();
  private readonly rightLeg = new THREE.Group();
  private readonly rightShin = new THREE.Group();

  private readonly shadowDisc: THREE.Mesh;
  private readonly trackedGeos: THREE.BufferGeometry[] = [];
  private readonly trackedMats: THREE.Material[] = [];

  public state: CharacterAnimState = 'idle';
  private phase = 0;
  private blendSpeed = 12;

  constructor(scene: THREE.Scene, contactShadowMap?: THREE.Texture) {
    const trackG = <T extends THREE.BufferGeometry>(g: T): T => {
      this.trackedGeos.push(g);
      return g;
    };
    const trackM = <T extends THREE.Material>(m: T): T => {
      this.trackedMats.push(m);
      return m;
    };

    // Original stylish driver outfit (slate navy jacket, charcoal trousers, warm skin tone, dark boots)
    const jacketMat = trackM(new THREE.MeshStandardMaterial({ color: 0x264663, roughness: 0.72, metalness: 0.08 }));
    const accentMat = trackM(new THREE.MeshStandardMaterial({ color: 0xd9822b, roughness: 0.65 }));
    const pantsMat = trackM(new THREE.MeshStandardMaterial({ color: 0x22262e, roughness: 0.85 }));
    const bootMat = trackM(new THREE.MeshStandardMaterial({ color: 0x16181d, roughness: 0.72 }));
    const skinMat = trackM(new THREE.MeshStandardMaterial({ color: 0xd8a888, roughness: 0.68 }));
    const hairMat = trackM(new THREE.MeshStandardMaterial({ color: 0x251c17, roughness: 0.82 }));
    const glassesMat = trackM(new THREE.MeshStandardMaterial({ color: 0x0d121a, roughness: 0.15, metalness: 0.65 }));

    this.hips.position.y = 0.88;
    this.root.add(this.hips);

    // Pelvis / belt
    const pelvis = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.32, 0.16, 0.2)), pantsMat);
    pelvis.castShadow = true;
    this.hips.add(pelvis);

    const belt = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.335, 0.045, 0.215)), bootMat);
    belt.position.y = 0.07;
    this.hips.add(belt);

    // Spine / Torso
    this.spine.position.y = 0.08;
    this.hips.add(this.spine);

    const torso = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.36, 0.48, 0.22)), jacketMat);
    torso.position.y = 0.26;
    torso.castShadow = true;
    this.spine.add(torso);

    // Subtle jacket stripe accent
    const stripe = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.055, 0.42, 0.23)), accentMat);
    stripe.position.set(0.11, 0.26, 0.0);
    this.spine.add(stripe);

    const collar = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.18, 0.06, 0.16)), jacketMat);
    collar.position.y = 0.51;
    this.spine.add(collar);

    // Neck & Head
    this.headGroup.position.y = 0.54;
    this.spine.add(this.headGroup);

    const neck = new THREE.Mesh(trackG(new THREE.CylinderGeometry(0.058, 0.065, 0.09, 8)), skinMat);
    neck.position.y = 0.03;
    this.headGroup.add(neck);

    const head = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.12, 12, 10)), skinMat);
    head.scale.set(0.92, 1.06, 0.98);
    head.position.y = 0.165;
    head.castShadow = true;
    this.headGroup.add(head);

    const hair = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.122, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.58)), hairMat);
    hair.scale.set(0.94, 1.02, 1.01);
    hair.position.set(0, 0.18, -0.015);
    this.headGroup.add(hair);

    // Subtle driver sunglasses facing +Z forward
    const shades = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.155, 0.04, 0.04)), glassesMat);
    shades.position.set(0, 0.175, 0.1);
    this.headGroup.add(shades);

    // Helper building articulated arms
    const buildArm = (shoulderGroup: THREE.Group, forearmGroup: THREE.Group, side: -1 | 1) => {
      shoulderGroup.position.set(side * 0.24, 0.45, 0);
      this.spine.add(shoulderGroup);

      const upper = new THREE.Mesh(trackG(new THREE.CapsuleGeometry(0.052, 0.21, 4, 8)), jacketMat);
      upper.position.y = -0.14;
      upper.castShadow = true;
      shoulderGroup.add(upper);

      forearmGroup.position.y = -0.28;
      shoulderGroup.add(forearmGroup);

      const lower = new THREE.Mesh(trackG(new THREE.CapsuleGeometry(0.044, 0.19, 4, 8)), jacketMat);
      lower.position.y = -0.12;
      lower.castShadow = true;
      forearmGroup.add(lower);

      const hand = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.044, 8, 6)), skinMat);
      hand.position.y = -0.25;
      forearmGroup.add(hand);
    };
    buildArm(this.leftArm, this.leftForearm, 1);
    buildArm(this.rightArm, this.rightForearm, -1);

    // Helper building articulated legs
    const buildLeg = (hipGroup: THREE.Group, shinGroup: THREE.Group, side: -1 | 1) => {
      hipGroup.position.set(side * 0.1, -0.06, 0);
      this.hips.add(hipGroup);

      const thigh = new THREE.Mesh(trackG(new THREE.CapsuleGeometry(0.068, 0.28, 4, 8)), pantsMat);
      thigh.position.y = -0.2;
      thigh.castShadow = true;
      hipGroup.add(thigh);

      shinGroup.position.y = -0.4;
      hipGroup.add(shinGroup);

      const calf = new THREE.Mesh(trackG(new THREE.CapsuleGeometry(0.054, 0.28, 4, 8)), pantsMat);
      calf.position.y = -0.19;
      calf.castShadow = true;
      shinGroup.add(calf);

      const boot = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.11, 0.095, 0.24)), bootMat);
      boot.position.set(0, -0.37, 0.045);
      boot.castShadow = true;
      shinGroup.add(boot);
    };
    buildLeg(this.leftLeg, this.leftShin, 1);
    buildLeg(this.rightLeg, this.rightShin, -1);

    // Contact shadow disc under feet
    const shGeo = trackG(new THREE.PlaneGeometry(0.85, 0.85));
    shGeo.rotateX(-Math.PI / 2);
    this.shadowDisc = new THREE.Mesh(
      shGeo,
      trackM(
        new THREE.MeshBasicMaterial({
          ...(contactShadowMap ? { map: contactShadowMap } : {}),
          color: 0x000000,
          transparent: true,
          opacity: contactShadowMap ? 0.55 : 0.28,
          depthWrite: false,
        }),
      ),
    );
    this.shadowDisc.position.y = 0.03;
    this.root.add(this.shadowDisc);

    scene.add(this.root);
  }

  public setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  public setState(state: CharacterAnimState): void {
    this.state = state;
  }

  public update(dt: number, horizontalSpeed: number, grounded: boolean, transitionT = 0): void {
    let targetHipY = 0.88;
    let spinePitch = 0;
    let spineYaw = 0;
    let lArmX = 0;
    let rArmX = 0;
    let lForeX = -0.15;
    let rForeX = -0.15;
    let lLegX = 0;
    let rLegX = 0;
    let lShinX = 0;
    let rShinX = 0;

    if (this.state === 'seated') {
      targetHipY = 0.62;
      spinePitch = -0.08;
      lArmX = -1.05;
      rArmX = -1.05;
      lForeX = -0.55;
      rForeX = -0.55;
      lLegX = -1.38;
      rLegX = -1.38;
      lShinX = 1.15;
      rShinX = 1.15;
    } else if (this.state === 'entering') {
      const k = Math.sin(clamp(transitionT, 0, 1) * Math.PI);
      targetHipY = lerp(0.88, 0.58, transitionT);
      spinePitch = 0.35 * k;
      lLegX = -0.95 * k - 1.2 * transitionT;
      rLegX = -0.45 * k - 1.2 * transitionT;
      lShinX = 1.1 * Math.max(k, transitionT);
      rShinX = 0.9 * Math.max(k, transitionT);
      lArmX = -0.75 * transitionT;
      rArmX = -0.85 * transitionT;
      lForeX = -0.6;
      rForeX = -0.6;
    } else if (this.state === 'exiting') {
      const k = Math.sin(clamp(transitionT, 0, 1) * Math.PI);
      targetHipY = lerp(0.58, 0.88, transitionT);
      spinePitch = 0.28 * k;
      lLegX = lerp(-1.2, 0, transitionT);
      rLegX = lerp(-1.1, 0, transitionT);
      lShinX = lerp(1.1, 0, transitionT);
      rShinX = lerp(1.0, 0, transitionT);
      lArmX = lerp(-0.8, 0, transitionT);
      rArmX = lerp(-0.8, 0, transitionT);
    } else if (!grounded || this.state === 'jump') {
      targetHipY = 0.9;
      spinePitch = 0.14;
      lLegX = -0.45;
      lShinX = 0.72;
      rLegX = 0.25;
      rShinX = 0.42;
      lArmX = -0.65;
      rArmX = 0.45;
      lForeX = -0.45;
      rForeX = -0.45;
    } else if (horizontalSpeed > 0.25) {
      const isSprint = this.state === 'sprint';
      const isRun = this.state === 'run' || isSprint;
      const freq = isSprint ? 12.2 : isRun ? 9.6 : 6.4;
      const stride = isSprint ? 0.92 : isRun ? 0.68 : 0.42;
      this.phase += dt * freq;

      const s = Math.sin(this.phase);
      const bob = Math.abs(Math.cos(this.phase)) * (isSprint ? 0.085 : isRun ? 0.06 : 0.032);
      targetHipY = 0.86 + bob;
      spinePitch = isSprint ? 0.24 : isRun ? 0.12 : 0.04;
      spineYaw = -s * (isSprint ? 0.16 : 0.08);

      lLegX = -s * stride;
      rLegX = s * stride;
      lShinX = Math.max(0, s) * (isSprint ? 1.15 : 0.72);
      rShinX = Math.max(0, -s) * (isSprint ? 1.15 : 0.72);

      lArmX = s * stride * 0.82;
      rArmX = -s * stride * 0.82;
      lForeX = isRun ? -0.95 : -0.35 - Math.max(0, -s) * 0.22;
      rForeX = isRun ? -0.95 : -0.35 - Math.max(0, s) * 0.22;
    } else {
      // Gentle alive idle breathing
      this.phase += dt * 1.9;
      targetHipY = 0.88 + Math.sin(this.phase) * 0.014;
      lArmX = Math.sin(this.phase) * 0.03;
      rArmX = -Math.sin(this.phase) * 0.03;
    }

    this.hips.position.y = damp(this.hips.position.y, targetHipY, this.blendSpeed, dt);
    this.spine.rotation.x = damp(this.spine.rotation.x, spinePitch, this.blendSpeed, dt);
    this.spine.rotation.y = damp(this.spine.rotation.y, spineYaw, this.blendSpeed, dt);

    this.leftArm.rotation.x = damp(this.leftArm.rotation.x, lArmX, this.blendSpeed, dt);
    this.rightArm.rotation.x = damp(this.rightArm.rotation.x, rArmX, this.blendSpeed, dt);
    this.leftForearm.rotation.x = damp(this.leftForearm.rotation.x, lForeX, this.blendSpeed, dt);
    this.rightForearm.rotation.x = damp(this.rightForearm.rotation.x, rForeX, this.blendSpeed, dt);

    this.leftLeg.rotation.x = damp(this.leftLeg.rotation.x, lLegX, this.blendSpeed, dt);
    this.rightLeg.rotation.x = damp(this.rightLeg.rotation.x, rLegX, this.blendSpeed, dt);
    this.leftShin.rotation.x = damp(this.leftShin.rotation.x, lShinX, this.blendSpeed, dt);
    this.rightShin.rotation.x = damp(this.rightShin.rotation.x, rShinX, this.blendSpeed, dt);

    this.shadowDisc.visible = grounded && this.state !== 'seated';
  }

  public dispose(): void {
    for (const g of this.trackedGeos) g.dispose();
    for (const m of this.trackedMats) m.dispose();
  }
}
