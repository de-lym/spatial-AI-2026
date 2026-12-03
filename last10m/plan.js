// Last 10m v3 — the density city.
// The user places density centres on a plan of the city's 7 × 7 lots. Every lot's FAR follows from those centres; the same plan is
// played in three stages (15 %, 50 %, 100 % of the centres' strength), so one city grows from houses to towers on fixed lots and roads.
// From the lots, fixed rules generate the delivery infrastructure: shops, hubs and drop points (private yard spots, rooftops, ground
// lockers). Pure and deterministic: no three.js, testable in node.

export const SCALE_M = 5;                 // 1 scene unit = 5 m
export const LOT_PITCH = 16, LOT_HALF = 5.85, PAD_DZ = 5.1, FLOOR_U = 0.75;
export const LOTS = []; for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) LOTS.push({ i, j, cx: i * LOT_PITCH, cz: j * LOT_PITCH, key: `${i * LOT_PITCH},${j * LOT_PITCH}` });
export const ROADS = [-56, -40, -24, -8, 8, 24, 40, 56];
export const STAGES = [1, 2, 3];
export const STAGE_SCALE = { 1: 0.15, 2: 0.5, 3: 1 };
export const STAGE_NAME = { 1: 'Low', 2: 'Mixed', 3: 'Tall' };
export const BASE_FAR = 0.4;
export const FAR_MID = 1.2, FAR_TOWER = 3.2;        // below 1.2: houses · 1.2–3.2: 4–8 floors · 3.2 and above: towers
export const WALK_MAX_U = 40;                       // 200 m: the farthest a resident should walk to a drop point
export const LOCKER_CAP_HH = 160;                   // households one ground locker can serve
// the plaza: ten slots on the ground (clear of the four plaza trees and the tower), four more on the Dispatch Tower's roof
export const HUB_SLOTS_CENTRAL = [[-2.8, -5.2], [0, -5.2], [2.8, -5.2], [-2.8, 5.2], [0, 5.2], [2.8, 5.2], [-5.2, -1.4], [-5.2, 1.4], [5.2, -1.4], [5.2, 1.4]].map(([x, z]) => ({ x, z, y: 0 }))
  .concat([[-1.3, -1.3], [1.3, -1.3], [-1.3, 1.3], [1.3, 1.3]].map(([x, z]) => ({ x, z, y: 12.8 })));
export const FLEET_MAX = 14;
export const ROOF_HUB_SLOTS = 4;

// fixed lots: the dispatch plaza, two sensitive facilities and the parks never change with the plan
export const FIXED = { '0,0': { kind: 'hub', name: 'Central Plaza (launch hub)' }, '16,0': { kind: 'civic', name: 'Civic Hall' }, '-16,0': { kind: 'care', name: 'Care Centre' },
  '-32,32': { kind: 'park', name: 'Linden Park' }, '32,-32': { kind: 'park', name: 'Maple Green' }, '-48,-16': { kind: 'pond', name: 'Mirror Pond' }, '48,16': { kind: 'park', name: 'Cedar Court' } };
export const isFixed = (key) => !!FIXED[key];

export const DEFAULT_PLAN = { centres: [{ x: -8, z: -8, r: 46, peak: 9 }, { x: 36, z: 36, r: 28, peak: 6 }], drones: 9, seed: 2026, memory: 'retained' };
export const TEMPLATES = {
  single: { label: 'Single core', centres: [{ x: 0, z: 0, r: 52, peak: 9 }] },
  twin: { label: 'Two cores', centres: [{ x: -8, z: -8, r: 46, peak: 9 }, { x: 36, z: 36, r: 28, peak: 6 }] },
  street: { label: 'Main street', centres: [{ x: -40, z: -8, r: 24, peak: 6 }, { x: -8, z: -8, r: 26, peak: 8 }, { x: 24, z: -8, r: 26, peak: 8 }, { x: 52, z: -8, r: 20, peak: 6 }] },
  scattered: { label: 'Scattered', centres: [{ x: -36, z: -36, r: 20, peak: 6 }, { x: 36, z: -20, r: 20, peak: 6 }, { x: -24, z: 36, r: 20, peak: 6 }, { x: 40, z: 44, r: 18, peak: 5 }] },
};

/** v3.1: the city is set by its density centres alone; three starting layouts */
export const PRESETS = {
  low: { label: 'Low', centres: [{ x: -8, z: -8, r: 40, peak: 0.6 }, { x: 32, z: 32, r: 30, peak: 0.6 }] },
  mixed: { label: 'Mixed', centres: [{ x: -8, z: -8, r: 80, peak: 2.5 }, { x: 36, z: 36, r: 40, peak: 1.5 }] },
  high: { label: 'High', centres: [{ x: -8, z: -8, r: 90, peak: 10 }, { x: 36, z: 36, r: 46, peak: 7 }] },
};
/** the density steps a centre can take (its peak FAR above the base) */
export const LEVELS = [0.6, 1.5, 2.5, 4, 5.5, 7, 8.5, 10];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** the tallest building a centre of this density grows on its own lot */
export function floorsOfPeak(peak) { const far = BASE_FAR + peak; return far < FAR_MID ? 2 : far < FAR_TOWER ? clamp(Math.round(2.4 + far * 1.9), 4, 8) : clamp(Math.round(far * 3.4), 12, 28); }
const smooth = (k) => k * k * (3 - 2 * k);
/** a lot's own stable random number (its "identity": the same lot keeps the same style in every stage) */
export function lotHash(key, seed = 0, salt = 0) { let h = 2166136261 ^ (seed * 31 + salt * 977); for (const ch of key) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15; return (h >>> 0) / 4294967296; }

/** FAR at a point: a base plus every centre's smooth falloff, scaled by the stage */
export function farAt(centres, stage, x, z) {
  let f = BASE_FAR; const s = STAGE_SCALE[stage] ?? 1;
  for (const c of centres) { const d = Math.hypot(x - c.x, z - c.z); if (d < c.r) f += c.peak * smooth(1 - d / c.r) * s; }
  return clamp(f, 0, 12);
}
export const kindOfFar = (f) => (f < FAR_MID ? 'house' : f < FAR_TOWER ? 'mid' : 'tower');

/** every lot of the city at one stage: kind, FAR, floors, height (u), households, style, shop */
export function buildLots(plan, stage) {
  const seed = plan.seed ?? 0, centres = plan.centres ?? [];
  const lots = LOTS.map((L) => {
    const fx = FIXED[L.key];
    if (fx) return { ...L, kind: fx.kind, name: fx.name, fixed: true, far: 0, floors: 0, h: 0, households: 0 };
    const far = farAt(centres, stage, L.cx, L.cz), kind = kindOfFar(far), r = lotHash(L.key, seed);
    const lot = { ...L, kind, far: +far.toFixed(2), fixed: false };
    if (kind === 'house') { lot.two = r < 0.5; lot.floors = 2; lot.h = lot.two ? 3.3 : 5.4; lot.households = lot.two ? 2 : 1; }
    else if (kind === 'mid') { lot.style = r < 0.5 ? 'block' : 'stack'; lot.floors = clamp(Math.round(2.4 + far * 1.9), 4, 8); lot.h = +(lot.floors * 0.95 + 0.4).toFixed(2); lot.households = lot.floors * 4; }
    else { lot.floors = clamp(Math.round(far * 3.4), 12, 28); lot.h = +Math.min(21.5, lot.floors * FLOOR_U).toFixed(2); lot.w = +(4.2 + r * 2).toFixed(2); lot.households = lot.floors * 6; }
    lot.name = `${kind === 'house' ? 'House' : kind === 'mid' ? 'Mid-rise' : 'Tower'} ${blockId(L.i, L.j)}`;
    return lot;
  });
  // shops: the built lots nearest each centre become commercial (ground-floor shops); more strength → more shops
  const s = STAGE_SCALE[stage] ?? 1, built = lots.filter((l) => !l.fixed);
  const shopKeys = new Set();
  for (const c of centres) {
    const k = 1 + Math.floor(c.peak * s / 3);
    built.filter((l) => !shopKeys.has(l.key)).sort((a, b) => Math.hypot(a.cx - c.x, a.cz - c.z) - Math.hypot(b.cx - c.x, b.cz - c.z)).slice(0, k).forEach((l) => shopKeys.add(l.key));
  }
  if (!shopKeys.size) { const l = built.sort((a, b) => Math.hypot(a.cx, a.cz) - Math.hypot(b.cx, b.cz))[0]; if (l) shopKeys.add(l.key); }
  // more people need more shops: about one per 150 households (at most 10); each extra one goes where the most households are
  // farthest from a shop, so the pick-ups spread over the city instead of every drone queuing over the same pad
  const homes = built.filter((l) => l.households > 0), totalHH = homes.reduce((a, l) => a + l.households, 0);
  const want = Math.min(10, Math.max(shopKeys.size, Math.round(totalHH / 150)));
  while (shopKeys.size < want) {
    const shopsNow = built.filter((l) => shopKeys.has(l.key)), gap = (l) => Math.min(...shopsNow.map((q) => Math.hypot(q.cx - l.cx, q.cz - l.cz)));
    const best = homes.filter((l) => !shopKeys.has(l.key)).map((l) => ({ l, score: homes.reduce((a, h) => a + (Math.hypot(h.cx - l.cx, h.cz - l.cz) < 24 ? h.households : 0), 0) * gap(l) })).sort((a, b) => b.score - a.score)[0];
    if (!best || gap(best.l) < 20) break; shopKeys.add(best.l.key);
  }
  for (const l of lots) if (shopKeys.has(l.key)) { l.shop = true; l.households = Math.round(l.households * 0.7); }
  return lots;
}
export const blockId = (i, j) => 'ABCDEFG'[i + 3] + (j + 4);

/** approximate building boxes for a lot set (the browser measures the real meshes; node tests use these) */
export function approxObstacles(lots) {
  const out = [];
  for (const l of lots) {
    const b = (w, d, h, ox = 0, oz = 0, name = l.name) => out.push({ id: `B-${l.key}-${out.length}`, name, lot: l.key, x0: l.cx + ox - w / 2, x1: l.cx + ox + w / 2, z0: l.cz + oz - d / 2, z1: l.cz + oz + d / 2, h });
    if (l.kind === 'house') { if (l.two) { b(3.6, 3.2, l.h, -3.1, -0.25); b(3.6, 3.2, l.h, 3.1, -0.25); } else b(5.8, 5.2, l.h, 0, -0.4); }
    else if (l.kind === 'mid') { if (l.style === 'block') b(8.6, 4.6, l.h, 0, -0.6); else b(6.4, 4.6, l.h, 0, 0.3); }
    else if (l.kind === 'tower') b(l.w, l.w, l.h, 0, 0);
    else if (l.kind === 'hub') b(5.6, 5.6, 12.8, 0, 0, 'Dispatch Tower');
    else if (l.kind === 'civic' || l.kind === 'care') b(5.4, 5.4, 3.6, 0, 0, l.name);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ infrastructure rules
const inBox = (o, x, z, m = 0) => x > o.x0 - m && x < o.x1 + m && z > o.z0 - m && z < o.z1 + m;
/** walking distance between two points along the street grid (Manhattan, with the step out to the street) */
/** the walk a resident actually makes: along a pavement lane 1.7 u off the road centre lines, then straight in to the spot
 *  (the same route the walkers in world.js take, so the 200 m rule and the measured walks agree) */
export const LANE = 1.7;
const nearestOf = (arr, v) => arr.reduce((b, r) => (Math.abs(r - v) < Math.abs(b - v) ? r : b), arr[0] ?? 0);
export function sidewalkPath(from, a, roadsX = ROADS, roadsZ = ROADS) {
  const g = { x: a.x, z: nearestOf(roadsZ.filter((r) => r > a.z), a.z + 2.9) - LANE }, pts = [];
  const rx = nearestOf(roadsX, from.x), rz = nearestOf(roadsZ, from.z);
  if (Math.abs(from.x - rx) < Math.abs(from.z - rz)) { const lx = rx + Math.sign(from.x - rx || 1) * LANE; pts.push({ x: lx, z: from.z }, { x: lx, z: g.z }); }
  else { const lz = rz + Math.sign(from.z - rz || 1) * LANE; pts.push({ x: from.x, z: lz }); if (Math.abs(lz - g.z) > 0.05) { const vx = nearestOf(roadsX, a.x), lx = vx + Math.sign(from.x - vx || 1) * LANE; pts.push({ x: lx, z: lz }, { x: lx, z: g.z }); } }
  pts.push(g, { x: a.x, z: a.z });
  return pts.filter((p, i) => (i === 0 ? Math.hypot(p.x - from.x, p.z - from.z) > 0.02 : Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z) > 0.02));
}
export function sidewalkU(from, a) { if (Math.abs(from.x - a.x) < 0.5 && Math.abs(from.z - a.z) < 0.5) return 0; let L = 0, q = from; for (const p of sidewalkPath(from, a)) { L += Math.hypot(p.x - q.x, p.z - q.z); q = p; } return L; }
export const walkU = (a, b) => (Math.abs(a.x - b.x) < 0.5 && Math.abs(a.z - b.z) < 0.5 ? 0 : Math.abs(a.x - b.x) + Math.abs(a.z - b.z));
const PARADE = [[-24, -40], [8, -40], [8, -8], [40, -8], [40, 24], [-24, 24], [-24, -40]];
function paradeDist(p) {
  let m = Infinity;
  for (let i = 1; i < PARADE.length; i++) { const [ax, az] = PARADE[i - 1], [bx, bz] = PARADE[i], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz, u = clamp(((p.x - ax) * dx + (p.z - az) * dz) / L2, 0, 1); m = Math.min(m, Math.hypot(p.x - ax - dx * u, p.z - az - dz * u)); }
  return m;
}

/**
 * generateInfra(lots, { obstacles, low, drones })
 *   points: { id, type: 'private' | 'rooftop' | 'locker', x, z, y (u above ground), lot, serves: [lotKey], households }
 *   hubs:   { id, x, z, y, roof, slots: [{x, z}], drones }
 *   shops:  { id, name, x, z, lot }
 *   assign: lotKey → pointId;  walk: lotKey → walking distance (u) to its point (0 for a private spot or own roof)
 */
export function generateInfra(lots, { obstacles = [], low = [], drones = 9 } = {}) {
  const byKey = new Map(lots.map((l) => [l.key, l]));
  const clearOfBuildings = (x, z, m = 1.3) => !obstacles.some((o) => inBox(o, x, z, m));
  const clearOfLow = (x, z, m = 0.9) => !low.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + m);
  const clearSpot = (x, z) => clearOfBuildings(x, z) && clearOfLow(x, z);
  const front = (l) => ({ x: l.cx, z: l.cz + PAD_DZ });
  const roofTop = (l) => { let h = 0, box = null; for (const o of obstacles) if (inBox(o, l.cx, l.cz, -0.01) || (o.lot === l.key)) { if (o.h > h) { h = o.h; box = o; } } return { h, box }; };
  const points = [], assign = {}, walk = {};

  // shops: the pickup pad at the front of each shop lot
  const shops = lots.filter((l) => l.shop).map((l, k) => ({ id: `S${k + 1}`, name: `Shop ${blockId(l.i, l.j)}`, x: l.cx, z: l.cz + PAD_DZ, lot: l.key }));

  // 1 · private spots: every house lot whose front yard is clear
  for (const l of lots) if (l.kind === 'house' && l.households > 0 && !l.shop) {   // a house that became a shop has its pickup pad in the yard: its people use a locker
    const f = front(l);
    if (clearSpot(f.x, f.z)) { const p = { id: `P-${l.key}`, type: 'private', x: f.x, z: f.z, y: 0, lot: l.key, serves: [l.key], households: l.households }; points.push(p); assign[l.key] = p.id; walk[l.key] = 0; }
  }
  // 2 · rooftops: every tower whose roof has a clear approach (no neighbour within one lot more than 2 u taller)
  for (const l of lots) if (l.kind === 'tower' && l.households > 0) {
    const { h, box } = roofTop(l); if (!box) continue;
    const blocked = lots.some((n) => n !== l && Math.abs(n.cx - l.cx) <= LOT_PITCH && Math.abs(n.cz - l.cz) <= LOT_PITCH && roofTop(n).h > h + 2);
    if (blocked) { l.roofBlocked = true; continue; }
    const p = { id: `R-${l.key}`, type: 'rooftop', x: (box.x0 + box.x1) / 2, z: (box.z0 + box.z1) / 2, y: h, lot: l.key, serves: [l.key], households: l.households, floors: l.floors };
    points.push(p); assign[l.key] = p.id; walk[l.key] = 0;
  }
  // 3 · ground lockers for everyone else, greedy: each new locker goes where it serves the most unserved households within 200 m,
  //     less a penalty for busy streets (the parade route) and for standing right under windows; one locker serves ≤ 160 households
  const need = () => lots.filter((l) => l.households > 0 && !assign[l.key]);
  const cand = [];
  for (const l of lots) {
    if (l.kind === 'hub' || l.kind === 'civic' || l.kind === 'care') continue;
    const spots = l.kind === 'park' || l.kind === 'pond' ? [[0, PAD_DZ], [-3.6, PAD_DZ], [3.6, PAD_DZ]] : [[-3.6, PAD_DZ], [3.6, PAD_DZ], [-4.6, 0], [4.6, 0]];
    for (const [dx, dz] of spots) { const x = l.cx + dx, z = l.cz + dz; if (clearSpot(x, z)) cand.push({ x, z, lot: l.key, park: l.kind === 'park' || l.kind === 'pond' }); }
  }
  const used = new Set();
  let guard = 0;
  while (need().length && guard++ < 60) {
    let best = null;
    for (const c of cand) {
      const ck = `${c.x},${c.z}`; if (used.has(ck)) continue;
      let hh = 0; const list = need().map((l) => ({ l, w: sidewalkU(front(l), c) })).filter((q) => q.w <= WALK_MAX_U).sort((a, b) => a.w - b.w);
      const take = []; for (const q of list) { if (hh + q.l.households > LOCKER_CAP_HH && take.length) continue; take.push(q); hh += q.l.households; }
      if (!take.length) continue;
      const windows = obstacles.some((o) => inBox(o, c.x, c.z, 2.2)) ? 0.85 : 1, busy = paradeDist(c) < 4 ? 0.8 : 1, park = c.park ? 1.08 : 1;
      const score = hh * windows * busy * park - take.reduce((s, q) => s + q.w, 0) * 0.02;
      if (!best || score > best.score) best = { c, take, hh, score };
    }
    if (!best) break;
    const { c, take, hh } = best; used.add(`${c.x},${c.z}`);
    const p = { id: `L-${points.filter((q) => q.type === 'locker').length + 1}`, type: 'locker', x: c.x, z: c.z, y: 0, lot: c.lot, serves: take.map((q) => q.l.key), households: hh };
    points.push(p); for (const q of take) { assign[q.l.key] = p.id; walk[q.l.key] = q.w; }
  }
  // anyone still unserved (nothing within 200 m) goes to the nearest locker, and counts as not covered
  const lockers = points.filter((p) => p.type === 'locker');
  for (const l of need()) {
    let pool = lockers.length ? lockers : cand.slice(0, 1).map((c) => { const p = { id: 'L-1', type: 'locker', x: c.x, z: c.z, y: 0, lot: c.lot, serves: [], households: 0 }; points.push(p); lockers.push(p); return p; });
    const p = pool.map((q) => ({ q, w: sidewalkU(front(l), q) })).sort((a, b) => a.w - b.w)[0];
    if (!p) continue;
    p.q.serves.push(l.key); p.q.households += l.households; assign[l.key] = p.q.id; walk[l.key] = p.w;
  }

  // hubs: the central plaza, plus a rooftop hub on a tall roof when the demand-weighted flight from the plaza gets long (> 175 m)
  const hubs = [{ id: 'H1', name: 'Central Plaza', x: 0, z: 0, y: 0, roof: false, slots: HUB_SLOTS_CENTRAL.map((q) => ({ ...q })) }];
  const demand = points.map((p) => ({ x: p.x, z: p.z, w: p.households }));
  const meanFlight = (hs) => { const W = demand.reduce((s, q) => s + q.w, 0) || 1; return demand.reduce((s, q) => s + q.w * Math.min(...hs.map((h) => Math.hypot(h.x - q.x, h.z - q.z))), 0) / W; };
  const dropRoofs = new Set(points.filter((q) => q.type === 'rooftop').map((q) => q.lot));   // a roof is a hub or a drop point, never both
  const roofs = lots.filter((l) => !dropRoofs.has(l.key) && (l.kind === 'tower' || (l.kind === 'mid' && l.floors >= 5))).map((l) => ({ l, ...roofTop(l) })).filter((r) => r.box && (r.box.x1 - r.box.x0) >= 4 && (r.box.z1 - r.box.z0) >= 4);
  while (hubs.length < 3 && meanFlight(hubs) > 35 && roofs.length) {
    let best = null;
    for (const r of roofs) { if (hubs.some((h) => h.lot === r.l.key)) continue; const x = (r.box.x0 + r.box.x1) / 2, z = (r.box.z0 + r.box.z1) / 2, m = meanFlight([...hubs, { x, z }]); if (!best || m < best.m) best = { r, x, z, m }; }
    if (!best || meanFlight(hubs) - best.m < 4) break;
    const { r, x, z } = best, s = Math.min(r.box.x1 - r.box.x0, r.box.z1 - r.box.z0) / 2 - 0.9;
    hubs.push({ id: `H${hubs.length + 1}`, name: `Rooftop hub ${blockId(r.l.i, r.l.j)}`, x, z, y: r.h, roof: true, lot: r.l.key, slots: [[-s, -s], [s, -s], [-s, s], [s, s]].map(([dx, dz]) => ({ x: x + dx, z: z + dz })) });
  }
  // drones per hub: by the demand nearest to each hub, within its slots; the plaza takes what is left
  const share = hubs.map(() => 0);
  for (const q of demand) { let bi = 0, bd = Infinity; hubs.forEach((h, i) => { const dd = Math.hypot(h.x - q.x, h.z - q.z); if (dd < bd) { bd = dd; bi = i; } }); share[bi] += q.w; }
  const W = share.reduce((a, b) => a + b, 0) || 1, cap = hubs.map((h) => h.slots.length);
  const n = Math.min(drones, cap.reduce((a, b) => a + b, 0));
  const alloc = hubs.map((h, i) => (i === 0 ? 0 : Math.min(cap[i], Math.round(n * share[i] / W))));
  alloc[0] = Math.min(cap[0], n - alloc.slice(1).reduce((a, b) => a + b, 0));
  let left = n - alloc.reduce((a, b) => a + b, 0); for (let i = 1; i < hubs.length && left > 0; i++) { const add = Math.min(left, cap[i] - alloc[i]); alloc[i] += add; left -= add; }
  hubs.forEach((h, i) => { h.drones = alloc[i]; });

  // coverage and walking figures
  const resLots = lots.filter((l) => l.households > 0), HH = resLots.reduce((s, l) => s + l.households, 0) || 1;
  const covered = resLots.filter((l) => (walk[l.key] ?? Infinity) <= WALK_MAX_U).reduce((s, l) => s + l.households, 0);
  const avgWalkU = resLots.reduce((s, l) => s + l.households * (walk[l.key] ?? 0), 0) / HH;
  return {
    points, hubs, shops, assign, walk, fleet: n,
    stats: { households: resLots.reduce((s, l) => s + l.households, 0), coveragePct: +(covered / HH * 100).toFixed(1), avgWalkM: +(avgWalkU * SCALE_M).toFixed(0), maxWalkM: Math.round(Math.max(0, ...resLots.map((l) => walk[l.key] ?? 0)) * SCALE_M),
      byType: { private: points.filter((p) => p.type === 'private').length, rooftop: points.filter((p) => p.type === 'rooftop').length, locker: points.filter((p) => p.type === 'locker').length }, roofsBlocked: lots.filter((l) => l.roofBlocked).length, hubs: hubs.length },
  };
}

/** what changed in the infrastructure from one stage to the next (points matched by place) */
export function infraDiff(prev, next) {
  const k = (p) => `${p.type}:${Math.round(p.x * 2)},${Math.round(p.z * 2)}`;
  const a = new Set((prev?.points ?? []).map(k)), b = new Set(next.points.map(k));
  return { opened: next.points.filter((p) => !a.has(k(p))).length, closed: (prev?.points ?? []).filter((p) => !b.has(k(p))).length, kept: next.points.filter((p) => a.has(k(p))).length };
}
