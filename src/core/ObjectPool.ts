/**
 * Generic lightweight zero-GC Object Pool for reusing matrices, vectors, or temporary descriptors
 * during chunk streaming, particle bursts, and simulation steps.
 */
export class ObjectPool<T> {
  private readonly factory: () => T;
  private readonly resetFn?: (item: T) => void;
  private readonly pool: T[] = [];
  public createdCount = 0;
  public reusedCount = 0;

  constructor(factory: () => T, resetFn?: (item: T) => void, initialCapacity = 0) {
    this.factory = factory;
    this.resetFn = resetFn;
    for (let i = 0; i < initialCapacity; i++) {
      this.pool.push(factory());
      this.createdCount++;
    }
  }

  public acquire(): T {
    if (this.pool.length > 0) {
      this.reusedCount++;
      const item = this.pool.pop()!;
      if (this.resetFn) this.resetFn(item);
      return item;
    }
    this.createdCount++;
    return this.factory();
  }

  public release(item: T): void {
    this.pool.push(item);
  }

  public get available(): number {
    return this.pool.length;
  }

  public clear(): void {
    this.pool.length = 0;
  }
}
