export type OriginShiftListener = (shiftX: number, shiftZ: number) => void;

/**
 * Floating origin manager keeping local render & Rapier physics coordinates
 * close to (0, y, 0) while tracking endless world positions in Float64.
 */
export class FloatingOrigin {
  public originX = 0;
  public originZ = 0;
  public recenterCount = 0;
  public readonly threshold: number;

  private readonly listeners: OriginShiftListener[] = [];

  constructor(threshold = 1024) {
    this.threshold = threshold;
  }

  onShift(listener: OriginShiftListener): () => void {
    this.listeners.push(listener);
    return () => {
      const idx = this.listeners.indexOf(listener);
      if (idx !== -1) this.listeners.splice(idx, 1);
    };
  }

  reset(worldX = 0, worldZ = 0): void {
    this.originX = worldX;
    this.originZ = worldZ;
    this.recenterCount = 0;
  }

  /**
   * Returns true if an atomic shift occurred.
   * Shift amount is snapped to integer meters for stable texel/grid alignment.
   */
  checkAndShift(localX: number, localZ: number): boolean {
    if (Math.abs(localX) <= this.threshold && Math.abs(localZ) <= this.threshold) {
      return false;
    }
    const shiftX = Math.trunc(localX);
    const shiftZ = Math.trunc(localZ);
    if (shiftX === 0 && shiftZ === 0) return false;

    this.originX += shiftX;
    this.originZ += shiftZ;
    this.recenterCount++;

    for (let i = 0; i < this.listeners.length; i++) {
      this.listeners[i](shiftX, shiftZ);
    }
    return true;
  }

  toWorldX(localX: number): number {
    return this.originX + localX;
  }

  toWorldZ(localZ: number): number {
    return this.originZ + localZ;
  }

  toLocalX(worldX: number): number {
    return worldX - this.originX;
  }

  toLocalZ(worldZ: number): number {
    return worldZ - this.originZ;
  }
}
