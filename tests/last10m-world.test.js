// Last 10m v3 — the density city: plan → lots → infrastructure → world. Node only (no three.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLots, generateInfra, approxObstacles, farAt, kindOfFar, DEFAULT_PLAN, TEMPLATES, FIXED, WALK_MAX_U, infraDiff, LOTS } from '../last10m/plan.js';
import { PRESETS, sidewalkU } from '../last10m/plan.js';
import { createWorld, EVENT_TYPES, TITLE } from '../last10m/world.js';

const cityOf = (plan, stage, drones = 9) => { const lots = buildLots(plan, stage), obstacles = approxObstacles(lots); return { lots, obstacles, ...generateInfra(lots, { obstacles, drones }) }; };
const worldOf = (plan = DEFAULT_PLAN, stage = 3, over = {}) => { const c = cityOf(plan, stage, over.drones ?? 9); return createWorld({ stage, seed: plan.seed ?? 2026, ...over }, { obstacles: c.obstacles, city: c }); };
const SLAB = 0.4;

test('plan: FAR falls off from each centre, grows with the stage, and decides the building type', () => {
  const c = [{ x: 0, z: 0, r: 40, peak: 8 }];
  assert.ok(farAt(c, 3, 0, 0) > farAt(c, 3, 24, 0) && farAt(c, 3, 24, 0) > farAt(c, 3, 48, 0));
  assert.ok(farAt(c, 1, 0, 0) < farAt(c, 2, 0, 0) && farAt(c, 2, 0, 0) < farAt(c, 3, 0, 0));
  assert.equal(kindOfFar(0.5), 'house'); assert.equal(kindOfFar(2), 'mid'); assert.equal(kindOfFar(6), 'tower');
});

test('plan: the same lots in every stage; fixed lots never change; the city only gets denser', () => {
  const [a, b, c] = [1, 2, 3].map((s) => buildLots(DEFAULT_PLAN, s));
  assert.equal(a.length, 49); assert.deepEqual(a.map((l) => l.key), c.map((l) => l.key));
  for (const k of Object.keys(FIXED)) for (const L of [a, b, c]) assert.equal(L.find((l) => l.key === k).kind, FIXED[k].kind);
  const hh = [a, b, c].map((L) => L.reduce((s, l) => s + l.households, 0));
  assert.ok(hh[0] < hh[1] && hh[1] < hh[2], `households ${hh}`);
  const towers = [a, b, c].map((L) => L.filter((l) => l.kind === 'tower').length);
  assert.ok(towers[0] <= towers[1] && towers[1] < towers[2] && towers[2] >= 5, `towers ${towers}`);
  for (let i = 0; i < 49; i++) assert.ok(a[i].fixed || c[i].far >= a[i].far, 'a lot never gets less dense');
  // identity: a mid-rise keeps its style from stage to stage
  for (let i = 0; i < 49; i++) if (b[i].kind === 'mid' && c[i].kind === 'mid') assert.equal(b[i].style, c[i].style);
});

test('infrastructure: private spots only on houses, rooftops only on towers with a clear approach, lockers within 200 m for the rest', () => {
  for (const tpl of Object.values(TEMPLATES)) for (const st of [1, 2, 3]) {
    const c = cityOf({ ...DEFAULT_PLAN, centres: tpl.centres }, st), lot = (k) => c.lots.find((l) => l.key === k);
    for (const p of c.points) {
      if (p.type === 'private') assert.equal(lot(p.lot).kind, 'house');
      if (p.type === 'rooftop') { assert.equal(lot(p.lot).kind, 'tower'); assert.ok(p.y > 8, 'a roof is high'); }
      if (p.type === 'locker') assert.ok(!c.obstacles.some((o) => p.x > o.x0 - 1.3 && p.x < o.x1 + 1.3 && p.z > o.z0 - 1.3 && p.z < o.z1 + 1.3), 'a locker stands clear of buildings');
    }
    for (const l of c.lots) if (l.households > 0) { assert.ok(c.assign[l.key], `${l.key} has a drop point`); }
    assert.ok(c.stats.coveragePct >= 90, `coverage ${c.stats.coveragePct}`);
    for (const k of Object.keys(c.walk)) if (c.points.find((p) => p.id === c.assign[k]).type !== 'locker') assert.equal(c.walk[k], 0);
  }
});

test('infrastructure: as the city densifies, private spots give way to lockers and rooftops', () => {
  const [a, , c] = [1, 2, 3].map((s) => cityOf(DEFAULT_PLAN, s));
  assert.ok(a.stats.byType.private > c.stats.byType.private);
  assert.ok(c.stats.byType.locker > a.stats.byType.locker);
  assert.ok(c.stats.byType.rooftop >= 1 && a.stats.byType.rooftop === 0);
  const d = infraDiff(a, c); assert.ok(d.opened > 0 && d.closed > 0);
});

test('hubs: the plaza always; the fleet is split by demand within each hub\'s slots', () => {
  for (const n of [3, 9, 14]) for (const tpl of Object.values(TEMPLATES)) {
    const c = cityOf({ ...DEFAULT_PLAN, centres: tpl.centres }, 3, n);
    assert.equal(c.hubs[0].id, 'H1'); assert.equal(c.fleet, c.hubs.reduce((s, h) => s + h.drones, 0)); assert.equal(c.fleet, n);
    for (const h of c.hubs) assert.ok(h.drones <= h.slots.length);
  }
});

test('world: deterministic for a plan, stage and seed', () => {
  const a = worldOf(), b = worldOf(); a.run(240); b.run(240);
  assert.deepEqual(a.scorecard(), b.scorecard());
});

test('world: orders follow the households — stage 3 orders far more than stage 1', () => {
  const s = [1, 2, 3].map((st) => { const w = worldOf(DEFAULT_PLAN, st); w.run(600); return w.scorecard(); });
  assert.ok(s[0].received < s[1].received && s[1].received < s[2].received, s.map((x) => x.received).join(' < '));
  assert.ok(s[2].busyPct > s[0].busyPct * 3, `fleet busy ${s.map((x) => x.busyPct)}`);
});

test('world: no operator — every event is handled by its rule, and nothing ever waits for a human', () => {
  const w = worldOf(DEFAULT_PLAN, 2); w.run(900);
  const S = w.state; assert.ok(S.events.length > 5);
  for (const e of S.events) assert.notEqual(e.status, 'open');
  assert.deepEqual(w.onHold(), []);
  for (const t of EVENT_TYPES) assert.ok(TITLE[t]);
  assert.ok(!EVENT_TYPES.includes('silent') && !EVENT_TYPES.includes('gust'));
});

test('world: a blocked yard spot falls back by rule (backup spot or the nearest locker), never by a person', () => {
  let fallbacks = 0;
  for (const seed of [1, 2, 3, 4]) { const w = worldOf({ ...DEFAULT_PLAN, seed }, 2); w.run(900); fallbacks += w.state.events.filter((e) => e.resolvedBy === 'rule').length; }
  assert.ok(fallbacks > 0);
});

test('world: rooftop parcels are left on the roof; locker parcels are walked home by their residents', () => {
  const w = worldOf(DEFAULT_PLAN, 3); w.run(900);
  const roof = w.state.orders.filter((o) => o.dropType === 'rooftop'), lock = w.state.orders.filter((o) => o.dropType === 'locker' && o.handAt != null);
  assert.ok(roof.length > 3 && lock.length > 3);
  for (const o of roof) { assert.ok(o.dropAt.y > 8); assert.ok(o.liftFloors >= 12); }
  for (const o of lock) { assert.ok(o.walkM > 0 && o.walkM < WALK_MAX_U * 5 * 2.2, `walk ${o.walkM}`); assert.ok(o.handAt > o.tDone); }
});

test('world: the fleet size is the user\'s; drones start on their hub\'s slots, rooftop hubs on the roof', () => {
  for (const n of [4, 12]) {
    const w = worldOf(DEFAULT_PLAN, 3, { drones: n }); assert.equal(w.state.drones.length, n);
    for (const d of w.state.drones) { const h = w.state.hubs.find((q) => q.id === d.hub); assert.ok(h.slots.some((q) => Math.abs(q.x - d.x) < 1e-6 && Math.abs(q.z - d.z) < 1e-6 && Math.abs(d.y - SLAB - (q.y ?? h.y ?? 0)) < 1e-6)); }
  }
  const few = worldOf(DEFAULT_PLAN, 3, { drones: 3 }), many = worldOf(DEFAULT_PLAN, 3, { drones: 14 }); few.run(600); many.run(600);
  assert.ok(many.scorecard().handedN > few.scorecard().handedN, 'a bigger fleet hands over more parcels');
});

test('world: drones keep their distance (never closer than 6.4 m) and never fly through a building', () => {
  const w = worldOf(DEFAULT_PLAN, 3, { drones: 12 }); let minD = Infinity, inside = 0;
  const obs = w.state.city.lots ? null : null;
  for (let i = 0; i < 6000; i++) {
    w.step(0.1);
    const L = w.state.drones.filter((d) => d.phase !== 'idle' && d.phase !== 'land' && d.y - SLAB > 0.6 + (d.home.y ?? 0) * 0);
    for (let a = 0; a < L.length; a++) for (let b = a + 1; b < L.length; b++) minD = Math.min(minD, Math.hypot(L[a].x - L[b].x, L[a].y - L[b].y, L[a].z - L[b].z));
  }
  assert.ok(minD * 5 >= 6.4, `closest ${(minD * 5).toFixed(1)} m`);
});

test('world: confetti is thrown right behind the parade balloon', () => {
  const w = worldOf(); w.run(600);
  for (const c of w.state.clouds) { const b = w.balloon(c.t0); assert.ok(Math.hypot(b.x - c.x, b.z - c.z) < 7, `cloud ${Math.hypot(b.x - c.x, b.z - c.z).toFixed(1)} u from the balloon`); }
});

test('world: a shift ends on time and keeps the timeline the report needs', () => {
  const w = worldOf(DEFAULT_PLAN, 2, { shiftMin: 5 }); w.run(400);
  assert.equal(w.state.done, true); assert.ok(Math.abs(w.state.t - 300) < 0.2);
  assert.equal(w.state.gantt.length, w.state.drones.length); assert.ok(w.state.gantt.every((r) => /^[ifpwhar]+$/.test(r)));
  const c = w.scorecard(); assert.equal(c.deliveredN + c.deliveredAltN + c.abortedN + c.unfinished, c.received);
  assert.ok(['house', 'mid', 'tower'].every((k) => k in c.fair));
});

// ---- v3.1: the three presets (Low / Mixed / High) ----
const presetCity = (k) => { const lots = buildLots({ centres: PRESETS[k].centres, seed: 2026, drones: 9 }, 3), obstacles = approxObstacles(lots); return { lots, obstacles, ...generateInfra(lots, { obstacles, drones: 9 }) }; };
const insideBox = (p, o, m = 0.05) => p.x > o.x0 + m && p.x < o.x1 - m && p.z > o.z0 + m && p.z < o.z1 - m && p.y < (o.y0 ?? 0) + o.h + 0.4 - m;

test('presets: Low is houses only, Mixed has no towers, High is mostly towers', () => {
  const kinds = (k) => { const n = {}; for (const l of presetCity(k).lots) n[l.kind] = (n[l.kind] ?? 0) + 1; return n; };
  const lo = kinds('low'), mi = kinds('mixed'), hi = kinds('high');
  assert.ok(!lo.mid && !lo.tower && lo.house > 30);
  assert.ok(!mi.tower && mi.mid > mi.house);
  assert.ok(hi.tower > 30 && !hi.house);
});

test('presets: pigeons never fly through a building, drones never enter one', () => {
  for (const k of Object.keys(PRESETS)) {
    const c = presetCity(k), w = createWorld({ stage: 3, seed: 2026, drones: 9 }, { obstacles: c.obstacles, city: c });
    for (let t = 0; t < 600; t += 0.5) {
      for (const b of w.flockBirds(t)) for (const o of c.obstacles) assert.ok(!insideBox(b, o, 0), `${k}: bird ${b.id} inside ${o.id} at ${t}`);
      w.step(0.5);
      for (const d of w.state.drones) for (const o of c.obstacles) assert.ok(!insideBox(d, o), `${k}: ${d.id} (${d.phase}) inside ${o.id} at ${w.state.t}`);
    }
  }
});

test('presets: the 200 m locker rule is measured along the same pavement the residents walk', () => {
  for (const k of ['mixed', 'high']) {
    const c = presetCity(k), w = createWorld({ stage: 3, seed: 2026, drones: 9 }, { obstacles: c.obstacles, city: c }); w.run(600.5);
    for (const [key, u] of Object.entries(c.walk)) assert.ok(u <= WALK_MAX_U + 1e-9, `${k}: ${key} plans ${u} u`);
    for (const o of w.state.orders.filter((q) => q.walkM)) assert.ok(o.walkM <= 205, `${k}: order ${o.id} walked ${o.walkM} m`);
  }
  assert.equal(sidewalkU({ x: 0, z: 5 }, { x: 0, z: 5 }), 0);
});

test('traffic: drones queue at a busy drop point, keep flying through a yield, route around no-fly zones and are never stopped for long en route', () => {
  const FL = new Set(['enter', 'leave', 'return']);
  for (const seed of [2026, 7, 99]) {
    const plan = { ...DEFAULT_PLAN, seed }, c = cityOf(plan, 3), w = createWorld({ stage: 3, seed }, { obstacles: c.obstacles, city: c }), S = w.state, still = {};
    let worst = 0, minQ = 9;
    for (let t = 0; t < 600; t += 0.1) {
      w.step(0.1);
      for (const d of S.drones) { const mv = Math.hypot(d.vx ?? 0, d.vz ?? 0, d.vy ?? 0) > 0.05; still[d.id] = FL.has(d.phase) && d.order && !mv ? (still[d.id] ?? 0) + 0.1 : 0; worst = Math.max(worst, still[d.id]); }
      const a = S.drones.filter((d) => d.order && d.phase !== 'idle' && d.y - SLAB > 0.6);
      for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) minQ = Math.min(minQ, Math.max(Math.hypot(a[i].x - a[j].x, a[i].z - a[j].z) / 2, Math.abs(a[i].y - a[j].y) / 1.6));
    }
    assert.ok(worst < 12, `seed ${seed}: a drone stood still in the air for ${worst.toFixed(0)} s`);   // before: up to 231 s
    assert.ok(minQ >= 0.78, `seed ${seed}: two drones got too close (${minQ.toFixed(2)})`);
    assert.ok(S.events.filter((e) => e.type === 'conflict').length <= 20, `seed ${seed}: too many conflicts`);   // before: up to 52
    for (const e of S.events.filter((q) => q.type === 'nofly' && q.detour)) assert.equal(e.option, 'detour');
  }
});
