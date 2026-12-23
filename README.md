# OpenRoads3D

An original, offline-capable endless 3D driving simulator inspired by the meditative flow-state gameplay of *Slow Roads*.

## Tech Stack
- **TypeScript** (strict mode)
- **Three.js** (WebGL 2 baseline, ready for future WebGPU expansion)
- **Rapier 3D** (`@dimforge/rapier3d-compat` WASM physics)
- **Vite** + **vite-plugin-pwa** (installable offline Progressive Web App)
- **Vitest** (unit & headless Rapier physics tests)

## Features
- **Endless Road-First Procedural World** with deterministic seeds and `Float64` Floating Origin recentering (zero jitter even after hundreds of kilometers).
- **5 Original Biomes**: *Alpine Pass*, *Coastal Cliffside*, *Autumn Highlands*, *Red Rock Canyon*, and *Snowy Tundra*.
- **Rapier 3D Vehicle Physics**: Custom 4-wheel raycast suspension, anti-roll bars, Pacejka-like grip saturation, ABS/TC assists, automatic/manual 6-speed gearbox, handbrake drifting, surface grip transitions (asphalt, wet asphalt, gravel, grass, snow).
- **Veloce GT-S Launch Vehicle**: Clearcoated metallic coupe with articulated wheels, calipers, reactive brake/reverse/headlight beams, simplified cockpit dash + rotating wheel, and contact shadow grounding.
- **Atmosphere & Weather**: Rayleigh/Mie sky dome, stars at night, procedural clouds, throttled PMREM reflections, texel-snapped directional shadows, Clear / Cloudy / Fog / Rain / Snow weather FX, wet-road roughness sheen, dynamic time-of-day.
- **Procedural Web Audio**: Zero external audio files — RPM-mapped engine harmonics, wind rush, tire/gravel scrub, rain ambience, suspension bumps, and dual-tone horn.
- **Controls**:
  - **PC**: `WASD` / Arrows, `Space` handbrake, `F` autodrive, `C` camera cycle (`Chase`, `Hood`, `Bumper`, `Cockpit`, `Orbit`), `L` headlights, `H` horn, `Q`/`E` manual shift, `R` reset to road, `M` mute, `Esc`/`P` settings drawer, Mouse drag orbit, Gamepad API support.
  - **Android**: Selectable Touch Buttons, Virtual Steering Wheel, or Gyroscope/Tilt steering with calibration + progressive analog gas/brake pads + safe-area inset styling + Wake Lock API.
- **Quality System**: `Auto`, `Ultra-Low`, `Low`, `Medium`, `High`, `Ultra` + hysteresis-driven Dynamic Resolution Scaler + 30 FPS Battery Saver cap + Debug performance overlay.

## Scripts
```bash
npm install
npm run dev        # Start dev server
npm run typecheck  # Strict TypeScript check
npm test           # Run unit & headless Rapier physics tests
npm run build      # Typecheck + production bundle + PWA service worker
npm run preview    # Preview built PWA locally
```

## URL Parameters
- `?seed=42073` — Load a specific world seed
- `?biome=coastal` — Start in `alpine` | `coastal` | `autumn` | `canyon` | `snowy`
- `?tier=low` — Force quality tier (`auto`, `ultra-low`, `low`, `medium`, `high`, `ultra`)
- `?debug=1` — Open with performance overlay visible
