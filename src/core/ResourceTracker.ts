export interface Disposable {
  dispose(): void;
}

/** Tracks GPU resources to prevent memory leaks during endless streaming. */
export class ResourceTracker {
  private readonly items = new Set<Disposable>();

  track<T extends Disposable>(resource: T): T {
    this.items.add(resource);
    return resource;
  }

  untrack(resource: Disposable): void {
    this.items.delete(resource);
  }

  disposeOne(resource: Disposable): void {
    if (this.items.delete(resource)) {
      resource.dispose();
    }
  }

  disposeAll(): void {
    for (const item of this.items) {
      item.dispose();
    }
    this.items.clear();
  }

  get count(): number {
    return this.items.size;
  }
}
