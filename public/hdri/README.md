# Custom HDRI Environment Drop-In

Drop any night or late-evening `.hdr` equirectangular file here (for example from [Poly Haven Night HDRIs](https://polyhaven.com/hdris/night), 1K or 2K recommended for fast web loading):

1. Place your file in this folder, e.g.:
   `public/hdri/my-night-sky.hdr`
2. Open `src/rendering/HdriEnvironment.ts` and change:
   ```ts
   export const CUSTOM_HDRI_PATH: string | null = '/hdri/my-night-sky.hdr';
   ```
3. Rebuild / redeploy — OpenRoads3D will automatically load your `.hdr` as both `scene.background` and `scene.environment` so the cars reflect your sky.

While `CUSTOM_HDRI_PATH` is `null` (or if the file is missing), OpenRoads3D automatically uses the built-in procedural late-evening/night HDRI so reflections work 100% offline.
