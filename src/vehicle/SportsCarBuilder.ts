import * as THREE from 'three';

export interface SportsCarBuild {
  root: THREE.Group;
  wheels: THREE.Object3D[];
  headlightMat: THREE.MeshStandardMaterial;
  tailLightMat: THREE.MeshStandardMaterial;
  paintMat: THREE.MeshPhysicalMaterial;
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
}

/**
 * Builds an original, detailed low-slung aerodynamic sports car with:
 * - Curved sculpted body profile (ExtrudeGeometry with smooth bevels)
 * - Dark tinted panoramic glass canopy
 * - Glossy clearcoat metallic paint reflecting the night HDRI sky
 * - 4 detailed spinning multi-spoke alloy wheels with low-profile tires & brake calipers
 * - Slim razor LED headlights & glowing full-width rear taillight bar
 * - Carbon-dark side skirts, front splitter, rear diffuser & twin exhaust tips
 * - Large GT rear wing spoiler on swept dual uprights with endplates
 */
export function buildDetailedSportsCar(
  paintHex: number,
  sharedWheelGeo?: THREE.BufferGeometry,
  sharedGlassMat?: THREE.Material,
  sharedTrimMat?: THREE.Material,
  sharedAlloyMat?: THREE.Material,
  sharedTireMat?: THREE.Material,
): SportsCarBuild {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const trackG = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackM = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const root = new THREE.Group();
  const bodyW = 1.88;
  const extrudeDepth = 1.62;

  const paintMat = trackM(
    new THREE.MeshPhysicalMaterial({
      color: paintHex,
      metalness: 0.72,
      roughness: 0.14,
      clearcoat: 1.0,
      clearcoatRoughness: 0.045,
      envMapIntensity: 1.7,
    }),
  );

  const glassMat =
    sharedGlassMat ??
    trackM(
      new THREE.MeshPhysicalMaterial({
        color: 0x090f1b,
        metalness: 0.18,
        roughness: 0.04,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
        transparent: true,
        opacity: 0.88,
        envMapIntensity: 1.85,
      }),
    );

  const trimMat =
    sharedTrimMat ??
    trackM(
      new THREE.MeshStandardMaterial({
        color: 0x161920,
        metalness: 0.32,
        roughness: 0.42,
        envMapIntensity: 1.1,
      }),
    );

  const alloyMat =
    sharedAlloyMat ??
    trackM(
      new THREE.MeshStandardMaterial({
        color: 0xd8dee6,
        metalness: 0.92,
        roughness: 0.16,
        envMapIntensity: 1.6,
      }),
    );

  const tireMat =
    sharedTireMat ??
    trackM(
      new THREE.MeshStandardMaterial({
        color: 0x14161b,
        roughness: 0.88,
        metalness: 0.05,
      }),
    );

  const caliperMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xef4444,
      metalness: 0.4,
      roughness: 0.35,
    }),
  );

  const headlightMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xf4f8ff,
      emissive: 0xdff2ff,
      emissiveIntensity: 3.4,
      roughness: 0.15,
    }),
  );

  const tailLightMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0x701116,
      emissive: 0xff1e28,
      emissiveIntensity: 2.2,
      roughness: 0.18,
    }),
  );

  // 1. Curved low-slung sports car lower chassis silhouette (side profile extruded across width)
  const bodyShape = new THREE.Shape();
  bodyShape.moveTo(-2.18, 0.22); // rear bottom
  bodyShape.lineTo(2.14, 0.19); // front bottom under splitter
  bodyShape.quadraticCurveTo(2.26, 0.22, 2.22, 0.42); // curved front bumper nose
  bodyShape.quadraticCurveTo(2.05, 0.62, 1.48, 0.71); // sweeping low hood
  bodyShape.lineTo(0.85, 0.76); // cowl
  bodyShape.lineTo(-1.35, 0.82); // rising rear haunch beltline
  bodyShape.quadraticCurveTo(-2.05, 0.84, -2.18, 0.68); // sculpted ducktail deck
  bodyShape.lineTo(-2.22, 0.32); // crisp vertical rear fascia
  bodyShape.closePath();

  const bodyGeo = trackG(
    new THREE.ExtrudeGeometry(bodyShape, {
      depth: extrudeDepth,
      bevelEnabled: true,
      bevelThickness: 0.14,
      bevelSize: 0.11,
      bevelSegments: 4,
      curveSegments: 14,
    }),
  );
  bodyGeo.translate(0, 0, -extrudeDepth * 0.5);
  // Extrude runs in X(length) / Y(height) / Z(width) -> rotate so +Z is forward!
  bodyGeo.rotateY(-Math.PI / 2);
  bodyGeo.computeVertexNormals();
  const bodyMesh = new THREE.Mesh(bodyGeo, paintMat);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  root.add(bodyMesh);

  // 2. Curved fastback dark glass canopy
  const cabShape = new THREE.Shape();
  cabShape.moveTo(-1.36, 0.74);
  cabShape.lineTo(0.96, 0.71);
  cabShape.quadraticCurveTo(0.45, 1.09, -0.05, 1.15); // raked windshield
  cabShape.quadraticCurveTo(-0.55, 1.18, -1.28, 0.88); // sweeping fastback roof
  cabShape.closePath();

  const cabDepth = 1.24;
  const cabGeo = trackG(
    new THREE.ExtrudeGeometry(cabShape, {
      depth: cabDepth,
      bevelEnabled: true,
      bevelThickness: 0.12,
      bevelSize: 0.08,
      bevelSegments: 3,
      curveSegments: 14,
    }),
  );
  cabGeo.translate(0, 0, -cabDepth * 0.5);
  cabGeo.rotateY(-Math.PI / 2);
  cabGeo.computeVertexNormals();
  const cabMesh = new THREE.Mesh(cabGeo, glassMat);
  cabMesh.castShadow = true;
  root.add(cabMesh);

  // Subtle curved roof skin strip for authentic painted roof look
  const roofCap = new THREE.Mesh(
    trackG(new THREE.BoxGeometry(1.12, 0.05, 0.92)),
    paintMat,
  );
  roofCap.position.set(0, 1.21, -0.34);
  roofCap.rotation.x = -0.08;
  root.add(roofCap);

  // 3. Sculpted carbon-dark front splitter, side skirts & rear diffuser
  const splitter = new THREE.Mesh(trackG(new THREE.BoxGeometry(bodyW + 0.08, 0.06, 0.56)), trimMat);
  splitter.position.set(0, 0.14, 2.02);
  root.add(splitter);

  for (const side of [-1, 1]) {
    const skirt = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.16, 0.1, 2.55)), trimMat);
    skirt.position.set(side * (bodyW * 0.49), 0.15, -0.04);
    root.add(skirt);

    // Side wing mirrors
    const mirror = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.24, 0.08, 0.15)), paintMat);
    mirror.position.set(side * 0.89, 0.84, 0.58);
    root.add(mirror);
  }

  const diffuser = new THREE.Mesh(trackG(new THREE.BoxGeometry(bodyW * 0.92, 0.16, 0.34)), trimMat);
  diffuser.position.set(0, 0.22, -2.18);
  root.add(diffuser);

  // Twin quad chrome exhaust tips
  const exhaustGeo = trackG(new THREE.CylinderGeometry(0.058, 0.058, 0.16, 12));
  exhaustGeo.rotateX(Math.PI / 2);
  for (const ex of [-0.52, -0.36, 0.36, 0.52]) {
    const tip = new THREE.Mesh(exhaustGeo, alloyMat);
    tip.position.set(ex, 0.22, -2.31);
    root.add(tip);
  }

  // 4. Large GT Rear Wing Spoiler (swept uprights + wide airfoil + vertical endplates)
  for (const side of [-1, 1]) {
    const strut = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.06, 0.36, 0.24)), trimMat);
    strut.position.set(side * 0.52, 0.96, -1.96);
    strut.rotation.x = 0.24;
    root.add(strut);

    const endplate = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.04, 0.24, 0.46)), trimMat);
    endplate.position.set(side * 0.96, 1.14, -2.04);
    root.add(endplate);
  }
  const wingBlade = new THREE.Mesh(trackG(new THREE.BoxGeometry(1.94, 0.055, 0.36)), paintMat);
  wingBlade.position.set(0, 1.15, -2.06);
  wingBlade.rotation.x = 0.14;
  wingBlade.castShadow = true;
  root.add(wingBlade);

  // 5. Slim razor LED headlights (front) & full-width LED tail light bar (rear)
  for (const side of [-1, 1]) {
    const hl = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.46, 0.055, 0.16)), headlightMat);
    hl.position.set(side * 0.62, 0.56, 2.16);
    hl.rotation.y = side * -0.22;
    hl.rotation.z = side * 0.11;
    root.add(hl);
  }
  const tailBar = new THREE.Mesh(trackG(new THREE.BoxGeometry(1.56, 0.065, 0.08)), tailLightMat);
  tailBar.position.set(0, 0.72, -2.29);
  root.add(tailBar);

  // 6. 4 detailed spinning multi-spoke alloy wheels (tire + dish rim + 5 spokes + caliper)
  const tireGeo = sharedWheelGeo ?? trackG(new THREE.CylinderGeometry(0.34, 0.34, 0.27, 18));
  if (!sharedWheelGeo) tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = trackG(new THREE.CylinderGeometry(0.24, 0.24, 0.28, 16));
  rimGeo.rotateZ(Math.PI / 2);
  const spokeGeo = trackG(new THREE.BoxGeometry(0.06, 0.42, 0.048));
  const caliperGeo = trackG(new THREE.BoxGeometry(0.11, 0.16, 0.11));

  const wheels: THREE.Object3D[] = [];
  const wheelCoords: Array<[number, number, number]> = [
    [0.92, 0.34, 1.38],
    [-0.92, 0.34, 1.38],
    [0.94, 0.34, -1.36],
    [-0.94, 0.34, -1.36],
  ];

  for (const [wx, wy, wz] of wheelCoords) {
    const hub = new THREE.Group();
    hub.position.set(wx, wy, wz);

    // Non-spinning red brake caliper tucked behind rim
    const caliper = new THREE.Mesh(caliperGeo, caliperMat);
    caliper.position.set(wx > 0 ? -0.05 : 0.05, 0.06, -0.14);
    hub.add(caliper);

    const spin = new THREE.Group();
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.castShadow = true;
    const rim = new THREE.Mesh(rimGeo, alloyMat);
    spin.add(tire, rim);

    const sideSign = wx > 0 ? 1 : -1;
    for (let s = 0; s < 5; s++) {
      const spoke = new THREE.Mesh(spokeGeo, alloyMat);
      spoke.position.x = sideSign * 0.12;
      spoke.rotation.x = (s / 5) * Math.PI * 2;
      spin.add(spoke);
    }

    hub.add(spin);
    root.add(hub);
    wheels.push(spin);
  }

  return {
    root,
    wheels,
    headlightMat,
    tailLightMat,
    paintMat,
    geometries,
    materials,
  };
}
