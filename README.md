# CS405 Project 2 — Space Racer
GitHub: https://github.com/oykudemirel/cs405-space-racer

## How to run
In this folder: `python3 -m http.server 8405`, then open http://localhost:8405/ in Chrome or Edge.

## Controls

## Techniques
| ID | Technique | File · function | Where it shows in the game |
|----|-----------|-----------------|----------------------------|

## Reused code
All reused code comes from the CS405 Week 9 race game (`race/` folder). 

| What | From (Week 9) | Where in my project | What I changed |
|------|---------------|--------------------|----------------|
| Project start | `race/steps/step10.js` | `main.js` | Removed the track, car, scenery, TV camera, cube camera and minimap |
| `colourTexture()` (sRGB, anisotropy, mipmaps) | `step10.js` | `main.js` | Nothing |
| `wrapped()` (seam fix with `dFdx`/`dFdy` + `.grad()`) | `step10.js` | `main.js` | Nothing; used for the sky, the planet and the star |
| `sphUV()` (spherical mapping) | `step10.js` | `main.js` | Nothing; applied to my planet in object space (T2) |
| Sky dome | `step10.js` | `main.js` | Star texture; `depthWrite = false`, `renderOrder = -1` so the far planet is not hidden |
| Post-processing (speed blur, bloom, vignette) | `step10.js` | `main.js` | Blur driven by the ship's speed (above 80 m/s) |
| `gameLoop()` | `run()` in `race/lib.js` | `main.js` | Removed autopilot and laps; new keys (W/S, arrows, R restart); new HUD (speed, distance to the planet) |
| `CameraRig` (chase camera, free camera on P) | `race/lib.js` | `lib.js`, used in `main.js` | Only the free camera (startFree / updateFree / turnFree) is still used, for God mode the chase camera is my own Bézier code (updateCamera)." |
| three.js r187 | `race/vendor/` | `vendor/` | Nothing |

## Assets
| File | Source | Licence |
|------|--------|---------|
| textures/stars.jpg  | Solar System Scope, solarsystemscope.com/textures | CC BY 4.0 |
| textures/planet.jpg | Solar System Scope, solarsystemscope.com/textures | CC BY 4.0 |
| textures/sun.jpg | Solar System Scope, solarsystemscope.com/textures | CC BY 4.0 |
| textures/ship_color.jpg  | ambientCG, MetalPlates001 (ambientcg.com) | CC0 1.0 |
| textures/ship_normal.jpg | ambientCG, MetalPlates001 (NormalGL)      | CC0 1.0 |
| textures/ship_rough.jpg  | ambientCG, MetalPlates001                 | CC0 1.0 |
| textures/rock_color.jpg  | ambientCG, Rock030 (ambientcg.com)            | CC0 1.0 |
| textures/rock_normal.jpg | ambientCG, Rock030 (NormalGL)                 | CC0 1.0 |
| fonts/PressStart2P-Regular.ttf | Google Fonts, Press Start 2P by CodeMan38 | SIL Open Font License 1.1 |

## AI use
| Tool | What I asked | What I kept |
|------|--------------|-------------|
| Claude | Project roadmap; step-by-step setup (copying the Week 9 files, git) | The plan and the setup steps; no game code |
| Claude | Removing the race-only parts of step10.js | The cleaned main.js (deletions only) |
| Claude | Debugging main.js (bad import path, undefined sx/sy, unused clamp results, leftover driver references) | The fixes |