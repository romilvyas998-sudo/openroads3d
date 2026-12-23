import { describe, expect, it } from 'vitest';
import { ObjectPool } from '@/core/ObjectPool';
import { detectCompressedTextureFormats } from '@/rendering/TextureCompression';

describe('Phase 9: ObjectPool & Texture Compression Probe', () => {
  it('reuses pooled objects instead of allocating repeatedly', () => {
    const pool = new ObjectPool<{ v: number }>(
      () => ({ v: 0 }),
      (o) => {
        o.v = 0;
      },
      2,
    );
    expect(pool.createdCount).toBe(2);
    expect(pool.available).toBe(2);

    const a = pool.acquire();
    a.v = 99;
    pool.release(a);
    const b = pool.acquire();
    expect(b.v).toBe(0);
    expect(pool.reusedCount).toBeGreaterThanOrEqual(2);
    expect(pool.createdCount).toBe(2);
  });

  it('safely probes WebGL compressed texture extensions with null/mock contexts', () => {
    const none = detectCompressedTextureFormats(null);
    expect(none.preferredFormat).toBe('rgba8-procedural');
    expect(none.supportedList).toEqual([]);

    const mockGl = {
      getExtension: (name: string) => (name === 'WEBGL_compressed_texture_astc' ? {} : null),
    } as unknown as WebGL2RenderingContext;
    const astc = detectCompressedTextureFormats(mockGl);
    expect(astc.astc).toBe(true);
    expect(astc.preferredFormat).toBe('astc');
    expect(astc.supportedList).toContain('ASTC');
  });
});
