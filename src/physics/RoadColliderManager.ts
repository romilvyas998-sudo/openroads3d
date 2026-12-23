import type RAPIER from '@dimforge/rapier3d-compat';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { RoadSplineGenerator } from '@/world/road/RoadSplineGenerator';
import { generateChunkPropPlacements, type TerrainSampler } from '@/world/terrain/TerrainSampler';
import type { PhysicsWorld } from './PhysicsWorld';

interface ColliderChunk {
  index: number;
  startS: number;
  endS: number;
  body: RAPIER.RigidBody;
  colliders: RAPIER.Collider[];
}

/**
 * Maintains a sliding window of welded Rapier trimesh colliders along the active road corridor
 * plus a wide shoulder/terrain apron so suspension never hits seams or falls through the world.
 */
export class RoadColliderManager {
  private readonly physics: PhysicsWorld;
  private readonly origin: FloatingOrigin;
  private spline: RoadSplineGenerator;
  private terrain: TerrainSampler;

  private readonly chunkLenM = 80;
  private readonly chunksBehind = 2; // 160m behind
  private readonly chunksAhead = 4; // 320m ahead
  private readonly stepM = 4; // exact match with RoadSplineGenerator step

  private readonly chunks = new Map<number, ColliderChunk>();
  private lastCenterChunk = -999999;

  constructor(
    physics: PhysicsWorld,
    origin: FloatingOrigin,
    spline: RoadSplineGenerator,
    terrain: TerrainSampler,
  ) {
    this.physics = physics;
    this.origin = origin;
    this.spline = spline;
    this.terrain = terrain;
  }

  public setWorld(spline: RoadSplineGenerator, terrain: TerrainSampler): void {
    this.clear();
    this.spline = spline;
    this.terrain = terrain;
    this.lastCenterChunk = -999999;
  }

  public update(playerS: number): void {
    const center = Math.floor(Math.max(0, playerS) / this.chunkLenM);
    if (center === this.lastCenterChunk && this.chunks.size > 0) return;
    this.lastCenterChunk = center;

    const minChunk = Math.max(0, center - this.chunksBehind);
    const maxChunk = center + this.chunksAhead;

    // Ensure spline generated past collider window
    this.spline.ensureGeneratedTo((maxChunk + 2) * this.chunkLenM);

    // Remove out-of-window chunks
    for (const [idx, chunk] of this.chunks) {
      if (idx < minChunk || idx > maxChunk) {
        this.disposeChunk(chunk);
        this.chunks.delete(idx);
      }
    }

    // Create missing chunks
    for (let idx = minChunk; idx <= maxChunk; idx++) {
      if (!this.chunks.has(idx)) {
        this.chunks.set(idx, this.buildChunk(idx));
      }
    }
  }

  private buildChunk(index: number): ColliderChunk {
    const startS = index * this.chunkLenM;
    const endS = startS + this.chunkLenM;
    const rows = Math.floor(this.chunkLenM / this.stepM) + 1;

    // Cross-section offsets: wide off-road recovery + shoulder + exact paved road surface
    // Outer points query actual TerrainSampler so wheels smoothly transition off-road!
    const offsets = [-32, -18, -10.5, -6.5, -4.3, 0, 4.3, 6.5, 10.5, 18, 32];
    const cols = offsets.length;

    const vertices = new Float32Array(rows * cols * 3);
    const indices = new Uint32Array((rows - 1) * (cols - 1) * 6);

    const anchorSample = this.spline.sampleAtS(startS);
    const anchorLocalX = this.origin.toLocalX(anchorSample.x);
    const anchorLocalZ = this.origin.toLocalZ(anchorSample.z);

    let vi = 0;
    for (let r = 0; r < rows; r++) {
      const s = startS + r * this.stepM;
      const sample = this.spline.sampleAtS(s);
      const halfRoad = sample.width * 0.5;
      const shoulderOuter = halfRoad + sample.shoulderWidth;
      const tanBank = Math.tan(sample.bank);

      for (let c = 0; c < cols; c++) {
        const lat = offsets[c];
        const wx = sample.x + sample.rx * lat;
        const wz = sample.z + sample.rz * lat;
        let wy: number;

        if (Math.abs(lat) <= shoulderOuter + 0.1) {
          // Exact analytical road surface matches visual ribbon vertex heights
          wy = sample.y + lat * tanBank;
        } else {
          wy = this.terrain.sample(wx, wz).height + 0.05;
        }

        // Vertices stored relative to chunk anchor body position for Float32 precision!
        vertices[vi++] = wx - anchorSample.x;
        vertices[vi++] = wy - anchorSample.y;
        vertices[vi++] = wz - anchorSample.z;
      }
    }

    let ii = 0;
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = r * cols + c;
        const b = a + 1;
        const d = a + cols;
        const e = d + 1;
        // Upward-facing CCW winding (+Y normal)
        indices[ii++] = a;
        indices[ii++] = b;
        indices[ii++] = d;

        indices[ii++] = b;
        indices[ii++] = e;
        indices[ii++] = d;
      }
    }

    const bodyDesc = this.physics.RAPIER.RigidBodyDesc.fixed().setTranslation(
      anchorLocalX,
      anchorSample.y,
      anchorLocalZ,
    );
    const body = this.physics.world.createRigidBody(bodyDesc);

    const colDesc = this.physics.RAPIER.ColliderDesc.trimesh(vertices, indices)
      .setFriction(0.9)
      .setRestitution(0.0);
    const colliders: RAPIER.Collider[] = [this.physics.world.createCollider(colDesc, body)];

    // Add gentle outer guardrail walls where biome uses guardrails so players don't plummet endlessly
    if (this.spline.biome.hasGuardrails) {
      this.addGuardrailWall(body, anchorSample.x, anchorSample.y, anchorSample.z, startS, endS, -1, colliders);
      this.addGuardrailWall(body, anchorSample.x, anchorSample.y, anchorSample.z, startS, endS, 1, colliders);
    }

    // Add solid landmark/building colliders inside the active chunk footprint so characters cannot walk through walls
    const b = this.spline.biome;
    if (b.landmarkDensity > 0) {
      const midSample = this.spline.sampleAtS((startS + endS) * 0.5);
      const cellX = Math.floor(midSample.x / 220) * 220;
      const cellZ = Math.floor(midSample.z / 220) * 220;
      const roadClear = b.roadWidth * 0.5 + b.shoulderWidth + 4.8;
      const lmTarget = b.landmarkKind === 'skyscraper' ? Math.floor(9 * b.landmarkDensity) : Math.floor(2 * b.landmarkDensity);
      const lmClear = b.landmarkKind === 'skyscraper' ? b.roadWidth * 0.5 + b.shoulderWidth + 14 : roadClear + 14;
      const placements = generateChunkPropPlacements(
        this.terrain,
        cellX,
        cellZ,
        220,
        lmTarget,
        509,
        lmClear,
        9999,
        b.snowLine + 40,
      );
      for (let i = 0; i < placements.length; i++) {
        const p = placements[i];
        const wx = cellX + p.x;
        const wz = cellZ + p.z;
        const hx = b.landmarkKind === 'skyscraper' ? (14 + p.scale * 12) * 0.5 : b.landmarkKind === 'chalet' ? 4.4 : 3.0;
        const hz = b.landmarkKind === 'skyscraper' ? (14 + ((i * 7) % 10) * 1.4) * 0.5 : b.landmarkKind === 'chalet' ? 3.4 : 3.0;
        const hy = b.landmarkKind === 'skyscraper' ? (26 + p.scale * 48 + (i % 3) * 18) * 0.5 : 8.0;
        const desc = this.physics.RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(
          wx - anchorSample.x,
          p.y + hy - anchorSample.y - 0.5,
          wz - anchorSample.z,
        );
        colliders.push(this.physics.world.createCollider(desc, body));
      }
    }

    return { index, startS, endS, body, colliders };
  }

  private addGuardrailWall(
    body: RAPIER.RigidBody,
    ax: number,
    ay: number,
    az: number,
    startS: number,
    endS: number,
    side: -1 | 1,
    colliders: RAPIER.Collider[],
  ): void {
    const segStep = 16;
    const rows = Math.floor((endS - startS) / segStep) + 1;
    const railOffset = (this.spline.biome.roadWidth * 0.5 + this.spline.biome.shoulderWidth + 0.45) * side;
    const verts = new Float32Array(rows * 2 * 3);
    const inds = new Uint32Array((rows - 1) * 6);

    let vi = 0;
    for (let i = 0; i < rows; i++) {
      const s = startS + i * segStep;
      const p = this.spline.sampleAtS(s);
      const wx = p.x + p.rx * railOffset;
      const wz = p.z + p.rz * railOffset;
      const wy = p.y + railOffset * Math.tan(p.bank);

      // bottom
      verts[vi++] = wx - ax;
      verts[vi++] = wy - ay - 0.1;
      verts[vi++] = wz - az;
      // top
      verts[vi++] = wx - ax;
      verts[vi++] = wy - ay + 1.05;
      verts[vi++] = wz - az;
    }

    let ii = 0;
    for (let i = 0; i < rows - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      if (side > 0) {
        inds[ii++] = a;
        inds[ii++] = b;
        inds[ii++] = c;
        inds[ii++] = b;
        inds[ii++] = d;
        inds[ii++] = c;
      } else {
        inds[ii++] = a;
        inds[ii++] = c;
        inds[ii++] = b;
        inds[ii++] = b;
        inds[ii++] = c;
        inds[ii++] = d;
      }
    }

    const colDesc = this.physics.RAPIER.ColliderDesc.trimesh(verts, inds)
      .setFriction(0.18)
      .setRestitution(0.15);
    colliders.push(this.physics.world.createCollider(colDesc, body));
  }

  private disposeChunk(chunk: ColliderChunk): void {
    this.physics.world.removeRigidBody(chunk.body);
  }

  public getActiveColliderCount(): number {
    let total = 0;
    for (const c of this.chunks.values()) {
      total += c.colliders.length;
    }
    return total;
  }

  public clear(): void {
    for (const chunk of this.chunks.values()) {
      this.disposeChunk(chunk);
    }
    this.chunks.clear();
    this.lastCenterChunk = -999999;
  }
}
