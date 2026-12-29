# Custom HDRI Environment Drop-In

OpenRoads3D currently loads **`/hdri/aarfontein_night_2k.hdr`** (Poly Haven *Aarfontein Night*, 2K `.hdr`, CC0) as both `scene.background` and `scene.environment`.

To swap in your own `.hdr` or `.exr` sky:
1. Drop your file into this folder (e.g. `public/hdri/my-night-sky.hdr` or `.exr` — 1K or 2K recommended for fast web & mobile loading).
2. Update `CUSTOM_HDRI_PATH` in `src/rendering/HdriEnvironment.ts`:
   ```ts
   export const CUSTOM_HDRI_PATH: string | null = '/hdri/my-night-sky.hdr';
   ```
   (`EXRLoader` is automatically selected for `.exr` files; `RGBELoader` for `.hdr`.)
3. Rebuild / redeploy. If set to `null` or missing, OpenRoads3D falls back to the built-in procedural late-evening/night HDRI automatically.
