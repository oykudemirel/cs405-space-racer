# CS405 Project 2 — Space Racer
GitHub: https://github.com/oykudemirel/cs405-space-racer

## How to run
The game is built on the Week 9 race-game code and runs from a static local server with the bundled three.js r187 files in `vendor/` (no npm install, no internet needed).

1. Unzip the project and open a terminal **in the project folder** (the one that contains `index.html`).
2. Start a static server:
   ```
   python3 -m http.server 8405
   ```
3. Open **http://localhost:8405/** in a current **Chrome or Edge**.

ES modules do not load from `file://`, so opening `index.html` directly does not work.
The page uses WebGPU; where WebGPU is not available, three.js falls back to WebGL 2 automatically.
If Python is not installed, any static server works, e.g. `npx serve -l 8405`.

## Controls

**Start screen**
| Key | Action |
|-----|--------|
| Enter | Start: the intro camera flies in, then the game begins |

**Playing**
| Key | Action |
|-----|--------|
| W / S | Faster / slower (40–120 m/s; the ship never stops) |
| ← → ↑ ↓ | Steer left / right / up / down |
| Space | Fire the laser (hold for up to 5 shots per second) |
| C | Switch between the chase camera and the cockpit view (animated along a Bézier curve) |
| P | Pause / continue |
| G | God mode: freezes the game and gives you a free camera |
| R | Restart without reloading the page (also on the game-over and win screens) |

**God mode** (after pressing G)
| Key / mouse | Action |
|-------------|--------|
| Mouse drag | Look around |
| W A S D or arrows | Move forward / left / back / right |
| Q / E | Move down / up |
| Mouse wheel | Move forward / back |
| Shift (held) | Move faster |
| G | Fly back to the game camera along a Bézier curve, then resume |

**Goal:** reach the planet (enter the sphere of 1.5 × its radius) with at least one of your 3 lives left. Each asteroid destroyed by the laser scores 1 point. An asteroid that hits the ship costs one life; the ship is then invulnerable for 2 s (it blinks).


## Techniques
All code is in `main.js` unless stated otherwise.

| ID | Technique | Where in the code | Where it shows in the game |
|----|-----------|-------------------|----------------------------|
| T1 | UV-mapped colour textures in sRGB | `colourTexture()`; ship `hull` material (`shipColor`), `rockMat` (`rockColor`) | Metal plates on the ship, rock texture on the asteroids |
| T2 | Equirectangular planet with spherical mapping in object space, seam fixed | `sphUV()`, `wrapped()`; `planet.material.colorNode`; `planet.rotation.y` in `frame()` | The rotating planet; the texture turns with it, no seam line |
| T3 | Sky sphere | `dome` (`stars.jpg`), `depthWrite = false`, `renderOrder = -1`, moved to the camera in `frame()` | Stars and the Milky Way all around |
| T4 | Normal maps (linear) | `dataTexture()`; `normalMap: shipNormal`, `normalMap: rockNormal` | Rivets and plate edges on the ship, bumps on the asteroids |
| T5 | Mipmaps on distant textures | `TextureLoader` generates mipmaps; `wrapped()` chooses the level with `.grad(dFdx, dFdy)` | Planet and far asteroids without shimmering |
| T6 | Texture used for something other than colour | `roughnessMap: shipRough` (linear) | Shiny and matt plates on the ship |
| S1 | Ship scene graph, 4 levels, animated part | `ship → hull → wingL/R → engineL/R → flameL/R`; flame `scale.z` in `frame()` | The ship; flickering engine flames |
| S2a | Intro fly-in, piecewise Bézier, C1 at the joint | `startIntro()` (`B1 = 2J − A2`), `bezier()` | After Enter on the start screen |
| S2b | Chase camera: position and look-at along Bézier curves | `updateCamera()` → `makeCurve()` (P1 = P0 + v·T/3), `bezier()` | During play; lags when speeding up |
| S2c | Cockpit view, transition in the ship's frame | `flyLocal()`, C key in `gameLoop()` | Press C |
| S3 | Star light, PBR material, day/night boundary | `sun` (DirectionalLight, `STAR_DIR`), `Sun` mesh, `MeshStandardNodeMaterial` | The planet is half lit; the star glows |
| S4 | God mode: game clock stops, free camera, Bézier flight back | G key in `gameLoop()`, `rig.startFree()` (Week 9), `startReturn()`, state `'return'` | Press G, fly around, press G again |
| 3.3 | Multi-pass post-processing | `RenderPipeline`: speed blur, bloom of HDR emitters (star, flames, laser, explosions), vignette; my `hitFlash` red flash | Bloom everywhere; blur above 80 m/s; red flash on a hit |
| 3.3 | Instancing | `asteroids` (`InstancedMesh`), `setMatrixAt` in `updateAsteroids()`, per-instance colour `setColorAt` | 150 asteroids in one draw call |
| 3.3 | Environment mapping | `cubeRT`, `cubeCam` updated in `frame()` with the ship hidden; `canopy` with `envMap` | The mirror canopy reflects the star, the planet and asteroids |



## Reused code
The project started from the **Week 9 race-game code** (`race/`). 

| What | Source | How it was changed |
|---|---|---|
| `index.html` page structure, HUD/help elements, CSS | Week 9 `race/index.html` | Step menu replaced by one `<script type="module" src="main.js">`; added the `#overlay` screen and the Press Start 2P font |
| `vendor/` (three.js r187, WebGPU + TSL) | Week 9 bundle | Unchanged |
| `CameraRig` free-fly camera (`startFree`, `updateFree`, `turnFree`) in `lib.js` | Week 9 `lib.js` | Used only for God mode; removed the `y >= 0.3` ground clamp so the camera can move down in space |
| `main.js` starting point (renderer setup, scene, resize) | Week 9 `step10.js` | Track, driver, paintings and unused steps deleted |
| `colourTexture` / `dataTexture` helpers (sRGB vs linear, anisotropy) | Week 9 | Added a `repeat` parameter for the ship and rock textures |
| `wrapped()` seam fix and `sphUV()` spherical mapping | Week 9 | Used for the planet and the star (sun) |
| Sky dome (`depthWrite=false`, `renderOrder=-1`, follows the camera) | Week 9 | Star-field texture, radius 1500 |
| Post-processing pipeline (speed blur, bloom, vignette) | Week 9 STEP 9 | Bloom threshold raised from 0.92 to 1.5; speed blur driven by ship speed; added my own red `hitFlash` pass |
| `CubeCamera` + `CubeRenderTarget` environment map | Week 9 STEP 7 | Applied to the ship's canopy, the ship is hidden while the cube map renders |
| `gameLoop()` main loop (timing, key handling, HUD update) | Week 9 `run()` | Rewritten around the game state machine (start / intro / playing / paused / god / return / gameover / win) |

### Written by me (not adapted)
- Collision tests: sphere–sphere (ship vs asteroid) and ray/segment–sphere (laser bolt vs asteroid, `segmentHitsSphere`)
- Camera curves: `bezier()`, `makeCurve()` (C1 cubic Bézier), the chase camera, the two-segment intro flight, the cockpit - chase transitions in the ship's local frame, and the God-mode return flight
- Ship model and its scene graph, ship controls, asteroid field (`InstancedMesh`), laser, explosions, lives/score, win and game-over logic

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
Tool: **Claude (Anthropic, claude.ai chat)**, used for explanation, debugging and some non-logic text, as allowed by part 4 of the spec. 

| What I asked | What Claude gave | What I kept |
|---|---|---|
| A step-by-step roadmap for the project, starting from the Week 9 code | A phased plan (setup → scene → ship → asteroids → laser/states → camera → techniques → deliverables) | Followed the plan; did every step myself |
| Explanations of concepts while building (sRGB vs linear textures, mipmaps/anisotropy, spherical UVs and the seam fix, depth precision, scene graph, InstancedMesh, ray–sphere test, cubic Bézier and C1 continuity, local vs world frame, PMREM cost) | Explanations and where each one is used in Week 9 | Used them to write and understand my own code |
| Help cleaning `main.js` after copying Week 9 `step10.js` | A version of the file with the unused Week 9 parts (track, driver, paintings, step menu) deleted; deletions only, nothing new added | Kept it as my starting point |
| Debugging when something broke (e.g. undefined variables, `subScaledVector` not existing in r187, a misspelled texture file name giving black asteroids, game over restarting instead of showing the screen, intro not starting on Enter, planet hidden behind the sky dome, bloom whiting out the ship, screen being red after restarting) | The cause of each bug and what to change | Fixed the bugs myself in my code |
| Tuning values (camera far plane, planet size and rotation speed, bloom threshold, asteroid field range) | Suggested values and why | Kept some, changed others after testing |
| Text for the start / pause / game-over / win overlay screens (`updateScreen`) | The overlay HTML strings | Kept, with my own font and style |
| Where to find CC0 textures and a pixel font | Pointers to ambientCG and Press Start 2P (OFL) | Downloaded and chose the assets myself |