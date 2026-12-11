// CS405 · Week 9 · "CS405 Grand Prix" — the parts of the game that are NOT the topic of the lecture:
// the track curve, the car's shape, the scenery, the driver (autopilot + keyboard), the cameras,
// the game loop and HUD, and the 2D-canvas pictures used as textures.
// The step files (steps/stepNN.js) contain the graphics we study; the slides show these
// functions in tabs next to the step that first uses them.
import * as THREE from 'three/webgpu';

// ======== the sun
// Elevation 38° above the horizon, azimuth chosen so that the sun is behind-left of a car on the
// main straight: shadows (Thursday) then fall forward-right, where the chase camera sees them.
const EL = 38 * Math.PI / 180;                       // elevation, radians
const AZ = Math.atan2(-0.83, -0.55);                 // azimuth = atan2(z, x) of the direction, −123.5°
export const SUN_DIR = new THREE.Vector3(
  Math.cos(EL) * Math.cos(AZ),                       // x: horizontal part · cos(azimuth)
  Math.sin(EL),                                      // y: height above the horizon
  Math.cos(EL) * Math.sin(AZ)                        // z: horizontal part · sin(azimuth)
).normalize();                                       // a unit vector pointing TOWARDS the sun

// small deterministic random numbers ("mulberry32"): the same scenery on every run and laptop
function rng(seed) {
  let s = seed >>> 0;                                // >>> 0 keeps it an unsigned 32-bit integer
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);            // integer multiply and bit mixing
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;    // → a number in [0, 1)
  };
}

// ======== the track
// A closed centripetal Catmull–Rom curve (Week 6) through 15 points on the ground (x, z), in metres.
const CONTROL = [[-100, 0], [-40, 0], [90, 0], [150, -12], [178, -60], [160, -112], [110, -128], [70, -110],
                 [30, -128], [-10, -175], [-80, -190], [-150, -165], [-195, -110], [-195, -40], [-160, 0]];
export function makeTrack() {
  const points = CONTROL.map(([x, z]) => new THREE.Vector3(x, 0, z));
  const curve = new THREE.CatmullRomCurve3(points, true, 'centripetal');   // true = closed loop
  const length = curve.getLength();                  // 976 m
  const N = 1600;                                    // samples: one every 976 / 1600 = 0.61 m
  const P = [], T = [], R = [], K = [];              // position, tangent, right vector, curvature
  for (let i = 0; i < N; i++) {
    const u = i / N;                                 // u in [0, 1) by ARC LENGTH (getPointAt, not getPoint)
    P.push(curve.getPointAt(u));
    const t = curve.getTangentAt(u).setY(0).normalize();   // driving direction, kept horizontal
    T.push(t);
    R.push(new THREE.Vector3(-t.z, 0, t.x));         // right = t × up, also horizontal
  }
  // signed curvature κ = dθ/ds from the tangents 3 samples before and after (> 0 turning right)
  for (let i = 0; i < N; i++) {
    const a = T[(i - 3 + N) % N], b = T[(i + 3) % N];   // % N wraps around the closed loop
    const sinAngle = a.x * b.z - a.z * b.x;          // the y part of a × b (sign = turning direction)
    K.push(Math.asin(Math.max(-1, Math.min(1, sinAngle))) / (6 * length / N));
  }
  // the track at any distance s (metres), interpolated between the two nearest samples
  const at = s => {
    const f = ((s / length) % 1 + 1) % 1 * N;        // s → fractional sample index, wrapped into [0, N)
    const i = Math.floor(f) % N, j = (i + 1) % N, w = f - Math.floor(f);
    return {
      p: P[i].clone().lerp(P[j], w),                 // position
      t: T[i].clone().lerp(T[j], w).normalize(),     // tangent
      r: R[i].clone().lerp(R[j], w).normalize(),     // right vector
      k: K[i] * (1 - w) + K[j] * w,                  // curvature
      i,                                             // the sample index
    };
  };

  // A strip of triangles from offset a to offset b (metres; + = right of the driving direction).
  // u runs 0 → 1 across the strip; v = (distance along the track) / vTile, so a texture with
  // RepeatWrapping repeats every vTile metres. keep(i) can drop samples (kerbs only in bends).
  function ribbon(a, b, vTile, y = 0.02, keep = () => true) {
    const pos = [], uv = [], idx = [];
    let prev = -1;                                   // index of the previous pair of vertices
    for (let i = 0; i <= N; i++) {                   // i = N repeats sample 0: the strip closes
      const k = i % N, s = i / N * length;
      if (!keep(k)) { prev = -1; continue; }         // a gap: do not connect across it
      const pa = P[k].clone().addScaledVector(R[k], a);   // vertex A: offset a from the centre line
      const pb = P[k].clone().addScaledVector(R[k], b);   // vertex B: offset b
      const n = pos.length / 3;                      // index of A in the vertex array
      pos.push(pa.x, y, pa.z, pb.x, y, pb.z);
      uv.push(0, s / vTile, 1, s / vTile);
      if (prev >= 0) idx.push(prev, prev + 1, n,     // triangles (A, B, A′) and (B, B′, A′):
                              prev + 1, n + 1, n);   // counter-clockwise from above → normals up
      prev = n;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    const normals = pos.map((_, j) => j % 3 === 1 ? 1 : 0);   // (0, 1, 0) for every vertex: flat
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    g.setIndex(idx);
    return g;
  }
  // "in a bend": the largest |κ| within ±25 samples (±15 m) is more than 1/90 m (radius < 90 m)
  const bend = i => {
    let m = 0;
    for (let d = -25; d <= 25; d += 5) m = Math.max(m, Math.abs(K[(i + d + N) % N]));
    return m > 1 / 90;
  };
  // red-white kerbs: 1.3 m wide strips just outside the 12 m road, only in bends, 1 cm above it
  const kerbs = side => ribbon(side > 0 ? 6 : -7.3, side > 0 ? 7.3 : -6, 2.4, 0.03, bend);
  // the sample nearest to a point; with a hint, search only ±60 samples around it (fast)
  function nearest(p, hint = -1) {
    let best = 0, bd = Infinity;
    const [from, to] = hint < 0 ? [0, N] : [hint - 60, hint + 60];
    for (let j = from; j < to; j++) {
      const k = (j + N) % N, d = P[k].distanceToSquared(p);
      if (d < bd) { bd = d; best = k; }
    }
    return { i: best, s: best / N * length, d: Math.sqrt(bd) };   // index, distance along, distance away
  }
  return { curve, length, N, P, T, R, K, at, ribbon, kerbs, nearest, bend };
}

// ======== the car: a scene graph (Weeks 3–4)
// Local frame: +z forward, y up, +x to the driver's left. Metres. About 5.2 m long, 2 m wide.
export function makeCar() {
  const root = new THREE.Group();                    // the car; moving it moves every part
  root.name = 'car';
  const flat = c => new THREE.MeshStandardNodeMaterial({ color: c, roughness: 0.6 });
  const paintMat = flat(0x1d4f91), carbon = flat(0x18181a), dark = flat(0x050506);
  const paint = [];                                  // the painted parts (setPaint changes them all)
  const parts = {};                                  // named parts, for anyone who needs one
  // a box of size w × h × l (x, y, z) centred at (x, y, z) in the car's frame
  const box = (w, h, l, x, y, z, material, name) => {
    const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), material);
    o.position.set(x, y, z);
    root.add(o);                                     // a child of the car
    if (name) parts[name] = o;
    if (material === paintMat) paint.push(o);
    return o;
  };
  box(1.40, 0.08, 4.30, 0, 0.12, 0, carbon, 'floor');
  // the nose: a cone (cylinder with different end radii), turned to point forward, flattened
  const nose = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.30, 2.3, 12), paintMat);
  nose.rotation.x = Math.PI / 2;                     // its axis y → z
  nose.scale.set(1, 1, 0.62);                        // flatter than round
  nose.position.set(0, 0.34, 1.45);
  root.add(nose); paint.push(nose); parts.nose = nose;
  box(0.78, 0.48, 1.70, 0, 0.42, 0.05, paintMat, 'tub');      // the driver's survival cell
  box(0.46, 0.42, 1.60, 0.62, 0.34, -0.35, paintMat, 'podL'); // sidepods
  box(0.46, 0.42, 1.60, -0.62, 0.34, -0.35, paintMat, 'podR');
  box(0.62, 0.55, 1.50, 0, 0.50, -1.15, paintMat, 'engine');  // engine cover
  box(0.04, 0.32, 1.10, 0, 0.88, -1.30, paintMat, 'fin');     // shark fin
  box(0.50, 0.06, 0.70, 0, 0.67, 0.10, dark, 'cockpit');      // the opening
  box(1.95, 0.05, 0.46, 0, 0.11, 2.55, carbon, 'frontWing');
  box(0.04, 0.24, 0.55, 0.96, 0.20, 2.52, paintMat);          // front wing end plates
  box(0.04, 0.24, 0.55, -0.96, 0.20, 2.52, paintMat);
  box(1.08, 0.05, 0.40, 0, 0.98, -2.20, carbon, 'rearWing');  // rear wing: two elements
  box(1.08, 0.04, 0.22, 0, 1.08, -2.32, carbon);
  box(0.05, 0.62, 0.62, 0.55, 0.78, -2.22, paintMat);         // rear wing end plates
  box(0.05, 0.62, 0.62, -0.55, 0.78, -2.22, paintMat);
  box(0.08, 0.50, 0.10, 0, 0.72, -2.00, carbon);              // rear wing pillar
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.17, 48, 24), flat(0xf2f2f2));
  helmet.position.set(0, 0.80, 0.02);                // its picture's visor (u = 0.75 = local +z) faces forward
  root.add(helmet); parts.helmet = helmet;
  // wheels: car → steer (front: turns about y) → spin (turns about x) → tyre + two hub discs
  const wheels = [];
  const wheel = (x, z, r, w, front) => {
    const steer = new THREE.Group();
    steer.position.set(x, r, z);                     // the axle is r above the ground
    root.add(steer);
    const spin = new THREE.Group();
    steer.add(spin);
    // the tyre: an OPEN cylinder (no end caps) of radius r and width w
    const tyre = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 48, 1, true), flat(0x151515));
    tyre.rotation.z = Math.PI / 2;                   // CylinderGeometry's axis is y; turn it to x
    spin.add(tyre);
    const hubs = [];
    for (const side of [1, -1]) {                    // a disc on each side closes the wheel
      const hub = new THREE.Mesh(new THREE.CircleGeometry(r, 48), flat(0x2a2a2c));
      hub.position.x = side * w / 2;
      hub.rotation.y = side * Math.PI / 2;           // face outwards (CircleGeometry faces +z)
      spin.add(hub); hubs.push(hub);
    }
    wheels.push({ steer, spin, tyre, hubs, r, front });
  };
  wheel(0.86, 1.78, 0.36, 0.32, true);               // front left, front right
  wheel(-0.86, 1.78, 0.36, 0.32, true);
  wheel(0.83, -1.55, 0.37, 0.42, false);             // rear: wider tyres
  wheel(-0.83, -1.55, 0.37, 0.42, false);
  root.traverse(o => { if (o.isMesh) o.castShadow = true; });   // used from Thursday on
  return {
    root, paint, parts, wheels, helmet,
    setPaint(m) { paint.forEach(o => o.material = m); },        // one material on every painted part
    setTyres(m) { wheels.forEach(w => w.tyre.material = m); },
    setHubs(m) { wheels.forEach(w => w.hubs.forEach(h => h.material = m)); },
  };
}

// ======== where the scenery goes (positions only)
export function makeScenery(track) {
  const R = rng(405);                                // fixed seed: the same trees every time
  const out = { trees: [], boards: [], stacks: [] };
  // true if p is at least m metres from every 4th track sample
  const far = (p, m) => {
    for (let k = 0; k < track.N; k += 4) if (track.P[k].distanceToSquared(p) < m * m) return false;
    return true;
  };
  // up to 140 trees in a 640 m × 520 m area, not on or near the track, not on the grandstand
  for (let n = 0; n < 2000 && out.trees.length < 140; n++) {
    const p = new THREE.Vector3((R() - 0.5) * 640, 0, -95 + (R() - 0.5) * 520);
    if (p.x > -60 && p.x < 40 && p.z > 8 && p.z < 46) continue;
    if (far(p, 17)) out.trees.push({ p, h: 7 + R() * 7, r: 2.4 + R() * 1.8 });   // height, crown radius
  }
  // billboards: 15 m outside the track, turned 45° towards the oncoming cars
  const boardAt = (s, side, key) => {
    const a = track.at(s);
    const p = a.p.clone().addScaledVector(a.r, side * 15);
    const facing = a.r.clone().multiplyScalar(-side).sub(a.t);  // towards the track and backwards
    out.boards.push({ p, face: Math.atan2(facing.x, facing.z), key });   // rotation.y that turns +z to it
  };
  ['mehtap', 'elmali', 'lehimci', 'kabatas', 'moda', 'karaca', 'kavunlu', 'yildiz']
    .forEach((k, i) => boardAt(30 + i * track.length / 8, i % 2 ? 1 : -1, k));   // evenly spaced, alternate sides
  // tyre stacks on the outside of every bend, every 3rd sample (≈ 1.8 m apart)
  for (let i = 0; i < track.N; i += 3) {
    if (!track.bend(i)) continue;
    const side = track.K[i] > 0 ? -1 : 1;            // turning right → the outside is on the left
    const p = track.P[i].clone().addScaledVector(track.R[i], side * 10.5);
    if (far(p, 9.5)) out.stacks.push({ p, n: (i / 3) | 0 });   // n alternates the colours
  }
  out.grandstand = { p: new THREE.Vector3(-20, 0, 26), len: 70 };   // right of the main straight
  out.screen = { p: new THREE.Vector3(-20, 15.5, 22.6), w: 14, h: 7.875 };   // 16:9 screen above it
  out.globe = { p: new THREE.Vector3(40, 0, 20) };
  out.trophy = { p: new THREE.Vector3(48, 0, 16) };
  out.gantry = { s: 0 };                             // start / finish: 6 m after s = 0
  out.tvCam = new THREE.Vector3(60, 24, 60);         // a camera tower, 24 m high
  return out;
}

// ======== the driver
// Moves the car: an autopilot that follows the centre line, or you with the arrow keys.
export class Driver {
  constructor(track, car) {
    this.track = track; this.car = car;
    this.s = 0;                                      // distance along the track (metres)
    this.v = 0;                                      // speed (m/s)
    this.auto = true;                                // autopilot on
    this.pos = track.at(0).p.clone();                // position on the ground
    const t = track.at(0).t;
    this.head = Math.atan2(t.x, t.z);                // heading: angle of +z towards +x (rotation.y)
    this.steer = 0;                                  // front-wheel angle (radians)
    this.lap = 0; this.lapT = 0; this.best = 0;      // lap count, current lap time, best lap
    this.i = 0;                                      // nearest track sample
    this.wheelAngle = 0;                             // distance rolled, for the wheel spin
  }
  update(dt, key) {
    const tr = this.track;
    if (key.ArrowUp || key.ArrowDown || key.ArrowLeft || key.ArrowRight) this.auto = false;
    const prevS = this.s;
    if (this.auto) {
      // speed limit from the sharpest bend in the next 90 m: lateral acceleration v²κ ≤ 26 m/s²
      let kmax = 0;
      for (let d = 0; d < 90; d += 3) kmax = Math.max(kmax, Math.abs(tr.at(this.s + d + this.v * 0.4).k));
      const vTarget = Math.min(64, Math.sqrt(26 / Math.max(kmax, 1e-4)));   // and at most 64 m/s = 230 km/h
      // accelerate at up to 11 m/s², brake at up to 28 m/s² towards that speed
      this.v += Math.max(-28 * dt, Math.min(11 * dt, vTarget - this.v));
      this.s = (this.s + this.v * dt) % tr.length;   // move along the centre line
      const a = tr.at(this.s);
      this.pos.copy(a.p); this.i = a.i;
      const ahead = tr.at(this.s + 4).p;             // point 4 m ahead: the heading looks at it
      const h = Math.atan2(ahead.x - a.p.x, ahead.z - a.p.z);
      let dh = h - this.head;
      dh = Math.atan2(Math.sin(dh), Math.cos(dh));   // wrap the change into (−π, π]
      this.steer = THREE.MathUtils.clamp(dh * 6, -0.3, 0.3);   // only for the look of the front wheels
      this.head = h;
    } else {
      const throttle = key.ArrowUp ? 1 : 0, brake = key.ArrowDown ? 1 : 0;
      const turn = (key.ArrowLeft ? 1 : 0) - (key.ArrowRight ? 1 : 0);   // +1 left, −1 right
      // the wheel follows the key smoothly; less steering at high speed
      this.steer += (turn * 0.32 / (1 + this.v / 30) - this.steer) * Math.min(1, dt * 8);
      // throttle 11 m/s², brakes 28 m/s², air drag ∝ v²
      this.v += (throttle * 11 - brake * 28 - 0.0012 * this.v * this.v) * dt;
      this.v = Math.max(0, Math.min(70, this.v));
      const near = tr.nearest(this.pos, this.i);
      this.i = near.i;
      if (near.d > 7.5) this.v *= Math.pow(0.35, dt);   // on the grass: lose 65 % of the speed per second
      // bicycle model: turn rate = v / wheelbase · tan(steer), wheelbase 3.3 m
      this.head += this.v / 3.3 * Math.tan(this.steer) * dt;
      this.pos.x += Math.sin(this.head) * this.v * dt;   // move along the heading
      this.pos.z += Math.cos(this.head) * this.v * dt;
      this.s = near.s;
      if (near.d > 40) this.reset();                 // far off the track: back to it
    }
    // laps: s jumped from the last 10 % of the track to the first 10 %
    this.lapT += dt;
    if (prevS > tr.length * 0.9 && this.s < tr.length * 0.1) {
      if (this.lap > 0) this.best = this.best ? Math.min(this.best, this.lapT) : this.lapT;
      this.lap++; this.lapT = 0;
    }
    // pose the scene graph (Week 4): the car, then each wheel's spin and steer
    const car = this.car;
    car.root.position.copy(this.pos);
    car.root.rotation.y = this.head;                 // rotation.y = θ turns +z into (sin θ, 0, cos θ)
    this.wheelAngle += this.v * dt;                  // distance rolled
    for (const w of car.wheels) {
      w.spin.rotation.x = this.wheelAngle / w.r;     // angle = distance / radius
      if (w.front) w.steer.rotation.y = this.steer;
    }
  }
  reset() {                                          // back onto the centre line, autopilot on
    const a = this.track.at(this.s);
    this.pos.copy(a.p); this.head = Math.atan2(a.t.x, a.t.z); this.v = 0; this.auto = true;
  }
  get forward() { return new THREE.Vector3(Math.sin(this.head), 0, Math.cos(this.head)); }
}

// ======== the cameras (key C cycles; P pauses → free camera)
export class CameraRig {
  static names = ['chase', 'orbit around the car', 'trackside TV camera', 'helicopter'];
  constructor(camera, driver, tvPos) {
    this.cam = camera; this.d = driver; this.tv = tvPos;
    this.mode = 0;                                   // index into CameraRig.names
    this.t = 0;                                      // time, for the orbit
    this.first = true;                               // jump (do not glide) on the next update
    this.free = null;                                // the free camera while paused: { yaw, pitch }
  }
  update(dt) {
    const d = this.d, f = d.forward, p = d.pos, cam = this.cam;
    this.t += dt;
    const want = new THREE.Vector3();                // where the camera should be
    const look = p.clone().add(new THREE.Vector3(0, 0.8, 0));   // what it looks at: the car's middle
    if (this.mode === 0) {                           // chase: 8.5 m behind, 3 m up, looking 5 m ahead
      want.copy(p).addScaledVector(f, -8.5).add(new THREE.Vector3(0, 3.0, 0));
      look.addScaledVector(f, 5);
    } else if (this.mode === 1) {                    // orbit: a 6.5 m circle around the car
      const a = this.t * 0.35;                       // 0.35 rad/s: one turn in 18 s
      want.set(p.x + 6.5 * Math.cos(a), p.y + 1.7, p.z + 6.5 * Math.sin(a));
    } else if (this.mode === 2) {                    // the TV tower
      want.copy(this.tv);
    } else {                                         // helicopter: high above and behind
      want.copy(p).add(new THREE.Vector3(-30, 70, 30));
    }
    // chase glides: each frame it covers the fraction 1 − e^(−6 dt) of the gap (frame-rate independent)
    const k = this.first || this.mode >= 1 ? 1 : 1 - Math.exp(-dt * 6);
    this.first = false;
    cam.position.lerp(want, k);
    cam.lookAt(look);                                // Week 4: builds the view rotation
    let fov = 60;
    if (this.mode === 2)                             // the TV zooms: about 18 m of the scene fills the frame
      fov = THREE.MathUtils.clamp(2 * Math.atan(9 / cam.position.distanceTo(p)) * 180 / Math.PI, 4, 60);
    if (cam.fov !== fov) { cam.fov = fov; cam.updateProjectionMatrix(); }
  }
  // ---- the free camera, used while the game is paused
  startFree() {                                      // keep the current view: derive yaw and pitch from it
    const dir = new THREE.Vector3();
    this.cam.getWorldDirection(dir);
    this.free = { yaw: Math.atan2(dir.x, dir.z), pitch: Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1)) };
    if (this.cam.fov !== 60) { this.cam.fov = 60; this.cam.updateProjectionMatrix(); }
  }
  stopFree() { this.free = null; this.first = true; }   // back to the game camera, without gliding
  turnFree(dx, dy) {                                 // mouse drag in pixels
    this.free.yaw -= dx * 0.004;
    this.free.pitch = THREE.MathUtils.clamp(this.free.pitch - dy * 0.004, -1.5, 1.5);   // not past straight up/down
  }
  updateFree(dt, key, push = 0) {                    // push: metres forward from the mouse wheel
    const { yaw, pitch } = this.free, cam = this.cam;
    const fwd = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    const right = new THREE.Vector3(-Math.cos(yaw), 0, Math.sin(yaw));   // horizontal, to the right of fwd
    const speed = (key.Shift ? 60 : 15) * dt;        // 15 m/s, Shift: 60 m/s
    const k = c => key[c] || key[c.toUpperCase()];
    const move = new THREE.Vector3();
    if (k('w') || key.ArrowUp) move.add(fwd);
    if (k('s') || key.ArrowDown) move.sub(fwd);
    if (k('d') || key.ArrowRight) move.add(right);
    if (k('a') || key.ArrowLeft) move.sub(right);
    if (k('e')) move.y += 1;                         // up
    if (k('q')) move.y -= 1;                         // down
    cam.position.addScaledVector(move, speed);
    cam.position.addScaledVector(fwd, push);
    //cam.position.y = Math.max(0.3, cam.position.y);  // stay above the ground
    cam.lookAt(cam.position.clone().add(fwd));
  }
}

// ======== run: the game loop
// Sets up the page (canvas, HUD, keys, mouse, resize), then calls frame() once per displayed frame.
// The step file's frame() does the rendering; run() only moves things and counts.
export function run({ renderer, camera, driver, rig, step, title, frame, panel }) {
  const embed = new URLSearchParams(location.search).has('embed');   // inside a slide?
  document.body.appendChild(renderer.domElement);   // the WebGPU canvas
  const hud = document.createElement('div'); hud.id = 'hud'; document.body.appendChild(hud);
  const help = document.createElement('div'); help.id = 'keys'; document.body.appendChild(help);
  const keysDriving = '<b>←↑→↓</b> drive · <b>A</b> autopilot · <b>C</b> camera · <b>P</b> pause + free camera · <b>R</b> reset'
    + (panel ? ' · ' + panel : '');
  const keysFree = 'FREE CAMERA · drag to look · <b>W A S D</b> / arrows move · <b>Q E</b> down/up · wheel · <b>Shift</b> fast · <b>P</b> back to the game';
  help.innerHTML = keysDriving;
  if (!embed) {
    const h = document.createElement('div'); h.id = 'title'; h.textContent = `Step ${step} · ${title}`;
    document.body.appendChild(h);
  }

  // ---- keyboard: key[name] is true while that key is held down
  const key = {};
  let paused = false, wheelPush = 0;
  const setPaused = v => {
    paused = v;
    if (paused) rig.startFree(); else rig.stopFree();   // pausing hands the camera to you
    help.innerHTML = paused ? keysFree : keysDriving;
  };
  addEventListener('keydown', e => {
    // in a slide: the clicker's PgUp/PgDn and Esc belong to the deck, not to the game
    if (['PageUp', 'PageDown', 'Escape'].includes(e.key) && parent !== window) {
      parent.postMessage({ deckKey: e.key }, '*'); e.preventDefault(); return;
    }
    key[e.key] = true;
    const c = e.key.toLowerCase();
    if (c === 'p') setPaused(!paused);
    else if (!paused) {                              // game keys only while the game runs
      if (c === 'a' && !driver.auto) {               // autopilot back on, from the nearest point
        driver.auto = true; driver.s = driver.track.nearest(driver.pos, driver.i).s;
      }
      if (c === 'c') { rig.mode = (rig.mode + 1) % 4; rig.first = true; }
      if (c === 'r') driver.reset();
    }
    if (e.key.startsWith('Arrow') || e.key === ' ') e.preventDefault();   // do not scroll the page
  });
  addEventListener('keyup', e => { key[e.key] = false; key[e.key.toLowerCase()] = false; key[e.key.toUpperCase()] = false; });
  addEventListener('blur', () => { for (const k in key) key[k] = false; });   // no stuck keys after a click elsewhere

  // ---- mouse, used by the free camera: drag to look, wheel to move forwards/backwards
  const cv = renderer.domElement;
  let dragging = false, lx = 0, ly = 0;
  cv.addEventListener('pointerdown', e => { if (!paused) return; dragging = true; lx = e.clientX; ly = e.clientY; cv.setPointerCapture(e.pointerId); });
  cv.addEventListener('pointermove', e => {
    if (!dragging) return;
    rig.turnFree(e.clientX - lx, e.clientY - ly); lx = e.clientX; ly = e.clientY;
  });
  cv.addEventListener('pointerup', () => { dragging = false; });
  cv.addEventListener('wheel', e => { if (!paused) return; e.preventDefault(); wheelPush -= e.deltaY * 0.02; }, { passive: false });

  // ---- the canvas fills the window; at most 2 device pixels per CSS pixel
  const resize = () => {
    renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;        // Week 4: keep circles round
    camera.updateProjectionMatrix();
  };
  addEventListener('resize', resize);
  resize();

  // ---- count render passes: wrap renderer.render so that every call adds one
  // (the cube camera, the bloom node, the shadow maps and the pipeline all call it)
  let passes = 0, shown = 0;
  const render = renderer.render.bind(renderer);
  renderer.render = (...args) => { passes++; return render(...args); };

  // ---- the loop
  let last = performance.now(), t = 0, fps = 60, acc = 0, frames = 0;
  window.__race = { renderer, camera, driver, rig, step, ready: false, frames: 0, setPaused };   // for tests
  renderer.setAnimationLoop(() => {                  // called before every screen refresh (≈ 60 /s)
    const now = performance.now();
    const realDt = Math.min(0.05, (now - last) / 1000);   // seconds since the last frame, at most 0.05
    last = now;                                      // (after a stall the game does not jump)
    let dt = paused ? 0 : realDt;                    // paused: game time stops …
    if (window.__race.fixedDt) dt = window.__race.fixedDt;   // (tests only)
    t += dt;
    if (paused) {                                    // … but you can still fly the camera
      rig.updateFree(realDt, key, wheelPush); wheelPush = 0;
    } else {
      driver.update(dt, key);                        // 1. move the car
      rig.update(dt);                                // 2. move the camera after it
    }
    passes = 0;
    frame(dt, t);                                    // 3. the step file renders the frame
    shown = passes;
    // the HUD: frames per second over half-second windows, speed, lap time, passes
    frames++; acc += now - (window.__lastNow || now); window.__lastNow = now;
    if (acc > 500) { fps = frames * 1000 / acc; frames = 0; acc = 0; }
    const mmss = x => `${Math.floor(x / 60)}:${(x % 60).toFixed(1).padStart(4, '0')}`;
    hud.textContent = `${driver.auto ? 'autopilot' : 'you drive'} · ${Math.round(driver.v * 3.6)} km/h`
      + ` · lap ${driver.lap} ${mmss(driver.lapT)}` + (driver.best ? ` · best ${mmss(driver.best)}` : '')
      + ` · ${paused ? 'free camera' : CameraRig.names[rig.mode]}`
      + ` · ${shown} render pass${shown === 1 ? '' : 'es'} per frame · ${fps.toFixed(0)} fps` + (paused ? ' · PAUSED' : '');
    window.__race.passes = shown; window.__race.frames++; window.__race.ready = true;
  });
}

// ======== pictures for textures, drawn on a 2D canvas
// (no image files needed; each function returns a <canvas> that THREE.CanvasTexture can use)
const canvas = (w, h) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  return [c, c.getContext('2d')];
};
// n random grey squares: base ± spread/2 brightness
function speckle(g, w, h, n, base, spread, seed, size = 1) {
  const R = rng(seed);
  for (let i = 0; i < n; i++) {
    const v = base + (R() - 0.5) * spread;
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(R() * w, R() * h, size, size);
  }
}
// 3D value noise: random values at integer points, smoothly interpolated between them.
// Evaluated on a direction vector, it has no seam on the sphere (used for the clouds).
function noise3(seed) {
  const R = rng(seed), H = new Float32Array(4096);
  for (let i = 0; i < 4096; i++) H[i] = R();
  const hash = (x, y, z) => H[((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) & 4095];
  const smooth = t => t * t * (3 - 2 * t);           // smoothstep: no kinks at the integer points
  const lerp = (a, b, t) => a + (b - a) * t;
  return (x, y, z) => {
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
    const fx = smooth(x - X), fy = smooth(y - Y), fz = smooth(z - Z);
    // trilinear interpolation of the 8 corner values of the unit cube around (x, y, z)
    const z0 = lerp(lerp(hash(X, Y, Z), hash(X + 1, Y, Z), fx), lerp(hash(X, Y + 1, Z), hash(X + 1, Y + 1, Z), fx), fy);
    const z1 = lerp(lerp(hash(X, Y, Z + 1), hash(X + 1, Y, Z + 1), fx), lerp(hash(X, Y + 1, Z + 1), hash(X + 1, Y + 1, Z + 1), fx), fy);
    return lerp(z0, z1, fz);
  };
}

export const paint = {
  // asphalt: the whole width of the road (u = 0 → 1 = 12 m) × 10 m along it (v)
  asphalt() {
    const [c, g] = canvas(512, 512);
    g.fillStyle = '#4a4a4e'; g.fillRect(0, 0, 512, 512);   // base grey
    speckle(g, 512, 512, 26000, 78, 60, 1, 2);       // dark grit
    speckle(g, 512, 512, 6000, 120, 70, 2, 1);       // light grit
    g.fillStyle = 'rgba(20,20,22,0.35)'; g.fillRect(200, 0, 112, 512);   // rubber on the racing line
    g.fillStyle = '#ecebe6';                         // white edge lines, 0.3 m wide, 0.3 m from each edge
    g.fillRect(14, 0, 12, 512); g.fillRect(486, 0, 12, 512);
    return c;
  },
  grass() {
    const [c, g] = canvas(512, 512);
    g.fillStyle = '#4f7a35'; g.fillRect(0, 0, 512, 512);
    g.fillStyle = 'rgba(255,255,255,0.06)'; g.fillRect(0, 0, 512, 256);   // mowing stripes: half the tile lighter
    const R = rng(7);
    for (let i = 0; i < 22000; i++) {                // short blades of slightly different greens
      const v = R();
      g.fillStyle = `rgba(${40 + v * 60},${90 + v * 70},${30 + v * 30},0.55)`;
      g.fillRect(R() * 512, R() * 512, 1, 2 + R() * 3);
    }
    return c;
  },
  // kerb: red and white blocks along v (the kerb ribbons repeat it every 2.4 m)
  kerb() {
    const [c, g] = canvas(64, 256);
    for (let i = 0; i < 4; i++) { g.fillStyle = i % 2 ? '#f2f2ee' : '#d4202a'; g.fillRect(0, i * 64, 64, 64); }
    g.fillStyle = 'rgba(0,0,0,0.15)'; g.fillRect(0, 0, 6, 256);   // a dark edge on the road side
    return c;
  },
  // start / finish line: 32 × 4 black and white squares
  checker() {
    const [c, g] = canvas(512, 64);
    for (let i = 0; i < 32; i++) for (let j = 0; j < 4; j++) {
      g.fillStyle = (i + j) % 2 ? '#111' : '#f4f4f4'; g.fillRect(i * 16, j * 16, 16, 16);
    }
    return c;
  },
  // a banner: one line of text, 1024 × 128
  banner(text, bg = '#0b2a55', fg = '#ffffff') {
    const [c, g] = canvas(1024, 128);
    g.fillStyle = bg; g.fillRect(0, 0, 1024, 128);
    g.fillStyle = fg; g.font = 'bold 76px Helvetica, Arial, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, 512, 68);
    return c;
  },
  // tread of a WET tyre (dry F1 tyres are slicks): u goes around the tyre, v across its width
  tread() {
    const [c, g] = canvas(1024, 128);
    g.fillStyle = '#1b1b1d'; g.fillRect(0, 0, 1024, 128);
    g.strokeStyle = '#070708'; g.lineWidth = 7;
    for (let i = 0; i < 48; i++) {                   // 48 V-shaped grooves around the tyre
      const x = i * 1024 / 48;
      g.beginPath(); g.moveTo(x, 64); g.lineTo(x + 14, 18); g.moveTo(x, 64); g.lineTo(x + 14, 110); g.stroke();
    }
    g.fillStyle = '#070708'; g.fillRect(0, 60, 1024, 8);   // the centre groove
    g.fillStyle = '#1f6fd1'; g.fillRect(0, 0, 1024, 8); g.fillRect(0, 120, 1024, 8);   // blue bands = full wet
    return c;
  },
  // the wheel seen from the side (planar mapping on the hub discs)
  hub() {
    const [c, g] = canvas(512, 512);
    g.fillStyle = '#141416'; g.fillRect(0, 0, 512, 512);
    g.translate(256, 256);                           // draw around the centre
    g.fillStyle = '#1b1b1d'; g.beginPath(); g.arc(0, 0, 256, 0, 7); g.fill();   // sidewall (7 > 2π: a full circle)
    g.strokeStyle = '#1f6fd1'; g.lineWidth = 10; g.beginPath(); g.arc(0, 0, 222, 0, 7); g.stroke();
    g.fillStyle = '#e8e8e8'; g.font = 'bold 34px Helvetica, Arial'; g.textAlign = 'center';
    for (const a of [0, Math.PI]) { g.save(); g.rotate(a); g.fillText('CS405 WET', 0, -186); g.restore(); }
    g.fillStyle = '#3b3d42'; g.beginPath(); g.arc(0, 0, 165, 0, 7); g.fill();     // rim
    g.fillStyle = '#9ea2aa';
    for (let i = 0; i < 10; i++) { g.save(); g.rotate(i * Math.PI / 5); g.fillRect(-10, 30, 20, 128); g.restore(); }   // 10 spokes
    g.fillStyle = '#d4202a'; g.beginPath(); g.arc(0, 0, 34, 0, 7); g.fill();      // centre nut
    return c;
  },
  // livery: every face of the body boxes gets the whole picture (BoxGeometry's UVs are 0…1 per face)
  livery() {
    const [c, g] = canvas(512, 512);
    g.fillStyle = '#1d4f91'; g.fillRect(0, 0, 512, 512);
    g.fillStyle = '#f2f2f2'; g.fillRect(0, 300, 512, 46);
    g.fillStyle = '#d4202a'; g.fillRect(0, 346, 512, 22);
    g.fillStyle = '#f2f2f2'; g.font = 'bold 150px Helvetica, Arial'; g.textAlign = 'center';
    g.fillText('405', 256, 230);
    return c;
  },
  // helmet: an equirectangular picture (u = longitude, v = latitude), for spherical mapping
  helmet() {
    const [c, g] = canvas(512, 256);
    g.fillStyle = '#f4f4f2'; g.fillRect(0, 0, 512, 256);
    g.fillStyle = '#d4202a'; g.fillRect(0, 40, 512, 26);   // stripes all the way round
    g.fillStyle = '#1d4f91'; g.fillRect(0, 66, 512, 18);
    g.fillStyle = '#111'; g.fillRect(320, 104, 128, 40);   // the visor: u = 0.625 … 0.875, around the front (0.75)
    g.fillStyle = '#1d4f91'; g.fillRect(0, 170, 512, 86);  // the lower half
    return c;
  },
  // the sky as an equirectangular picture: column = longitude atan2(z, x), row = latitude (top = zenith).
  // For every texel: its direction → a sky colour (gradient + sun glow + clouds) or hills / ground.
  sky(w = 2048, h = 1024) {
    const [c, g] = canvas(w, h);
    const img = g.createImageData(w, h), D = img.data;   // RGBA bytes, 4 per texel
    const clouds = noise3(9), hills = noise3(3);
    const sun = SUN_DIR;
    for (let j = 0; j < h; j++) {
      const lat = (0.5 - (j + 0.5) / h) * Math.PI;   // row → latitude: +90° at the top, −90° at the bottom
      const y = Math.sin(lat), cl = Math.cos(lat);
      for (let i = 0; i < w; i++) {
        const lon = ((i + 0.5) / w - 0.5) * 2 * Math.PI;   // column → longitude: −180° … +180°
        const x = cl * Math.cos(lon), z = cl * Math.sin(lon);   // the unit direction (x, y, z)
        let r, gg, b;
        // the horizon: 2–6 % above the true horizon, wavy along the longitude (periodic: no seam)
        const hz = 0.035 + 0.05 * (hills(Math.cos(lon) * 3 + 10, Math.sin(lon) * 3, 1) - 0.4);
        if (y > hz) {                                // sky
          const t = Math.pow(Math.max(0, y), 0.45);  // 0 at the horizon, 1 at the zenith
          r = 0.78 + (0.30 - 0.78) * t; gg = 0.86 + (0.52 - 0.86) * t; b = 0.96 + (0.86 - 0.96) * t;   // pale → deep blue
          const cs = x * sun.x + y * sun.y + z * sun.z;   // cos of the angle to the sun
          const glow = Math.pow(Math.max(0, cs), 64) * 0.55 + Math.pow(Math.max(0, cs), 6) * 0.12;
          let f = 0, amp = 0.5, freq = 2.2;          // fractal noise: 5 octaves, each half as strong, twice as fine
          for (let o = 0; o < 5; o++) { f += amp * clouds(x * freq + 5, y * freq * 2.2, z * freq); amp *= 0.5; freq *= 2.03; }
          // cloud cover from the noise; none right at the horizon, thinner near the zenith
          const cloud = Math.max(0, Math.min(1, (f - 0.50) * 3.2)) * Math.min(1, y * 6) * (1 - Math.min(1, Math.max(0, y - 0.75) * 4));
          const shade = 0.82 + 0.18 * (f - 0.4);     // brighter where the noise is thicker
          r = r * (1 - cloud) + shade * cloud + glow;
          gg = gg * (1 - cloud) + shade * cloud + glow * 0.95;
          b = b * (1 - cloud) + shade * 1.02 * cloud + glow * 0.8;
          if (cs > 0.99985) r = gg = b = 1;          // the sun's disc (drawn ≈ 2° across; the real one is 0.53°)
        } else if (y > -0.02) {                      // distant hills, darker towards their foot
          const s = 0.28 + 0.15 * (y / hz);
          r = 0.30 * s / 0.4; gg = 0.40 * s / 0.4; b = 0.30 * s / 0.4;
        } else {                                     // the ground below the horizon
          const s = Math.min(1, -y * 4);
          r = 0.30 * (1 - s) + 0.24 * s; gg = 0.36 * (1 - s) + 0.30 * s; b = 0.22 * (1 - s) + 0.18 * s;
        }
        const k = (j * w + i) * 4;                   // byte offset of texel (i, j)
        D[k] = Math.min(255, r * 255); D[k + 1] = Math.min(255, gg * 255); D[k + 2] = Math.min(255, b * 255); D[k + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    return c;
  },
  // blob shadow (Thursday): a radial fall-off, stretched 2 × along the car
  blob() {
    const [c, g] = canvas(128, 256);
    const gr = g.createRadialGradient(64, 128, 4, 64, 128, 64);
    gr.addColorStop(0, 'rgba(0,0,0,0.85)'); gr.addColorStop(0.55, 'rgba(0,0,0,0.6)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.setTransform(1, 0, 0, 2, 0, -128);             // scale y by 2 about the centre: an ellipse
    g.fillStyle = gr; g.fillRect(0, 0, 128, 256);
    return c;
  },
};

// ======== build the scenery, in plain colours
// The SSM paintings on the billboards (files in textures/), with their width / height ratios.
export const PICTURES = {
  mehtap:  ['mehtap.jpg', 1200 / 665, 'Fausto Zonaro, Mehtap, 1892'],
  elmali:  ['elmali.jpg', 1280 / 745, 'Süleyman Seyyid, Elmalı Natürmort, 1897–98'],
  lehimci: ['lehimci.jpg', 1280 / 1035, 'Ahmed Ziya Akbulut, Lehimci'],
  kabatas: ['kabatas.jpg', 1055 / 1280, 'Feyhaman Duran, Kabataş Rıhtımı, 1936'],
  moda:    ['moda.jpg', 1280 / 1048, 'Hoca Ali Rıza, Moda İskelesi'],
  karaca:  ['karaca.jpg', 1002 / 1280, 'Şeker Ahmed Paşa, Ormanda Karaca'],
  kavunlu: ['kavunlu.jpg', 1280 / 893, 'Şeker Ahmed Paşa, Kavunlu Natürmort'],
  yildiz:  ['yildiz.jpg', 1200 / 836, 'Hüseyin Zekâî Paşa, Yıldız Parkı, 1897'],
};
// Makes the meshes and returns handles (H.boards, H.stacks, H.screen, …) so that the step files
// can give them new materials. flat(color) is the step file's plain-colour material.
export function buildScenery(scene, track, scenery, flat) {
  const H = {};
  const add = (geometry, material, x = 0, y = 0, z = 0) => {
    const o = new THREE.Mesh(geometry, material); o.position.set(x, y, z); scene.add(o); return o;
  };
  // trees: 140 trunks and 140 crowns as TWO instanced meshes (2 draw calls instead of 280)
  const n = scenery.trees.length;
  H.trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.22, 0.32, 1, 7), flat(0x5b4030), n);
  H.crowns = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), flat(0x3f6a2c), n);
  const M = new THREE.Matrix4(), q = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3();
  scenery.trees.forEach((t, i) => {                  // one model matrix per instance (Week 3: T · R · S)
    M.compose(P.set(t.p.x, t.h * 0.3, t.p.z), q, S.set(1, t.h * 0.6, 1));   // trunk: 60 % of the height
    H.trunks.setMatrixAt(i, M);
    M.compose(P.set(t.p.x, t.h * 0.62, t.p.z), q, S.set(t.r, t.r * 1.25, t.r));   // crown: a stretched ball
    H.crowns.setMatrixAt(i, M);
  });
  scene.add(H.trunks, H.crowns);
  // billboards: a picture plane 5 m tall on two posts, with a dark back
  H.boards = scenery.boards.map(b => {
    const [file, aspect, credit] = PICTURES[b.key], h = 5, w = h * aspect;   // keep the painting's proportions
    const group = new THREE.Group();
    group.position.copy(b.p); group.rotation.y = b.face; scene.add(group);
    const pic = new THREE.Mesh(new THREE.PlaneGeometry(w, h), flat(0xdddddd));
    pic.position.y = 2.2 + h / 2;                    // bottom edge 2.2 m above the ground
    group.add(pic);
    const back = new THREE.Mesh(new THREE.BoxGeometry(w + 0.4, h + 0.4, 0.2), flat(0x2b2b2e));
    back.position.set(0, pic.position.y, -0.12);     // just behind the picture
    group.add(back);
    for (const sx of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.25, 2.3, 0.25), flat(0x2b2b2e));
      post.position.set(sx * w * 0.3, 1.15, -0.12); group.add(post);
    }
    return { mesh: pic, key: b.key, file, credit };
  });
  // tyre walls: stacks of 3 tyres lying flat, ONE instanced mesh; red and white per stack
  H.stacks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.4, 0.4, 0.27, 32), flat(0x161616), scenery.stacks.length * 3);
  const up = new THREE.Vector3(0, 1, 0);
  scenery.stacks.forEach((st, i) => {
    for (let k = 0; k < 3; k++) {
      q.setFromAxisAngle(up, i * 1.7 + k);           // each tyre turned differently: the text does not line up
      M.compose(P.set(st.p.x, 0.135 + k * 0.27, st.p.z), q, S.set(1, 1, 1));   // tyre k sits on tyre k − 1
      H.stacks.setMatrixAt(i * 3 + k, M);
      H.stacks.setColorAt(i * 3 + k, new THREE.Color(st.n % 2 ? 0xffffff : 0xd4202a));   // multiplies the material colour
    }
  });
  scene.add(H.stacks);
  // grandstand: 8 rows of steps, a roof on two pillars, a screen above, a banner in front
  const gs = scenery.grandstand, rows = 8;
  for (let r = 0; r < rows; r++)                     // each row 0.9 m higher and 1.4 m further back
    add(new THREE.BoxGeometry(gs.len, 0.9 * (r + 1), 1.4), flat(r % 2 ? 0x8b97a6 : 0x9aa6b4), gs.p.x, 0.45 * (r + 1), gs.p.z + r * 1.4);
  add(new THREE.BoxGeometry(gs.len, 0.3, rows * 1.4 + 2), flat(0xe8e8e8), gs.p.x, 10.5, gs.p.z + rows * 0.7 - 0.3);   // roof
  for (const sx of [-0.5, 0.5])
    add(new THREE.BoxGeometry(0.4, 10.5, 0.4), flat(0x606368), gs.p.x + sx * gs.len, 5.25, gs.p.z + rows * 1.4);
  const sc = scenery.screen;
  add(new THREE.BoxGeometry(sc.w + 0.8, sc.h + 0.8, 0.5), flat(0x1c1c1f), sc.p.x, sc.p.y, sc.p.z + 0.3);   // its frame
  H.screen = add(new THREE.PlaneGeometry(sc.w, sc.h), flat(0x303036), sc.p.x, sc.p.y, sc.p.z);
  H.screen.rotation.y = Math.PI;                     // PlaneGeometry faces +z; turn it to face the track (−z)
  H.banner = add(new THREE.PlaneGeometry(gs.len * 0.8, gs.len * 0.1), flat(0x0b2a55), gs.p.x, 1.6, gs.p.z - 0.71);
  H.banner.rotation.y = Math.PI;
  // start gantry: two posts 7.5 m left and right of the centre line, and a beam across
  const g0 = track.at(scenery.gantry.s + 6);
  for (const sx of [-1, 1])
    add(new THREE.BoxGeometry(0.5, 7, 0.5), flat(0x55585e), g0.p.x + g0.r.x * sx * 7.5, 3.5, g0.p.z + g0.r.z * sx * 7.5);
  H.gantry = add(new THREE.BoxGeometry(15.5, 1.2, 0.4), flat(0x0b2a55), g0.p.x, 6.6, g0.p.z);
  H.gantry.rotation.y = Math.atan2(g0.t.x, g0.t.z) + Math.PI;   // its +z face looks back at the oncoming cars
  // a globe and a trophy on pedestals, beside the grandstand
  const gl = scenery.globe.p;
  add(new THREE.CylinderGeometry(1.4, 1.8, 1.6, 24), flat(0x8f8a82), gl.x, 0.8, gl.z);
  H.globe = add(new THREE.SphereGeometry(3, 96, 48), flat(0x3f7cc0), gl.x, 4.6, gl.z);
  const tp = scenery.trophy.p;
  add(new THREE.CylinderGeometry(0.9, 1.1, 1.4, 24), flat(0x8f8a82), tp.x, 0.7, tp.z);
  // the cup: a profile (radius, height) turned around the y axis on a lathe (Week 6)
  const profile = [[0.0, 0], [0.55, 0], [0.55, 0.12], [0.18, 0.3], [0.14, 0.9], [0.25, 1.1], [0.9, 1.6],
                   [1.15, 2.6], [1.2, 3.2], [1.12, 3.2], [1.05, 2.65], [0.82, 1.7], [0.0, 1.45]]
    .map(([r, y]) => new THREE.Vector2(r, y));
  H.trophy = add(new THREE.LatheGeometry(profile, 64), flat(0xd8b84a), tp.x, 1.4, tp.z);
  return H;
}

// ======== a small control panel (Thursday, step 14)
// items: ['slider', label, min, max, step, value, fn] or ['select', label, options, value, fn];
// fn is called with the new value at once and on every change.
export function panel(items) {
  const p = document.createElement('div'); p.id = 'panel'; document.body.appendChild(p);
  for (const it of items) {
    const row = document.createElement('label');
    row.append(it[1] + ' '); p.appendChild(row);
    if (it[0] === 'slider') {
      const [, , min, max, step, value, fn] = it;
      const input = document.createElement('input'), out = document.createElement('span');
      Object.assign(input, { type: 'range', min, max, step, value });
      out.className = 'v'; row.append(input, out);
      const changed = () => { out.textContent = String(+input.value); fn(+input.value); };
      input.addEventListener('input', changed); changed();
    } else {
      const [, , options, value, fn] = it, select = document.createElement('select');
      for (const o of options) select.add(new Option(o, o, false, o === value));
      row.append(select);
      select.addEventListener('change', () => fn(select.value)); fn(value);
    }
  }
  p.addEventListener('keydown', e => e.stopPropagation());   // typing in the panel does not drive the car
  return p;
}
