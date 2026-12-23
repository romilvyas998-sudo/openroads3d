/**
 * Clamped fixed-timestep simulation loop with frame-time statistics.
 * Guarantees deterministic physics stability across 30Hz, 60Hz, and 144Hz displays.
 */
export class FixedTimestepLoop {
  public readonly fixedDt: number;
  public maxFrameDt: number;
  public maxSubsteps: number;
  public targetFpsCap = 0; // 0 = uncapped (display vsync)

  private rafId = 0;
  private running = false;
  private paused = false;
  private lastTime = 0;
  private lastRenderTime = 0;
  private accumulator = 0;

  private readonly frameHistory = new Float32Array(120);
  private frameCursor = 0;
  private frameFilled = false;
  private lastFrameMs = 16.67;

  private readonly onFixedUpdate: (dt: number) => void;
  private readonly onRender: (alpha: number, frameDt: number) => void;
  private readonly sortedScratch = new Float32Array(120);

  constructor(
    fixedDt: number,
    onFixedUpdate: (dt: number) => void,
    onRender: (alpha: number, frameDt: number) => void,
    maxSubsteps = 4,
    maxFrameDt = 0.05,
  ) {
    this.fixedDt = fixedDt;
    this.onFixedUpdate = onFixedUpdate;
    this.onRender = onRender;
    this.maxSubsteps = maxSubsteps;
    this.maxFrameDt = maxFrameDt;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    const now = performance.now();
    this.lastTime = now;
    this.lastRenderTime = now;
    this.accumulator = 0;
    this.rafId = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (!paused) {
      const now = performance.now();
      this.lastTime = now;
      this.lastRenderTime = now;
      this.accumulator = 0;
    }
  }

  isPaused(): boolean {
    return this.paused;
  }

  private readonly tick = (now: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.tick);

    if (this.targetFpsCap > 0) {
      const minInterval = 1000 / this.targetFpsCap;
      if (now - this.lastRenderTime < minInterval - 1.5) {
        return;
      }
    }

    const rawMs = now - this.lastTime;
    this.lastTime = now;
    this.lastRenderTime = now;

    if (rawMs > 0 && rawMs < 500) {
      this.lastFrameMs = rawMs;
      this.frameHistory[this.frameCursor] = rawMs;
      this.frameCursor = (this.frameCursor + 1) % this.frameHistory.length;
      if (this.frameCursor === 0) this.frameFilled = true;
    }

    const frameDt = Math.min(Math.max(rawMs * 0.001, 0), this.maxFrameDt);

    if (!this.paused) {
      this.accumulator += frameDt;
      let steps = 0;
      while (this.accumulator >= this.fixedDt && steps < this.maxSubsteps) {
        this.onFixedUpdate(this.fixedDt);
        this.accumulator -= this.fixedDt;
        steps++;
      }
      if (steps === this.maxSubsteps) {
        this.accumulator = 0;
      }
    }

    const alpha = this.paused ? 1 : this.accumulator / this.fixedDt;
    this.onRender(alpha, frameDt);
  };

  getFrameStats(): { fps: number; frameMs: number; avgMs: number; p95Ms: number } {
    const count = this.frameFilled ? this.frameHistory.length : this.frameCursor;
    if (count === 0) {
      return { fps: 60, frameMs: 16.67, avgMs: 16.67, p95Ms: 16.67 };
    }
    let sum = 0;
    for (let i = 0; i < count; i++) {
      const v = this.frameHistory[i];
      sum += v;
      this.sortedScratch[i] = v;
    }
    const view = this.sortedScratch.subarray(0, count);
    view.sort();
    const avgMs = sum / count;
    const p95Idx = Math.min(count - 1, Math.floor(count * 0.95));
    const p95Ms = view[p95Idx];
    return {
      fps: avgMs > 0 ? Math.min(240, 1000 / avgMs) : 0,
      frameMs: this.lastFrameMs,
      avgMs,
      p95Ms,
    };
  }
}
