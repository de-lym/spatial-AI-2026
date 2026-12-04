// Last 10m v2 — 3D side: puts the shared world's actors (nine drones, pedestrians, dogs, pigeons, parked cars, confetti clouds,
// no-fly zones, delivered parcels) into the city scene that main.js builds, and renders the drone-camera views with the same ink pass.
import * as THREE from 'three';
import { createInkPass } from '../ink.js?v=18';
import { createPeopleKit } from '../people.js?v=11';
import { CONST } from './sim.js';

const { SLAB } = CONST;
const ISO = new THREE.Vector3(60, 52, 60).normalize();
const FACING = Math.atan2(ISO.x, ISO.z);
const RIGHT_X = Math.cos(FACING), RIGHT_Z = -Math.sin(FACING);

export function createStage({ scene, couriers, obstacles = () => [] }) {
  const kit = createPeopleKit(91);
  const root = new THREE.Group(); root.name = 'last10m'; scene.add(root);
  const mat = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8, metalness: 0, ...o });
  const M = { dark: mat(0x1b1b1b), mid: mat(0x8d8d8d), light: mat(0xf2f0ec), parcel: mat(0xd9c39a) };
  const droneTemplate = couriers?.[0]?.mesh;

  function makeDrone() {
    let g;
    if (droneTemplate) {
      const saved = []; droneTemplate.traverse((o) => { saved.push([o, o.userData]); o.userData = {}; });
      try { g = droneTemplate.clone(true); } finally { saved.forEach(([o, u]) => { o.userData = u; }); }
      g.scale.setScalar(0.55); g.visible = true; g.traverse((o) => { if (o.isSprite) o.visible = false; });
    } else { g = new THREE.Group(); const b = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.3, 0.9), M.light); b.position.y = 0.4; g.add(b); }
    const parcel = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.26, 0.34), M.parcel); parcel.castShadow = true;
    const tether = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: 0x141414 }));
    root.add(g, parcel, tether);
    return { g, parcel, tether };
  }
  const ring = (r0, r1, m) => { const o = new THREE.Mesh(new THREE.RingGeometry(r0, r1, 56), m); o.rotation.x = -Math.PI / 2; o.renderOrder = 2; o.visible = false; root.add(o); return o; };
  const ringM = { target: new THREE.MeshBasicMaterial({ color: 0x141414, side: THREE.DoubleSide }), backup: new THREE.MeshBasicMaterial({ color: 0x9a9a9a, side: THREE.DoubleSide }),
    sensor: new THREE.MeshBasicMaterial({ color: 0x141414, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false }),
  };
  const target = ring(0.5, 0.62, ringM.target), backup = ring(0.42, 0.5, ringM.backup), sensorRing = ring(0.97, 1, ringM.sensor);

  let drones = null;
  const agentMeshes = new Map(), cars = new Map(), parcels = new Map(), clouds = new Map(), birds = [];

  function carMesh() {
    const g = new THREE.Group(), body = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.25, 0.65), M.mid); body.position.y = 0.16; body.castShadow = true;
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.2, 0.58), M.light); cab.position.set(-0.05, 0.36, 0); g.add(body, cab); root.add(g); return g;
  }
  function birdMesh() { const m = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.34, 4), M.dark); m.rotation.z = Math.PI / 2; root.add(m); return m; }
  function confetti() {
    const n = 300, pos = new Float32Array(n * 3), seed = []; for (let i = 0; i < n; i++) seed.push([Math.random() * 2 - 1, Math.random(), Math.random() * 2 - 1, Math.random()]);
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0x141414, size: 0.09 })); pts.visible = false; pts.frustumCulled = false; root.add(pts); return { pts, seed };
  }

  function sync(world, selId) {
    const S = world.state; drones ??= S.drones.map(() => makeDrone());
    S.drones.forEach((d, i) => {
      const h = drones[i];
      h.g.position.set(d.x + d.px, d.y - 0.15, d.z + d.pz);
      const tg = d.phase === 'leave' || d.phase === 'return' || d.phase === 'land' ? d.home : d.target;
      if (tg && (Math.abs(tg.x - d.x) > 0.01 || Math.abs(tg.z - d.z) > 0.01)) h.g.rotation.y = Math.atan2(tg.x - d.x, tg.z - d.z);
      const carrying = d.order && d.carrying && !d.delivered && !['idle', 'land'].includes(d.phase);
      const p = world.parcelPos(d);
      h.parcel.visible = !!carrying; if (carrying) h.parcel.position.set(p.x, Math.max(SLAB + 0.13, p.y), p.z);
      const tether = carrying && d.drop > 0.02; h.tether.visible = tether;
      if (tether) { const a = h.tether.geometry.attributes.position; a.setXYZ(0, d.x + d.px, d.y - 0.2, d.z + d.pz); a.setXYZ(1, p.x, p.y + 0.13, p.z); a.needsUpdate = true; h.tether.geometry.computeBoundingSphere(); }
    });
    // delivered parcels lie where they were left until the customer takes them in
    for (const o of S.orders) if (o.outcome === 'delivered' || o.outcome === 'delivered-alt') {
      const there = S.t < o.tDone + (o.collectDelay ?? 60); const m0 = parcels.get(o.id);
      if (!there) { if (m0 && m0.visible) m0.visible = false; continue; }
      if (!parcels.has(o.id)) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.26, 0.34), M.parcel); const at = o.dropAt ?? o.addr; m.position.set(at.x, SLAB + (at.y ?? 0) + 0.13, at.z); m.castShadow = true; root.add(m); parcels.set(o.id, m); }
    }
    // parked cars (only where a car is actually blocking a pad a drone is serving)
    for (const o of S.orders) { const on = o.car && S.t < o.carUntil && o.carUntil !== Infinity && o.status === 'active'; let c = cars.get(o.id); if (on && !c) { c = carMesh(); c.position.set(o.addr.x + 0.2, SLAB, o.addr.z); cars.set(o.id, c); } if (c) c.visible = !!on; }
    // people and dogs
    const seen = new Set(); for (const m of agentMeshes.values()) m.visible = false;
    for (const a of [...S.agents.peds, ...S.agents.dogs]) {
      seen.add(a.id); let m = agentMeshes.get(a.id);
      if (!m) { m = a.kind === 'dog' ? kit.figure(kit.dog, 0.55) : kit.figure(kit.walkers[(a.id.charCodeAt(a.id.length - 1) + 3) % kit.walkers.length], 0.9); agentMeshes.set(a.id, m); root.add(m); }
      m.visible = true; m.position.set(a.x, SLAB, a.z);
      if (m.userData?.set) { kit.orient(m, Math.sin(a.heading ?? 0), Math.cos(a.heading ?? 0), FACING, RIGHT_X, RIGHT_Z, false); kit.setFrame(m, (a.phase ?? S.t) * 0.9); }
    }
    // pigeons
    const bb = world.flockBirds(S.t); while (birds.length < bb.length) birds.push(birdMesh());
    birds.forEach((m, i) => { const b = bb[i]; m.visible = !!b; if (b) { m.position.set(b.x, b.y + Math.sin(b.flap) * 0.08, b.z); m.rotation.y = Math.atan2(S.flocks.find((f) => f.id === b.flock)?.dz ?? 0, S.flocks.find((f) => f.id === b.flock)?.dx ?? 1) * -1; } });
    // confetti clouds + no-fly zones
    for (const c of S.clouds) {
      const on = S.t >= c.t0 && S.t < c.t1; let v = clouds.get(c.id);
      if (!on && !v) continue; if (!v) { v = confetti(); clouds.set(c.id, v); }
      v.pts.visible = on; if (on) {
        // a burst, not snow: each piece is fired up from the street within ~1 s, opens out, flutters down and lies on the ground
        const a = v.pts.geometry.attributes.position, age = S.t - c.t0, dur = c.t1 - c.t0;
        v.seed.forEach(([sx, sy, sz, ph], i) => {
          const e = age - ph * 1.2; if (e < 0) { a.setXYZ(i, c.x, -50, c.z); return; }
          const th = Math.atan2(sz, sx || 1e-3) + ph * 0.5, rf = c.r * Math.sqrt(Math.min(1, Math.hypot(sx, sz))), hp = c.top * (0.55 + 0.45 * sy);
          const vf = hp / Math.max(3, dur * 0.8 - 1 - ph * 1.2);
          let y, rad, sway = 0;
          if (e < 1) { const k = 1 - (1 - e) * (1 - e); y = hp * k; rad = rf * 0.55 * k; }
          else { const f = e - 1; y = Math.max(0, hp - vf * f); rad = rf * (0.55 + 0.45 * Math.min(1, f * vf / hp)); if (y > 0) sway = Math.sin(f * 2.3 + ph * 11) * 0.3; }
          a.setXYZ(i, c.x + Math.cos(th) * rad + sway, SLAB + 0.02 + y, c.z + Math.sin(th) * rad + sway * 0.5);
        });
        a.needsUpdate = true;
      }
    }
    // selected drone: target, backup, sensor disc
    const d = selId ? world.droneOf(selId) : null;
    target.visible = !!(d?.order && d.target); backup.visible = !!(d?.order?.addr.backup); sensorRing.visible = !!(d?.order && d.phase !== 'idle');
    if (d?.order) {
      target.position.set((d.target ?? d.order.addr).x, SLAB + ((d.target ?? d.order.addr).y ?? 0) + 0.03, (d.target ?? d.order.addr).z); target.material = d.target?.backup ? ringM.backup : ringM.target;
      if (d.order.addr.backup) backup.position.set(d.order.addr.backup.x, SLAB + 0.03, d.order.addr.backup.z); backup.material = d.target?.backup ? ringM.target : ringM.backup;
      const r = Math.max(0.5, Math.min(6, Math.max(3, 2.6 + (d.y - SLAB) * 0.3))); sensorRing.scale.setScalar(r); sensorRing.position.set(d.x, SLAB + 0.04, d.z);
    }
  }

  // ---------- 3D trails: where each drone has actually flown, in three dimensions (outbound solid, return dashed) ----------
  const trails = new THREE.Group(); trails.name = 'drone trails'; root.add(trails);
  const solidMat = new THREE.MeshBasicMaterial({ color: 0x141414 });
  const dashMat = new THREE.ShaderMaterial({ uniforms: { uCount: { value: 40 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform float uCount; varying vec2 vUv; void main(){ if (fract(vUv.x * uCount) > 0.55) discard; gl_FragColor = vec4(0.078, 0.078, 0.078, 1.0); }' });
  const trailState = [];
  const tube = (pts, r, material) => { if (pts.length < 2) return null; const c = new THREE.CatmullRomCurve3(pts, false, 'centripetal'); const m = new THREE.Mesh(new THREE.TubeGeometry(c, Math.min(260, pts.length * 3), r, 4, false), material); m.frustumCulled = false; return m; };
  function syncTrails(world, show) {
    trails.visible = show; if (!show) return;
    const now = performance.now();
    world.state.drones.forEach((d, i) => {
      const t = (trailState[i] ??= { n: -1, at: 0, solid: null, dash: null });
      const live = d.order && d.phase !== 'idle' && d.route.length > 1;
      if (!live) { if (t.solid || t.dash) { for (const k of ['solid', 'dash']) if (t[k]) { trails.remove(t[k]); t[k].geometry.dispose(); t[k] = null; } t.n = -1; } return; }
      if (d.route.length === t.n && now - t.at < 450) return;
      if (now - t.at < 250) return;
      t.n = d.route.length; t.at = now;
      const all = [...d.route, { x: d.x, y: d.y, z: d.z, ret: d.route.at(-1).ret }].map((p) => ({ v: new THREE.Vector3(p.x + (p.x === d.x ? d.px : 0), p.y - 0.15, p.z), ret: !!p.ret }));
      const k = all.findIndex((p) => p.ret), out = (k < 0 ? all : all.slice(0, k + 1)).map((p) => p.v), back = k < 0 ? [] : all.slice(Math.max(0, k - 1)).map((p) => p.v);
      for (const key of ['solid', 'dash']) if (t[key]) { trails.remove(t[key]); t[key].geometry.dispose(); t[key] = null; }
      t.solid = tube(out, 0.03, solidMat); t.dash = tube(back, 0.025, dashMat);
      if (t.solid) trails.add(t.solid); if (t.dash) trails.add(t.dash);
    });
  }

  // ---------- off-screen renderers (monitor cells and the zoomed scene) ----------
  function makeView(w, h) {
    const canvas = document.createElement('canvas');
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    renderer.setPixelRatio(1); renderer.setSize(w, h, false); renderer.shadowMap.enabled = true;
    const ip = createInkPass(renderer, { cell: 2 }); ip.setBackdrop({ y: -1.4, scale: 24 });
    return { canvas, renderer, ink: ip, cam: new THREE.OrthographicCamera(-1, 1, 1, -1, -400, 600), w, h };
  }
  let cellView = null, bigView = null;
  function aim(cam, f, halfH, aspect, dir) {
    Object.assign(cam, { left: -halfH * aspect, right: halfH * aspect, top: halfH, bottom: -halfH }); cam.updateProjectionMatrix();
    const look = new THREE.Vector3(f.x, f.y, f.z); cam.position.copy(look).addScaledVector(dir, 120); cam.lookAt(look); cam.updateMatrixWorld();
  }
  const DIRS = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([x, z]) => new THREE.Vector3(60 * x, 52, 60 * z).normalize());
  const dirCache = new Map();
  function dirFor(p) {              // the isometric corner with the least tall building between the camera and the point
    const key = `${Math.round(p.x / 3)},${Math.round(p.z / 3)}`; if (dirCache.has(key)) return dirCache.get(key);
    const obs = obstacles(); let best = DIRS[0], bestHits = Infinity;
    for (const d of DIRS) {
      let hits = 0; const hz = Math.hypot(d.x, d.z), k = d.y / hz;
      for (const [ox, oz] of [[0, 0], [-3, 0], [3, 0], [0, -3], [0, 3]]) for (let s = 0.8; s < 30; s += 0.6) {
        const x = p.x + ox + d.x / hz * s, z = p.z + oz + d.z / hz * s, y = SLAB + 0.5 + s * k;
        for (const o of obs) if (x > o.x0 && x < o.x1 && z > o.z0 && z < o.z1 && y < o.h) { hits++; break; }
      }
      if (hits < bestHits - 2) { best = d; bestHits = hits; }
    }
    dirCache.set(key, best); return best;
  }
  function faceFigures(dir) { const facing = Math.atan2(dir.x, dir.z), rx = Math.cos(facing), rz = -Math.sin(facing); for (const m of agentMeshes.values()) if (m.userData?.set) kit.orient(m, 1, 0, facing, rx, rz, false); }
  /** what a drone's camera is looking at: the drone itself and the ground (or the pad) below it */
  function focusOf(world, d) {
    if (!d.order || d.phase === 'idle') return { x: d.x, y: Math.max(d.y, SLAB + 1.2), z: d.z };
    const near = ['locate', 'confirm', 'descend', 'scan', 'verify', 'wait', 'lower', 'reel', 'release', 'reelup', 'shift', 'climb'].includes(d.phase);
    if (!near) return { x: d.x, y: d.y, z: d.z };                       // in flight: the drone is the centre of the picture
    const tg = d.target ?? d.order.addr, ty = SLAB + (tg.y ?? 0);        // at the spot: halfway between the drone and the pad, so both stay in view
    return { x: (tg.x + d.x) / 2, y: (d.y + ty) / 2, z: (tg.z + d.z) / 2 };
  }
  const clampN = (v, a, b) => Math.max(a, Math.min(b, v));
  let mainOnly = [];
  const hideMain = () => { const prev = mainOnly.map((o) => o.visible); mainOnly.forEach((o) => { o.visible = false; }); return () => mainOnly.forEach((o, i) => { o.visible = prev[i]; }); };
  function renderCell(world, d, ctx2d, ix = 0) {
    const W = ctx2d.canvas.width, H = ctx2d.canvas.height; cellView ??= makeView(W, H);
    if (cellView.w !== W || cellView.h !== H) { cellView.renderer.setSize(W, H, false); cellView.w = W; cellView.h = H; }
    const dir = DIRS[ix % 4], f = { x: d.x + d.px, y: d.y, z: d.z + d.pz }; faceFigures(dir); aim(cellView.cam, f, 8, W / H, dir);   // every cell is welded to its drone: the drone is always the centre of the picture
    const restore = hideMain(); cellView.ink.render(scene, cellView.cam); restore(); ctx2d.drawImage(cellView.canvas, 0, 0, W, H);
  }
  // the replay camera glides: its centre eases toward what it follows (so a change of phase never makes the picture jump), and a building
  // that stands between the camera and the drone (or the pad it works on) is cut away for that frame, so the drone is never hidden
  // x-ray: buildings stay whole (their windows and awnings are merged street decor, so a building cannot be cut away cleanly). When a building
  // stands between the camera and the drone, a pale-cyan "X-ray plate" copy of the drone (fill + edge lines) is drawn on top of it, and fades
  // out again once the drone is clear.
  // Only the part of the drone that is hidden behind a building is drawn. A depth-only pass of the scene WITHOUT the drone is compared per pixel with the
  // ghost's own depth (so the drone never x-rays itself, and nothing is drawn where it is in plain view). Look: a light translucent silhouette with a soft white glowing rim.
  const XVERT = 'uniform float uInfl; void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position + normal * uInfl, 1.); }';
  const XFRAG = `precision highp float; uniform sampler2D tDepth; uniform vec2 uRes; uniform vec3 uColor; uniform float uAlpha;
    void main(){ float sd = texture2D(tDepth, gl_FragCoord.xy / uRes).x; if (gl_FragCoord.z <= sd + 0.0003) discard; gl_FragColor = vec4(uColor, uAlpha); }`;
  let ghostMat = null, xDepth = null;
  const xmat = (color, infl, add) => new THREE.ShaderMaterial({ vertexShader: XVERT, fragmentShader: XFRAG, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: { tDepth: { value: null }, uRes: { value: new THREE.Vector2(1, 1) }, uColor: { value: new THREE.Color(color) }, uAlpha: { value: 0 }, uInfl: { value: infl } } });
  const XA = { halo2: 0.14, halo1: 0.24, fill: 0.3, line: 0.7 };
  const ensureGhostMat = () => {
    ghostMat ??= { halo2: xmat(0xffffff, 0.10, true), halo1: xmat(0xffffff, 0.045, true), fill: xmat(0x2a2c30, 0, false), line: xmat(0xffffff, 0, false) };
    if (!xDepth) { xDepth = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: true, depthTexture: new THREE.DepthTexture(4, 4) }); xDepth.depthTexture.type = THREE.UnsignedIntType; }
    if (xDepth.width !== bigView.w || xDepth.height !== bigView.h) xDepth.setSize(bigView.w, bigView.h);
    for (const m of Object.values(ghostMat)) { m.uniforms.tDepth.value = xDepth.depthTexture; m.uniforms.uRes.value.set(bigView.w, bigView.h); }
  };
  let ghost = null, ghostFor = -1, ghostA = 0;
  function ghostOf(i) {
    if (ghostFor === i && ghost) return ghost;
    if (ghost) root.remove(ghost);
    ghost = new THREE.Group(); ghost.matrixAutoUpdate = false; ghost.frustumCulled = false; ghostFor = i;
    const c = drones[i].g.clone(true); c.position.set(0, 0, 0); c.rotation.set(0, 0, 0); c.scale.set(1, 1, 1); ghost.add(c);
    const meshes = []; c.traverse((o) => { o.layers.set(1); o.frustumCulled = false; if (o.isSprite) o.visible = false; if (o.isMesh) meshes.push(o); });
    const add = (m, geo, mat, ord, Cls = THREE.Mesh) => { const o = new Cls(geo, mat); o.layers.set(1); o.renderOrder = ord; o.frustumCulled = false; m.add(o); };
    for (const m of meshes) {
      add(m, m.geometry, ghostMat.halo2, 58); add(m, m.geometry, ghostMat.halo1, 59);
      m.material = ghostMat.fill; m.renderOrder = 60;
      add(m, new THREE.EdgesGeometry(m.geometry, 30), ghostMat.line, 61, THREE.LineSegments);
    }
    ghost.visible = false; root.add(ghost); return ghost;
  }
  /** is something taller than the drone between it and the camera? */
  function occluded(p, dir) {
    for (const o of obstacles()) for (let s = 0.4; s < 80; s += 0.4) { const x = p.x + dir.x * s, y = p.y + dir.y * s, z = p.z + dir.z * s; if (x > o.x0 && x < o.x1 && z > o.z0 && z < o.z1 && y < SLAB + o.h - 0.05) return true; }
    return false;
  }
  function xray(d, dir, dt) {
    ensureGhostMat();
    const hit = !!drones && !!drones[d.idx] && !!d.order && d.phase !== 'idle' && occluded({ x: d.x, y: d.y, z: d.z }, dir);
    ghostA = hit ? 1 : Math.max(0, ghostA - dt * 3);
    if (!drones?.[d.idx]) return () => {};
    const g = ghostOf(d.idx); g.matrix.copy(drones[d.idx].g.matrixWorld); g.matrixWorldNeedsUpdate = true; g.visible = ghostA > 0.01;
    for (const k in XA) ghostMat[k].uniforms.uAlpha.value = XA[k] * ghostA;
    return () => { g.visible = false; };   // the main view never draws it
  }
  let camFocus = null, camKey = '', camAt = 0;
  const resetFocus = () => { camFocus = null; };
  function renderBig(world, d, ctx2d, ix = 0, halfH = 8) {
    const W = ctx2d.canvas.width, H = ctx2d.canvas.height; bigView ??= makeView(W, H);
    if (bigView.w !== W || bigView.h !== H) { bigView.renderer.setSize(W, H, false); bigView.w = W; bigView.h = H; }
    const tg = focusOf(world, d), dir = DIRS[ix % 4], now = performance.now() / 1000, dts = Math.min(0.25, now - camAt), key = `${world.state.seed ?? ''}:${d.id}`;
    if (!camFocus || key !== camKey || Math.hypot(tg.x - camFocus.x, tg.y - camFocus.y, tg.z - camFocus.z) > 12) { camFocus = { ...tg }; camKey = key; }
    else { const k = 1 - Math.exp(-Math.min(0.25, now - camAt) * 5); camFocus.x += (tg.x - camFocus.x) * k; camFocus.y += (tg.y - camFocus.y) * k; camFocus.z += (tg.z - camFocus.z) * k; }
    camAt = now;
    faceFigures(dir); aim(bigView.cam, camFocus, halfH, W / H, dir);   // the view angle changes only when the user asks for it
    const hideGhost = xray(d, dir, dts), restore = hideMain();
    if (ghost?.visible && drones?.[d.idx]) {   // depth of the world without this drone, for the per-pixel "is it covered?" test
      const dg = drones[d.idx].g, was = dg.visible, r = bigView.renderer; dg.visible = false; bigView.cam.updateMatrixWorld();
      r.setRenderTarget(xDepth); r.clear(); r.render(scene, bigView.cam); r.setRenderTarget(null); dg.visible = was;
    }
    bigView.ink.render(scene, bigView.cam); restore(); hideGhost(); ctx2d.drawImage(bigView.canvas, 0, 0, W, H); return bigView.cam;
  }
  const setMainOnly = (list) => { mainOnly = list.filter(Boolean); };
  const projectWith = (cam, p, w, h) => { const v = new THREE.Vector3(p.x, p.y ?? SLAB, p.z).project(cam); return { x: (v.x + 1) / 2 * w, y: (1 - v.y) / 2 * h, front: v.z < 1 }; };
  const resetCache = () => dirCache.clear();
  // ---------- v3: the generated infrastructure in 3D (lockers, rooftop pads, yard spots, rooftop hubs) ----------
  const infra = new THREE.Group(); infra.name = 'drop points'; root.add(infra);
  const padM = new THREE.MeshBasicMaterial({ color: 0x141414, side: THREE.DoubleSide }), padLight = new THREE.MeshBasicMaterial({ color: 0x8d8d8d, side: THREE.DoubleSide });
  // drop points: a hand-inked × "sticker" (1930s cartoon style) over each spot, always facing the camera: black brush strokes in a
  // white rim with a black outline (white alone would vanish on the white ground), an ink blot on the ground, a pop-in and a slow breath
  function inkTexture(seed) {
    const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
    let r = seed * 9301 + 49297; const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
    const stroke = (x0, y0, x1, y1, w) => {   // a brush stroke: fat in the middle, tapered ends, a wobbly edge
      const n = 28, L = [], R = [], dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy), nx = -dy / len, ny = dx / len, bend = (rnd() - 0.5) * 14;
      for (let i = 0; i <= n; i++) { const t = i / n, taper = Math.pow(Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.9)), 0.6), ww = w * taper * (0.9 + rnd() * 0.2), bx = Math.sin(Math.PI * t) * bend;
        const cx = x0 + dx * t + nx * bx, cy = y0 + dy * t + ny * bx; L.push([cx + nx * ww, cy + ny * ww]); R.push([cx - nx * ww, cy - ny * ww]); }
      g.beginPath(); g.moveTo(...L[0]); for (const q of L.slice(1)) g.lineTo(...q); for (const q of R.reverse()) g.lineTo(...q); g.closePath();
    };
    const s0 = r;
    const draw = (fill, grow) => { r = s0; g.fillStyle = fill; g.strokeStyle = fill; g.lineWidth = grow; g.lineJoin = 'round'; g.lineCap = 'round';
      stroke(58 + rnd() * 8, 60 + rnd() * 8, 196 - rnd() * 8, 194 - rnd() * 8, 20); g.fill(); if (grow) g.stroke();
      stroke(196 - rnd() * 8, 58 + rnd() * 8, 60 + rnd() * 8, 196 - rnd() * 8, 18); g.fill(); if (grow) g.stroke(); };
    g.save(); g.translate(7, 8); draw('#141414', 40); g.restore();   // hard offset shadow
    draw('#141414', 40);                                               // black outline
    draw('#ffffff', 26);                                               // white rim
    draw('#141414', 0);                                                // the ink
    g.fillStyle = '#ffffff'; g.beginPath(); g.ellipse(104, 98, 9, 4.5, -0.8, 0, 7); g.fill();   // a cartoon highlight
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  }
  const inkTex = [1, 2, 3].map(inkTexture);
  const blotM = new THREE.MeshBasicMaterial({ color: 0x141414, transparent: true, opacity: 0.85, side: THREE.DoubleSide });
  let marks = [];
  function inkMark(k, size) {
    const g = new THREE.Group();
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: inkTex[k % 3], transparent: true, alphaTest: 0.5, depthWrite: true })); sp.scale.set(size, size, 1); sp.position.y = size * 0.6; g.add(sp);
    const blot = new THREE.Mesh(new THREE.CircleGeometry(size * 0.2, 20), blotM); blot.rotation.x = -Math.PI / 2; blot.scale.set(1, 0.8, 1); blot.position.y = 0.06; g.add(blot);
    return { g, sp, blot, size, phase: k * 1.37 };
  }
  /** pop: the marks pop in one after another, nearest the hub first, over ~1.6 s */
  function syncInfra(points = [], hubs = [], { pop = false } = {}) {
    while (infra.children.length) { const c = infra.children.pop(); c.traverse((o) => { o.geometry?.dispose?.(); if (o.isSprite) o.material.dispose(); }); }
    marks = [];
    const now = performance.now() / 1000, order = [...points].sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
    order.forEach((p, i) => {
      const y = SLAB + (p.y ?? 0), m = inkMark(i, p.type === 'rooftop' ? 3.6 : p.type === 'locker' ? 2.6 : 2.8), g = new THREE.Group(); g.add(m.g);
      if (p.type === 'locker') { m.g.position.z = 0.4; const body = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.75, 0.55), M.light); body.position.set(0, 0.375, -1.4); body.castShadow = true; g.add(body); }
      g.position.set(p.x, y, p.z); infra.add(g);
      m.at = pop ? now + i / Math.max(1, order.length - 1) * 1.6 : -1; marks.push(m);
    });
    for (const h of hubs) if (h.roof) { const plate = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.08, 3.6), M.mid); plate.position.set(h.x, SLAB + h.y + 0.04, h.z); infra.add(plate); }
    animateInfra(now);
  }
  const easeBack = (k) => { const c1 = 2.2, c3 = c1 + 1; return 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2); };   // overshoots, then settles
  function animateInfra(now = performance.now() / 1000, zoomK = 1) {
    for (const m of marks) {
      const k = m.at < 0 ? 1 : (now - m.at) / 0.42;
      if (k <= 0) { m.sp.visible = false; m.blot.visible = false; continue; }
      m.sp.visible = true; m.blot.visible = true;
      const popS = k >= 1 ? 1 : Math.max(0.01, easeBack(k)), br = Math.sin(now * 2.3 + m.phase);
      const sz = m.size * zoomK, sc = sz * popS * (1 + 0.035 * br);
      m.sp.scale.set(sc, sc * (1 - 0.03 * br), 1); m.sp.position.y = sz * 0.6 + sz * 0.07 * br;   // a slow bob and squash
      m.blot.scale.set(popS * (1 - 0.06 * br), popS * 0.8 * (1 - 0.06 * br), 1);
    }
  }
  /** forget every actor mesh (a new world, possibly with another fleet size) */
  function clear() {
    for (const h of drones ?? []) root.remove(h.g, h.parcel, h.tether);
    drones = null;
    for (const m of [...agentMeshes.values(), ...cars.values(), ...parcels.values(), ...birds]) root.remove(m);
    for (const v of clouds.values()) root.remove(v.pts);
    agentMeshes.clear(); cars.clear(); parcels.clear(); clouds.clear(); birds.length = 0;
    for (const t of trailState) for (const k of ['solid', 'dash']) if (t?.[k]) { trails.remove(t[k]); t[k].geometry.dispose(); }
    trailState.length = 0; target.visible = false; backup.visible = false; sensorRing.visible = false;
  }
  return { sync, syncTrails, trails, renderCell, renderBig, resetFocus, projectWith, setMainOnly, resetCache, root, ISO, syncInfra, animateInfra, clear };
}
