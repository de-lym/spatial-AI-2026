// Last 10m v3 — the density city. The user plays two roles: city planner (density centres on a plan of the city's lots) and fleet
// operator (how many drones). One plan is played in three stages, from houses to towers; fixed rules generate shops, hubs and drop
// points, and every event is handled by a rule — nobody sits at a console. Views: Plan · Map (the 3D city, live) · Memory (the
// record of each stage on the plan, with a zoomed replay). main.js builds and draws the city; this module runs everything on top.
import { createWorld, TITLE, TIER, EVENT_TYPES } from './world.js?v=12';
import { createStage } from './stage.js?v=12';
import { buildLots, generateInfra, approxObstacles, infraDiff, DEFAULT_PLAN, TEMPLATES, STAGE_NAME, STAGE_SCALE, FIXED, FLEET_MAX, SCALE_M, LOTS, LOT_HALF, PAD_DZ, kindOfFar, farAt } from './plan.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtT = (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const fmtN = (v, u = '') => (v == null || Number.isNaN(v) ? '—' : `${v}${u}`);
const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable: run without persistence */ } },
};
const TIER_COLOR = { 1: '#D93A26', 2: '#E8791B', 3: '#E3A11B' };
const INK = '#141414', MUTED = '#6E6C69', LIGHT = '#D9D5CD', SURF = '#F6F4EF';
const KIND_FILL = { house: '#E6E3DB', mid: '#A3A19B', tower: '#3B3A37', park: '#CBD6C0', pond: '#C3CCD3', hub: '#141414', civic: '#D9D5CD', care: '#D9D5CD' };
const SPEEDS = [4, 8, 16];
const SHIFT_MIN = 10;

const city = window.__sim;
if (!city) throw new Error('Last 10m: the city (main.js) did not start.');

// ---------------- state ----------------
let plan = { ...DEFAULT_PLAN, ...store.get('l10.v3.plan', {}) };
plan.centres = (plan.centres ?? DEFAULT_PLAN.centres).map((c) => ({ ...c }));
const memory = store.get('l10.v3.memory', {});
let prevReport = store.get('l10.v3.prev', null);          // the previous plan's results, for ▲ / ▼
let mode = 'map', selC = 0, speedIx = 1, running = false, showTrails = true, showKnow = false, scoreOpen = false;
let built = null;                                          // { stage, sig, lots, data, infra }
let run = null, lastRun = null;                                            // { kind: 'watch' | 'instant', cur, stages: { [s]: { built, world, card } }, done }
let world = null;                                          // the world on screen (the live one in Map)
let memStage = 1, replay = null, uiClock = 0, memClock = 0, logSig = '', previewTimer = 0;

// ---------------- building a stage: geometry (main.js) → measured obstacles → infrastructure rules ----------------
const planSig = (p, s) => JSON.stringify([p.centres.map((c) => [Math.round(c.x), Math.round(c.z), Math.round(c.r), c.peak]), p.seed, p.drones, s]);
/** put a built stage on screen (geometry, route cache, drop-point markers); a no-op when it is already there */
function useBuilt(b) {
  if (built === b || built?.sig === b.sig) { built = b; return b; }
  city.buildPlanCity(b.lots); planCache.clear(); stage.resetCache(); stage.syncInfra(b.infra.points, b.infra.hubs);
  built = b; return b;
}
function buildStage(s, p = plan) {
  const sig = planSig(p, s); if (built && built.sig === sig) return built;
  const lots = buildLots(p, s);
  city.buildPlanCity(lots);
  const data = city.exportCity();
  const infra = generateInfra(lots, { obstacles: data.obstacles, low: data.low, drones: p.drones });
  planCache.clear(); stage.resetCache(); stage.syncInfra(infra.points, infra.hubs);
  built = { stage: s, sig, lots, data, infra };
  return built;
}
function makeWorld(b, p = run?.plan ?? plan) {
  return createWorld({ stage: b.stage, seed: p.seed, memory: p.memory, drones: p.drones, shiftMin: SHIFT_MIN },
    { obstacles: b.data.obstacles, low: b.data.low, roads: b.data.roads, tiles: b.data.tiles, memory, plan: planner, city: { lots: b.lots, ...b.infra } });
}
// the AIRSPACE route planner decides every leg (building volumes + clearance, restricted volumes, landing columns); cached per city
const planCache = new Map();
function planner(from, to, opts) {
  const r1 = (v) => Math.round(v * 20) / 20, key = `${built?.sig}|${r1(from.x)},${r1(from.y)},${r1(from.z)}>${r1(to.x)},${r1(to.y)},${r1(to.z)}|${opts?.base ?? ''}`;
  if (planCache.has(key)) return planCache.get(key);
  const r = city.planRoute(from, to, opts); const out = r?.ok ? { ok: true, pts: r.pts } : { ok: false };
  if (planCache.size > 4000) planCache.clear(); planCache.set(key, out); return out;
}

// ---------------- 3D ----------------
const stage = createStage({ scene: city.scene, couriers: city.S.couriers, obstacles: () => city.world.obstacles });
{ const cam = city.camera, ctl = city.controls; ctl.target.set(0, 0, 4); cam.position.set(60, 52, 64); cam.zoom = 0.4; cam.updateProjectionMatrix(); ctl.update(); ctl.saveState?.(); }
stage.setMainOnly([stage.trails]);
city.S.layers.rest = false; city.S.layers.perm = false; city.S.layers.cand = false; city.S.layers.sel = false;
const hideAirspaceDrones = () => city.S.couriers.forEach((c) => { c.mesh.visible = false; if (c.label) c.label.visible = false; if (c.halo) c.halo.visible = false; });

// ---------------- icons ----------------
const EV_ICON = {
  ped: '<circle cx="12" cy="5" r="2.2"/><path d="M12 8v6l-3 7M12 14l3 7M8 11h8"/>', dog: '<path d="M4 12h10l3-4h3v3l-2 2v7M6 12v8M14 12v8M4 12 3 9"/>', car: '<path d="M3 15v-3l2-5h14l2 5v3zM6 18v-3M18 18v-3"/>',
  pigeon: '<path d="M2 11c3-3 5-3 7 0 2-3 4-3 7 0M9 17c2-2 3-2 5 0 2-2 3-2 5 0"/>', conflict: '<path d="M5 5l14 14M19 5 5 19"/>', nofly: '<circle cx="12" cy="12" r="8"/><path d="M6 6l12 12"/>',
  occluded: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2 2M16 16l2 2M6 18l2-2M16 8l2-2"/>',
};
const evIcon = (t, size = 20) => `<span class="evi" style="background:${TIER_COLOR[TIER[t] ?? 2]};width:${size}px;height:${size}px"><svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${EV_ICON[t] ?? ''}</svg></span>`;
const svgEvIcon = (t, x, y, r) => `<g transform="translate(${x},${y})"><circle r="${r}" fill="${TIER_COLOR[TIER[t] ?? 2]}" stroke="#fff" stroke-width="${r * 0.18}"/><g transform="scale(${r / 13}) translate(-12,-12)" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">${EV_ICON[t] ?? ''}</g></g>`;

// ---------------- the plan drawing (shared by Plan, Memory and the report) ----------------
const EXT = 62;
function lotsSVG(lots, { labels = false } = {}) {
  let out = '';
  for (const r of [-56, -40, -24, -8, 8, 24, 40, 56]) out += `<rect x="${-EXT}" y="${r - 2.15}" width="${EXT * 2}" height="4.3" fill="#E4E1DA"/><rect x="${r - 2.15}" y="${-EXT}" width="4.3" height="${EXT * 2}" fill="#E4E1DA"/>`;
  for (const l of lots) {
    const f = KIND_FILL[l.kind] ?? '#ddd', x = l.cx - LOT_HALF, y = l.cz - LOT_HALF;
    out += `<rect x="${x}" y="${y}" width="${LOT_HALF * 2}" height="${LOT_HALF * 2}" rx="1.2" fill="${f}"><title>${esc(l.name)}${l.far ? ` · FAR ${l.far}` : ''}${l.households ? ` · ${l.households} households` : ''}</title></rect>`;
    if (l.kind === 'tower') out += `<rect x="${l.cx - 2.8}" y="${l.cz - 2.8}" width="5.6" height="5.6" rx=".6" fill="none" stroke="#F1EFEA" stroke-width=".5" pointer-events="none"/>`;
    if (l.kind === 'hub') out += `<text x="${l.cx}" y="${l.cz + 1.6}" text-anchor="middle" font-size="5" font-weight="700" fill="#fff" pointer-events="none">H</text>`;
    if (l.kind === 'civic' || l.kind === 'care') out += `<path d="M${x + 1.5} ${y + 10.2}L${x + 10.2} ${y + 1.5}" stroke="#A9A59D" stroke-width=".6" pointer-events="none"/><text x="${l.cx}" y="${l.cz + 1.2}" text-anchor="middle" font-size="2.6" fill="${MUTED}" pointer-events="none">${l.kind === 'civic' ? 'school' : 'care'}</text>`;
    if (l.shop) out += `<path d="M${l.cx - 2.2} ${l.cz + 4.1}h4.4l-.6 1.1h-3.2z" fill="${INK}" pointer-events="none"/>`;
    if (labels && l.households) out += `<text x="${l.cx}" y="${l.cz - 3.6}" text-anchor="middle" font-size="2.4" fill="${l.kind === 'tower' ? '#fff' : MUTED}" pointer-events="none">${l.households}</text>`;
  }
  return out;
}
function infraSVG(infra, { click = false } = {}) {
  let out = '';
  for (const p of infra.points) {
    const c = click ? ` class="clk" data-pt="${p.id}"` : '';
    if (p.type === 'private') out += `<circle cx="${p.x}" cy="${p.z}" r=".9" fill="#fff" stroke="${INK}" stroke-width=".45"${c}><title>Yard spot · ${p.households} household${p.households > 1 ? 's' : ''}</title></circle>`;
    else if (p.type === 'rooftop') out += `<g${c}><rect x="${p.x - 1.5}" y="${p.z - 1.5}" width="3" height="3" rx=".4" fill="#fff" stroke="${INK}" stroke-width=".5"/><circle cx="${p.x}" cy="${p.z}" r=".7" fill="${INK}"/><title>Rooftop · ${p.floors} floors · ${p.households} households</title></g>`;
    else out += `<g${c}><rect x="${p.x - 1.7}" y="${p.z - 1.1}" width="3.4" height="2.2" rx=".4" fill="${INK}"/><path d="M${p.x - 0.6} ${p.z - 1.1}v2.2M${p.x + 0.6} ${p.z - 1.1}v2.2" stroke="#fff" stroke-width=".3"/><title>Locker ${p.id} · ${p.households} households</title></g>`;
  }
  for (const h of infra.hubs) out += `<g pointer-events="none"><circle cx="${h.x}" cy="${h.z + (h.roof ? 0 : -9.5)}" r="2.3" fill="${h.roof ? INK : '#fff'}" stroke="${INK}" stroke-width=".5"/><text x="${h.x}" y="${h.z + (h.roof ? 0.9 : -8.6)}" text-anchor="middle" font-size="2.6" font-weight="700" fill="${h.roof ? '#fff' : INK}">${h.drones}</text></g>`;
  return out;
}
const tracksSVG = (S) => (S.tracks ?? []).map((tr) => { let d = '', pen = false; for (const p of tr) { if (!p) { pen = false; continue; } d += `${pen ? 'L' : 'M'}${p[0]},${p[1]}`; pen = true; } return d ? `<path d="${d}" fill="none" stroke="${INK}" stroke-opacity=".22" stroke-width=".35" stroke-linejoin="round" pointer-events="none"/>` : ''; }).join('');
/** events grouped by type and place (a 10 u cell) → one icon with a count */
function eventClusters(S) {
  const m = new Map();
  for (const e of S.events) { const k = `${e.type}:${Math.round(e.pos.x / 10)},${Math.round(e.pos.z / 10)}`; const c = m.get(k) ?? { type: e.type, x: 0, z: 0, n: 0, first: e }; c.x += e.pos.x; c.z += e.pos.z; c.n++; m.set(k, c); }
  return [...m.values()].map((c) => ({ ...c, x: c.x / c.n, z: c.z / c.n }));
}
function clustersSVG(S, { click = false, r = 2.2 } = {}) {
  const off = { ped: [0, 0], dog: [1.2, -1.2], car: [-1.2, 1.2], pigeon: [0, -2], conflict: [2, 0], nofly: [-2, 0], occluded: [0, 2] };
  return eventClusters(S).map((c) => { const [ox, oy] = off[c.type] ?? [0, 0], x = c.x + ox, y = c.z + oy;
    return `<g${click ? ` class="clk" data-ev="${c.first.id}"` : ''}>${svgEvIcon(c.type, x, y, r)}${c.n > 1 ? `<text x="${x + r * 0.9}" y="${y - r * 0.7}" font-size="${r * 1.05}" font-weight="700" fill="${INK}" stroke="#fff" stroke-width=".35" paint-order="stroke">×${c.n}</text>` : ''}<title>${esc(TITLE[c.type])} × ${c.n}</title></g>`; }).join('');
}

// ---------------- left: the compact city plan (always beside the map) ----------------
/** the stage the small plan shows: the stage running now, else the tallest stage (where a plan shows most) */
const planStage = () => (run && !run.done ? Math.min(3, Math.ceil(run.cur)) : 3);
const SPOTS = [{ x: -36, z: -36 }, { x: 36, z: 36 }, { x: -36, z: 36 }, { x: 36, z: -36 }, { x: 0, z: -40 }, { x: 40, z: 0 }];
const LAYOUT_NAME = { single: 'One core', twin: 'Two cores', street: 'Street', scattered: 'Scattered' };
function renderPlan() {
  const s = planStage(), lots = buildLots(plan, s), c = plan.centres[selC];
  const centres = plan.centres.map((q, k) => `<circle cx="${q.x}" cy="${q.z}" r="${q.r}" fill="#D93A26" fill-opacity="${k === selC ? 0.1 : 0.04}" stroke="#D93A26" stroke-width="${k === selC ? 0.8 : 0.55}" stroke-dasharray="2.4 2" class="hdl" data-ring="${k}"/>
    <circle cx="${q.x}" cy="${q.z}" r="${k === selC ? 3.6 : 2.9}" fill="#D93A26" stroke="#fff" stroke-width="1" class="ctr" data-c="${k}"><title>Centre ${k + 1} · FAR ${q.peak}</title></circle>`).join('');
  const layout = Object.keys(TEMPLATES).find((k) => JSON.stringify(TEMPLATES[k].centres) === JSON.stringify(plan.centres.map(({ x, z, r, peak }) => ({ x, z, r, peak }))));
  $('l10-plan').innerHTML = `
    <div class="p-head"><h2>City plan</h2><span class="small">${run && !run.done ? `stage ${s} · ${STAGE_NAME[s]}` : 'preview · stage 3'}</span></div>
    <svg id="l10-plansvg" class="plan-svg edit mini" viewBox="${-EXT} ${-EXT} ${EXT * 2} ${EXT * 2}" role="img" aria-label="Density plan of the city: drag a centre to move it, drag its ring to change its reach">${lotsSVG(lots)}${centres}</svg>
    <div class="p-row"><span class="lbl">Density centres</span><span class="step"><button type="button" class="rnd" data-pc="-1" aria-label="Remove the selected centre" ${plan.centres.length <= 1 ? 'disabled' : ''}>−</button><b>${plan.centres.length}</b><button type="button" class="rnd on" data-pc="1" aria-label="Add a centre" ${plan.centres.length >= 4 ? 'disabled' : ''}>+</button></span></div>
    <div class="p-box">
      <div class="p-row"><span class="lbl red">${c ? `Centre ${selC + 1}` : '—'}</span><span class="step sm"><span class="small">density</span><button type="button" class="rnd" data-pd="-1" aria-label="Lower density">−</button><b class="far">FAR ${c?.peak ?? '—'}</b><button type="button" class="rnd" data-pd="1" aria-label="Raise density">+</button></span></div>
      <div class="meter" aria-hidden="true">${Array.from({ length: 10 }, (_, k) => `<i class="${k < (c?.peak ?? 0) ? 'on' : ''}"></i>`).join('')}</div>
      <div class="chips" role="group" aria-label="Layout">${Object.keys(TEMPLATES).map((k) => `<button type="button" data-tpl="${k}" aria-pressed="${k === layout}">${LAYOUT_NAME[k] ?? esc(TEMPLATES[k].label)}</button>`).join('')}</div>
    </div>
    <div class="p-legend"><span><i style="background:${KIND_FILL.house};border:1px solid #C9C5BC"></i>houses</span><span><i style="background:${KIND_FILL.mid}"></i>3–6 fl.</span><span><i style="background:${KIND_FILL.tower}"></i>towers</span><span><i style="background:${KIND_FILL.park}"></i>park</span></div>`;
}
let drag = null;
const svgPt = (svg, e) => { const r = svg.getBoundingClientRect(); return { x: -EXT + (e.clientX - r.left) / r.width * EXT * 2, z: -EXT + (e.clientY - r.top) / r.height * EXT * 2 }; };
$('l10-plan').addEventListener('pointerdown', (e) => {
  const svg = e.target.closest('#l10-plansvg'); if (!svg) return;
  const t = e.target;
  if (t.dataset.c != null) { selC = +t.dataset.c; drag = { k: selC, mode: 'move' }; }
  else if (t.dataset.ring != null) { selC = +t.dataset.ring; drag = { k: selC, mode: 'size' }; }
  else return;
  e.preventDefault(); svg.setPointerCapture?.(e.pointerId); renderPlan();
});
window.addEventListener('pointermove', (e) => {
  if (!drag) return; const svg = $('l10-plansvg'); if (!svg) return;
  const p = svgPt(svg, e), c = plan.centres[drag.k]; if (!c) return;
  if (drag.mode === 'move') { c.x = Math.round(Math.max(-60, Math.min(60, p.x))); c.z = Math.round(Math.max(-60, Math.min(60, p.z))); }
  else c.r = Math.round(Math.max(10, Math.min(80, Math.hypot(p.x - c.x, p.z - c.z))));
  drag.moved = true; renderPlan();
});
window.addEventListener('pointerup', () => { if (drag) { const moved = drag.moved; drag = null; if (moved) planChanged(); } });
$('l10-plan').addEventListener('click', (e) => {
  const pc = e.target.closest('[data-pc]');
  if (pc) {
    if (+pc.dataset.pc > 0 && plan.centres.length < 4) { const sp = SPOTS.find((q) => plan.centres.every((c) => Math.hypot(c.x - q.x, c.z - q.z) > 34)) ?? SPOTS[plan.centres.length]; plan.centres.push({ ...sp, r: 26, peak: 6 }); selC = plan.centres.length - 1; }
    else if (+pc.dataset.pc < 0 && plan.centres.length > 1) { plan.centres.splice(selC, 1); selC = Math.min(selC, plan.centres.length - 1); }
    planChanged(); return;
  }
  const pd = e.target.closest('[data-pd]'); if (pd && plan.centres[selC]) { const c = plan.centres[selC]; c.peak = Math.max(1, Math.min(10, c.peak + +pd.dataset.pd)); planChanged(); return; }
  const tp = e.target.closest('[data-tpl]'); if (tp) { plan.centres = TEMPLATES[tp.dataset.tpl].centres.map((c) => ({ ...c })); selC = 0; planChanged(); }
});
/** a plan or fleet edit: redraw at once; an unfinished run stops (it was a run of the old plan); the 3D city follows a moment later */
function planChanged() {
  store.set('l10.v3.plan', plan);
  if (run && !run.done) { run = null; running = false; toast('Plan changed: press play to run the new plan.'); }
  if (run?.done) { keepForComparison(); lastRun = run; run = null; scoreOpen = false; renderScore(); }
  renderPlan(); renderBoard(); renderStatus(); renderSide();
  clearTimeout(previewTimer); previewTimer = setTimeout(() => { if (!run && mode === 'map') showPreview(); }, 350);
}
function showPreview() { stage.clear(); world = null; buildStage(3); }

// ---------------- right column: run (big play / pause) · fleet ----------------
function renderBoard() {
  const el = $('l10-board');
  const S = world?.state, live = run && !run.done, cur = live ? Math.min(3, Math.ceil(run.cur)) : run?.done ? 3 : 1, frac = live && S ? Math.min(1, S.t / (SHIFT_MIN * 60)) : run?.done ? 1 : 0;
  const playing = live && running;
  const hint = !run ? 'press play to run the three stages' : run.done ? 'all three stages done · play to run again' : !running ? `paused · ${fmtT(S?.t ?? 0)} of ${fmtT(SHIFT_MIN * 60)}` : S?.done ? 'next stage…' : `running · ${fmtT(S?.t ?? 0)} of ${fmtT(SHIFT_MIN * 60)}`;
  el.innerHTML = `<section class="run">
      <div class="play-row"><button type="button" class="play" data-act="play" aria-label="${playing ? 'Pause' : 'Play'}">${playing ? '<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><rect x="4" y="3" width="5" height="16" rx="1.5" fill="#fff"/><rect x="13" y="3" width="5" height="16" rx="1.5" fill="#fff"/></svg>' : '<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4l13 8-13 8z" fill="#fff"/></svg>'}</button>
        <div class="play-txt"><b>Stage ${cur} · ${STAGE_NAME[cur]}</b><span class="small">${hint}</span><div class="prog"><i style="width:${(frac * 100).toFixed(1)}%"></i></div></div></div>
      <div class="stages">${[1, 2, 3].map((s) => `<span class="${live && s === cur ? 'on' : run?.stages[s]?.card ? 'done' : ''}">${s} · ${STAGE_NAME[s]}</span>`).join('')}</div>
      <div class="p-row"><span class="lbl">Speed</span><span class="seg" role="group" aria-label="Speed">${SPEEDS.map((v, i) => `<button type="button" data-speed="${i}" aria-pressed="${i === speedIx}">${v}×</button>`).join('')}</span></div>
      <button type="button" class="pill wide" data-act="skip">${run?.done ? 'Open the report' : 'Skip to results'}</button>
    </section>
    <section class="fleet">
      <div class="head"><h2>Fleet</h2><span class="small">you are the operator</span></div>
      <div class="p-row"><span class="lbl">Drones</span><span class="step lg"><button type="button" class="rnd" data-dr="-1" aria-label="One drone fewer" ${plan.drones <= 3 ? 'disabled' : ''}>−</button><b>${plan.drones}</b><button type="button" class="rnd on" data-dr="1" aria-label="One drone more" ${plan.drones >= FLEET_MAX ? 'disabled' : ''}>+</button></span></div>
      <div class="dots" aria-hidden="true">${Array.from({ length: FLEET_MAX }, (_, k) => `<i class="${k < plan.drones ? 'on' : ''}"></i>`).join('')}</div>
      <div class="p-row"><span class="lbl">Agent memory</span><button type="button" class="toggle" data-act="mem" aria-pressed="${plan.memory !== 'fresh'}">${plan.memory === 'fresh' ? 'Fresh' : 'Retained'}</button></div>
    </section>`;
}
$('l10-board').addEventListener('click', (e) => {
  const sp = e.target.closest('[data-speed]'); if (sp) { speedIx = +sp.dataset.speed; renderBoard(); return; }
  const dr = e.target.closest('[data-dr]'); if (dr) { plan.drones = Math.max(3, Math.min(FLEET_MAX, plan.drones + +dr.dataset.dr)); planChanged(); return; }
  const a = e.target.closest('[data-act]')?.dataset.act; if (!a) return;
  if (a === 'play') { if (!run || run.done) startRun('watch'); else { running = !running; renderBoard(); } }
  if (a === 'skip') { if (run?.done) { scoreOpen = true; renderScore(); } else if (run) finishInstantly(); else startRun('instant'); }
  if (a === 'mem') { plan.memory = plan.memory === 'fresh' ? 'retained' : 'fresh'; planChanged(); }
});

// ---------------- running the three stages ----------------
function startRun(kind) {
  if (run?.done) keepForComparison();
  if (plan.memory === 'fresh') for (const k of Object.keys(memory)) delete memory[k];
  run = { kind, cur: 1, stages: {}, done: false, plan: JSON.parse(JSON.stringify(plan)) };
  scoreOpen = false; renderScore(); if (mode !== 'map') setMode('map');
  if (kind === 'instant') { toast('Running the three stages…'); setTimeout(() => finishInstantly(), 40); return; }
  running = true; startStage(1);
}
function startStage(s) {
  run.cur = s; stage.clear(); const b = buildStage(s, run.plan); world = makeWorld(b); run.stages[s] = { built: b, world, card: null };
  logSig = ''; toast(`Stage ${s} · ${STAGE_NAME[s]}: ${b.infra.stats.households} homes, ${world.state.drones.length} drones`);
  renderPlan(); renderBoard(); renderSide(); renderStatus();
}
function endStage() {
  const st = run.stages[run.cur]; st.card = world.scorecard();
  if (run.cur < 3) { const next = run.cur + 1, r = run; setTimeout(() => { if (run === r && !run.done && run.cur === next - 0.5) startStage(next); }, 900); run.cur = next - 0.5; }
  else completeRun();
}
function finishInstantly() {
  if (!run) return;
  for (const s of [1, 2, 3]) {
    let st = run.stages[s];
    if (!st) { const b = buildStage(s, run.plan); st = run.stages[s] = { built: b, world: makeWorld(b), card: null }; }
    if (!st.card) { st.world.run(SHIFT_MIN * 60 + 0.5); st.card = st.world.scorecard(); }
  }
  run.cur = 3; stage.clear(); useBuilt(run.stages[3].built); world = run.stages[3].world; completeRun();
}
function completeRun() {
  run.done = true; run.cur = 3; running = false; store.set('l10.v3.memory', memory);
  scoreOpen = true; renderScore(); renderPlan(); renderBoard(); renderStatus(); memStage = 3;
  toast('All three stages done: here is the report.');
}
function keepForComparison() {
  if (!run?.done) return;
  prevReport = { plan: run.plan, cards: Object.fromEntries([1, 2, 3].map((s) => [s, run.stages[s]?.card ?? null])) };
  store.set('l10.v3.prev', prevReport);
}

// ---------------- Map: live log, status, overlay ----------------
const LOG_CODES = new Set(['EVENT', 'ADAPT', 'RULE', 'ABORT', 'DELIVERED', 'PARADE', 'SEPARATION']);
function renderSide() {
  const el = $('l10-side'); if (!world) { logSig = ''; el.innerHTML = '<h2>What the drones did</h2><p class="small">Press play: the drones start flying and every rule they use shows up here.</p>'; return; }
  const S = world.state, items = S.log.filter((e) => LOG_CODES.has(e.code)).slice(-40).reverse();
  const sig = `${items.length}:${items[0]?.t}`; if (sig === logSig) return; logSig = sig;
  const evType = (e) => (e.eventId ? S.events.find((x) => x.id === e.eventId)?.type : null);
  el.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:baseline"><h2>What the drones did</h2><span class="small">rules, no operator</span></div>
    <div class="log">${items.length ? items.map((e) => { const t = evType(e); return `<button type="button" class="le" data-drone="${e.drone ?? ''}"><span class="t">${e.time}</span>${t ? evIcon(t, 18) : `<span class="evi" style="background:${e.code === 'DELIVERED' ? INK : LIGHT};width:18px;height:18px"></span>`}<span><b>${esc(e.drone ?? '')}</b> ${esc(e.text)}</span></button>`; }).join('') : '<p class="small">Nothing yet. The first drones are leaving the hub.</p>'}</div>`;
}
function renderStatus() {
  $('l10-status').hidden = !world; if (!world) return;
  const S = world.state, c = world.scorecard();
  $('l10-status').innerHTML = `<span>Stage <b>${run ? Math.ceil(run.cur) : '—'}</b><i>/ 3</i></span><span>Shift <b>${fmtT(S.t)}</b><i>/ ${fmtT(SHIFT_MIN * 60)}</i></span><span>Homes <b>${c.households}</b></span><span>Orders <b>${c.received}</b></span>
    <span>In residents' hands <b>${c.handedN}</b></span><span>In flight <b>${S.drones.filter((d) => d.order).length}</b>/${S.drones.length}</span><span>Events <b>${c.eventsTotal}</b></span><span><a href="#" data-score="1">Report</a></span>`;
}
$('l10-status').addEventListener('click', (e) => { if (e.target.closest('[data-score]')) { e.preventDefault(); scoreOpen = true; renderScore(); } });
const fx = $('l10-mapfx'), fxg = fx.getContext('2d');
function drawMap() {
  const canvas = city.renderer.domElement, r = canvas.getBoundingClientRect(), W = window.innerWidth, H = window.innerHeight;
  if (fx.width !== W || fx.height !== H) { fx.width = W; fx.height = H; }
  fxg.clearRect(0, 0, W, H); if (!world) return;
  const P = (x, z, y) => { const p = stage.projectWith(city.camera, { x, z, y }, r.width, r.height); return { x: r.left + p.x, y: r.top + p.y }; };
  const S = world.state, t = performance.now() / 1000;
  for (const e of S.events.slice(-150)) {
    const p = P(e.pos.x, e.pos.z, 0.5), live = !['resolved', 'cleared', 'closed', 'timeout'].includes(e.status) && S.t - e.opened < 40, col = TIER_COLOR[e.tier], rad = live ? 7 : 4.5;
    if (live) { const k = (t * 1.6) % 1; fxg.strokeStyle = col; fxg.globalAlpha = 1 - k; fxg.lineWidth = 2; fxg.beginPath(); fxg.arc(p.x, p.y, rad + 4 + k * 14, 0, 7); fxg.stroke(); fxg.globalAlpha = 1; }
    fxg.globalAlpha = live ? 1 : 0.65; fxg.fillStyle = col; fxg.strokeStyle = '#fff'; fxg.lineWidth = 1.5; fxg.beginPath(); fxg.arc(p.x, p.y, rad, 0, 7); fxg.fill(); fxg.stroke(); fxg.globalAlpha = 1;
  }
}

// ---------------- Memory: the stage on the plan (left) + a zoomed replay (right) ----------------
const R = () => (run && Object.keys(run.stages).length ? run : lastRun);
function renderMemory() {
  const el = $('l10-memory');
  if (!R()) { el.innerHTML = '<div class="p-head"><div><h2>Memory</h2><p>Run the plan first. Each stage is recorded here: the city, where the drones flew and every event, with a replay.</p></div></div>'; return; }
  const avail = [1, 2, 3].filter((s) => R().stages[s]); if (!avail.includes(memStage)) memStage = avail.at(-1);
  const st = R().stages[memStage], S = st.world.state, b = st.built;
  const counts = Object.fromEntries(EVENT_TYPES.map((t) => [t, S.events.filter((e) => e.type === t).length]));
  el.innerHTML = `<div class="p-head"><div><h2>Memory · stage ${memStage}</h2><p>${b.infra.stats.households} homes · ${S.orders.length} orders · ${S.drones.length} drones · ${fmtT(S.t)} recorded. Click an event, a drop point or a drone to replay it on the right.</p></div>
      <span class="seg" role="group" aria-label="Stage">${[1, 2, 3].map((s) => `<button type="button" data-mstage="${s}" aria-pressed="${s === memStage}" ${R().stages[s] ? '' : 'disabled'}>${s} · ${STAGE_NAME[s]}</button>`).join('')}</span></div>
    <svg class="plan-svg" id="l10-memsvg" viewBox="${-EXT} ${-EXT} ${EXT * 2} ${EXT * 2}" role="img" aria-label="Stage ${memStage} on the plan: drop points, routes and events">${lotsSVG(b.lots)}${tracksSVG(S)}${infraSVG(b.infra, { click: true })}${clustersSVG(S, { click: true })}
      ${S.drones.map((d) => `<g class="clk" data-drone="${d.id}"><circle cx="${d.x.toFixed(1)}" cy="${d.z.toFixed(1)}" r="1.5" fill="#fff" stroke="${INK}" stroke-width=".5"/><text x="${d.x.toFixed(1)}" y="${(d.z - 2).toFixed(1)}" text-anchor="middle" font-size="2" fill="${INK}">${d.id.slice(2)}</text></g>`).join('')}</svg>
    <div class="m-events">${EVENT_TYPES.filter((t) => counts[t]).map((t) => `<span>${evIcon(t, 18)}${esc(TITLE[t])} ×${counts[t]}</span>`).join('') || '<span class="small" style="border:0">No events in this stage.</span>'}</div>`;
}
$('l10-memory').addEventListener('click', (e) => {
  const ms = e.target.closest('[data-mstage]'); if (ms) { memStage = +ms.dataset.mstage; replay = null; renderMemory(); clearReplayView(); return; }
  const ev = e.target.closest('[data-ev]'); if (ev) { const S = R().stages[memStage].world.state, x = S.events.find((q) => q.id === ev.dataset.ev); if (x) startReplay(memStage, x.drone, x.opened - 6, `${TITLE[x.type]} · ${x.drone}`); return; }
  const pt = e.target.closest('[data-pt]'); if (pt) { const S = R().stages[memStage].world.state, o = S.orders.filter((q) => q.addr.point.id === pt.dataset.pt && q.tDone != null).at(-1); if (o) startReplay(memStage, o.drone, o.tDone - 25, `${o.addr.name} · order #${o.id}`); else toast('Nothing was delivered here in this stage.'); return; }
  const dr = e.target.closest('[data-drone]'); if (dr) { const S = R().stages[memStage].world.state, d = S.drones.find((q) => q.id === dr.dataset.drone), last = d.log.filter((q) => q.code === 'DEPART').at(-1); startReplay(memStage, d.id, (last?.t ?? S.t - 40) - 2, `${d.id} · its last trip`); }
});
/** replays are re-simulated: the world is deterministic, so the same stage re-run to a moment shows exactly what happened */
function startReplay(s, droneId, t0, label) {
  if (replay?.world) stage.clear();
  const b = useBuilt(R().stages[s].built); const w = makeWorld(b, R().plan); w.run(Math.max(0, t0));
  stage.clear(); replay = { s, world: w, droneId, t0: Math.max(0, t0), tEnd: Math.max(0, t0) + 40, label }; sizeBig();
  $('l10-empty').hidden = true;
}
function clearReplayView() { $('l10-empty').hidden = false; const g = $('l10-big').getContext('2d'); g.clearRect(0, 0, 9999, 9999); $('l10-overlay').getContext('2d').clearRect(0, 0, 9999, 9999); $('l10-labels').innerHTML = ''; $('l10-timeline').innerHTML = ''; $('l10-cam').textContent = ''; }
function sizeBig() { const v = $('l10-view').getBoundingClientRect(); for (const id of ['l10-big', 'l10-overlay']) { const c = $(id); c.width = Math.max(300, Math.round(v.width)); c.height = Math.max(200, Math.round(v.height)); } }
new ResizeObserver(() => { if (mode === 'memory') sizeBig(); }).observe($('l10-view'));
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const phaseText = (d) => ({ idle: 'at the hub', enter: 'flying out', locate: 'locating', descend: 'descending', scan: 'scanning', verify: 'checking the spot', wait: 'waiting', lower: 'lowering', reel: 'reeling in', release: 'releasing', reelup: 'reeling up', leave: 'flying home', return: 'returning', land: 'landing', shift: 'moving to another spot', climb: 'climbing', pickup: 'at the shop' }[d.phase] ?? d.phase);
function drawOverlay(w, d, cam) {
  const ov = $('l10-overlay'), g = ov.getContext('2d'), W = ov.width, H = ov.height; g.clearRect(0, 0, W, H);
  const S = w.state, P = (x, z, y) => stage.projectWith(cam, { x, z, y }, W, H), o = d.order;
  if (showKnow && o) {
    const fill = ['rgba(110,110,110,.38)', 'rgba(46,154,87,.20)', 'rgba(20,20,20,.40)', 'rgba(217,58,38,.60)'];
    for (const c of w.knowledgeCells(d.id)) { const st = c.state === 1 && c.age > 2 ? 0.5 : c.state; const a = P(c.x0 + 0.06, c.z0 + 0.06), b = P(c.x0 + 0.94, c.z0 + 0.06), e = P(c.x0 + 0.94, c.z0 + 0.94), f = P(c.x0 + 0.06, c.z0 + 0.94); g.fillStyle = st === 0.5 ? 'rgba(46,154,87,.09)' : fill[st]; g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.lineTo(e.x, e.y); g.lineTo(f.x, f.y); g.closePath(); g.fill(); }
  }
  const L = [];
  if (o) { const T = d.target ?? o.addr, t = P(T.x, T.z, 0.4 + (T.y ?? 0)); L.push({ ...t, side: 'r', text: `${T.shop ? 'Shop' : o.addr.type === 'rooftop' ? 'Rooftop' : o.addr.type === 'locker' || T.locker ? 'Locker' : 'Yard spot'} · ${T.name}` }); }
  for (const x of S.drones) if (dist(x, d) < 14 && x.phase !== 'idle') { const q = P(x.x, x.z, x.y); L.push({ ...q, side: 'l', cls: x === d ? '' : 'dim', text: `${x.id} · ${Math.round((x.y - 0.4) * SCALE_M)} m · ${phaseText(x)}` }); }
  for (const a of [...S.agents.peds, ...S.agents.dogs]) if (o && dist(a, d.target ?? o.addr) < 5) { const q = P(a.x, a.z, 0.6), m = dist(a, d.target ?? o.addr); L.push({ ...q, side: 'r', cls: m < 2.6 ? 'red' : '', text: `${a.kind === 'dog' ? 'Dog' : a.picker ? 'Resident' : 'Person'} · ${(m * SCALE_M).toFixed(1)} m` }); }
  for (const z of w.activeZones()) if (dist(z, d) < 14) { const q = P(z.x, z.z, 0.6); L.push({ ...q, side: 'r', cls: 'red', text: `No-fly zone · ${Math.ceil(z.t1 - S.t)} s` }); }
  const cl = w.activeCloud(); if (cl && dist(cl, d) < 14) { const q = P(cl.x, cl.z, cl.top * 0.5); L.push({ ...q, side: 'r', text: 'Confetti' }); }
  const sx = $('l10-view').clientWidth / W, sy = $('l10-view').clientHeight / H, GAP = 24, OFF = 16, vis = L.filter((l) => l.x > 0 && l.x < W && l.y > 0 && l.y < H);
  for (const side of ['l', 'r']) { const col = vis.filter((l) => l.side === side).sort((p, q) => p.y - q.y); let last = -1e9; for (const l of col) { l.ly = Math.max(l.y, last + GAP / sy); last = l.ly; } }
  $('l10-labels').innerHTML = vis.map((l) => `<span class="label ${l.side} ${l.cls ?? ''}" style="left:${(l.x + (l.side === 'l' ? -OFF : OFF)) * sx}px;top:${l.ly * sy}px">${esc(l.text)}</span>`).join('');
}
function renderTimeline(w, d) {
  const S = w.state, t0 = replay.t0, span = replay.tEnd - t0, keys = new Set(['EVENT', 'RULE', 'ADAPT', 'ABORT', 'DELIVERED', 'VERIFY_FAIL', 'PICKUP']);
  const ev = d.log.filter((e) => e.t >= t0 && keys.has(e.code));
  $('l10-timeline').innerHTML = `<div class="track"><div class="line"></div><div class="fill" style="width:${Math.min(100, (S.t - t0) / span * 100)}%"></div>${ev.map((e) => `<span class="tick" style="left:${(e.t - t0) / span * 100}%" data-text="${esc(`${e.time} · ${e.text}`)}"></span>`).join('')}</div>
    <span class="dist">${esc(ev.at(-1)?.text ?? phaseText(d))}</span><button type="button" class="pill" id="l10-again">Replay again</button>`;
}
$('l10-timeline').addEventListener('click', (e) => { if (e.target.id === 'l10-again' && replay) startReplay(replay.s, replay.droneId, replay.t0, replay.label); });
$('l10-rot').addEventListener('click', () => { if (replay) replay.view = ((replay.view ?? 0) + 1) % 4; });
$('l10-know').addEventListener('click', () => { showKnow = !showKnow; $('l10-know').setAttribute('aria-pressed', String(showKnow)); });
$('l10-trails').addEventListener('click', () => { showTrails = !showTrails; $('l10-trails').setAttribute('aria-pressed', String(showTrails)); });

// ---------------- report: the three stages side by side ----------------
const STATE = [['w', 'At the drop spot', INK], ['f', 'Flying', '#8E8B85'], ['p', 'At the shop', '#B9B5AE'], ['h', 'Holding (queue / yield)', TIER_COLOR[3]], ['a', 'Handling an event', TIER_COLOR[1]], ['r', 'Going home', LIGHT], ['i', 'At the hub', '#EEEBE4']];
const STATE_OF = Object.fromEntries(STATE.map(([k, l, c]) => [k, { l, c }]));
function ganttSVG(S) {
  const rows = S.gantt ?? [], T = Math.max(1, ...rows.map((r) => r.length)), W = 300, RH = 6, G = 2, H = rows.length * (RH + G);
  const bars = rows.map((r, i) => { let out = '', k = 0; while (k < r.length) { let j = k; while (j < r.length && r[j] === r[k]) j++; const st = STATE_OF[r[k]] ?? STATE_OF.i; out += `<rect x="${(k / T * W).toFixed(2)}" y="${i * (RH + G)}" width="${Math.max(0.5, (j - k) / T * W).toFixed(2)}" height="${RH}" fill="${st.c}"><title>${S.drones[i].id} · ${fmtT(k)}–${fmtT(j)} · ${st.l}</title></rect>`; k = j; } return out; }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;display:block" role="img" aria-label="What each drone did">${bars}</svg>`;
}
const arrow = (cur, prev, better) => { if (prev == null || cur == null || cur === prev) return ''; const up = cur > prev, good = better > 0 ? up : !up; return ` <em style="font-style:normal;font-size:11px;font-weight:600;color:${good ? '#2E9A57' : '#D93A26'}">${up ? '▲' : '▼'}${Math.abs(+(cur - prev).toFixed(1))}</em>`; };
function renderScore() {
  const el = $('l10-score'); el.hidden = !scoreOpen; if (!scoreOpen || !run) return;
  const ss = [1, 2, 3].map((s) => run.stages[s]), cards = ss.map((st) => st?.card ?? (st ? st.world.scorecard() : null)), prev = prevReport?.cards ?? null;
  const cell = (fn) => cards.map((c, i) => `<div>${c ? fn(c, ss[i], i + 1) : '<span class="sub">not run yet</span>'}</div>`).join('');
  const big = (v, u, sub, pv, better) => `<span class="big">${fmtN(v, u)}${arrow(v, pv, better)}</span>${sub ? `<span class="sub">${sub}</span>` : ''}`;
  const P = (s) => prev?.[s] ?? null;
  const bars = (rows) => `<div class="bars3">${rows.map(([l, v, max, col, txt]) => `<div class="r"><span>${l}</span><span class="tr"><i style="width:${max ? Math.min(100, v / max * 100) : 0}%;background:${col}"></i></span><b>${txt}</b></div>`).join('')}</div>`;
  const maxWalk = Math.max(1, ...cards.map((c) => c?.walkMaxM ?? 0));
  el.innerHTML = `<div class="sc-head"><div><h2>Report · the density city in three stages</h2><span class="small">${run.plan.centres.length} density centre${run.plan.centres.length === 1 ? '' : 's'} · ${run.plan.drones} drones · ${run.plan.memory === 'fresh' ? 'fresh' : 'retained'} memory · seed ${run.plan.seed} · each stage a ${SHIFT_MIN}-minute shift${prev ? ' · ▲▼ against the previous plan' : ''}</span></div><button type="button" class="pill" data-sc="close">Close</button></div>
    <div class="rp3">
      <div class="cnr"></div>${[1, 2, 3].map((s) => `<div class="ch">Stage ${s} · ${STAGE_NAME[s]}</div>`).join('')}
      <div class="rh">The city</div>${cell((c, st) => `<svg class="thumb" viewBox="${-EXT} ${-EXT} ${EXT * 2} ${EXT * 2}">${lotsSVG(st.built.lots)}${infraSVG(st.built.infra)}${clustersSVG(st.world.state, { r: 2.6 })}</svg>`)}
      <div class="rh">Homes · orders</div>${cell((c, st, s) => big(c.households, '', `${c.received} orders in ${SHIFT_MIN} min`, P(s)?.households, 1))}
      <div class="rh">In residents' hands</div>${cell((c, st, s) => big(c.handedPct, '%', `${c.handedN} of ${c.received} · ${c.backlog} still waiting for a drone`, P(s)?.handedPct, 1))}
      <div class="rh">Order → hands</div>${cell((c, st, s) => big(c.toHandMin, ' min', `flight ${fmtN(c.flightMin, ' min')}`, P(s)?.toHandMin, -1))}
      <div class="rh">Drop points</div>${cell((c, st, s) => { const d = infraDiff(s > 1 ? ss[s - 2]?.built.infra : null, st.built.infra); return `${bars([['yard', c.points.private, 45, INK, c.points.private], ['roof', c.points.rooftop, 12, MUTED, c.points.rooftop], ['locker', c.points.locker, 12, '#B9B5AE', c.points.locker]])}<span class="sub">${s > 1 ? `${d.opened} opened · ${d.closed} closed` : `${st.built.infra.hubs.length} hub${st.built.infra.hubs.length > 1 ? 's' : ''}`}</span>`; })}
      <div class="rh">Residents walk</div>${cell((c, st, s) => big(c.walkAvgM, ' m', `longest ${fmtN(c.walkMaxM, ' m')} · ${c.liftFloors != null ? `lift ${Math.round(c.liftFloors)} floors` : 'no lifts'} · ${c.coveragePct}% within 200 m`, P(s)?.walkAvgM, -1))}
      <div class="rh">Fairness: in hands by home type</div>${cell((c) => bars(['house', 'mid', 'tower'].map((k) => [k === 'mid' ? '3–6 fl.' : k, c.fair[k].handedPct ?? 0, 100, k === 'tower' ? INK : k === 'mid' ? MUTED : '#B9B5AE', c.fair[k].orders ? `${c.fair[k].handedPct}%` : '—'])))}
      <div class="rh">Walk by home type</div>${cell((c) => bars(['house', 'mid', 'tower'].map((k) => [k === 'mid' ? '3–6 fl.' : k, c.fair[k].walkM ?? 0, maxWalk, '#8E8B85', c.fair[k].walkM != null ? `${Math.round(c.fair[k].walkM)} m` : '—'])))}
      <div class="rh">Fleet</div>${cell((c, st, s) => `${big(c.busyPct, '% busy', `${c.drones} drones · ${c.conflicts} conflicts`, P(s)?.busyPct, -1)}${ganttSVG(st.world.state)}`)}
      <div class="rh">Events</div>${cell((c) => `<div class="icons">${EVENT_TYPES.filter((t) => c.byType[t]).map((t) => `<span>${evIcon(t, 16)}×${c.byType[t]}</span>`).join('') || '<span class="sub">none</span>'}</div><span class="sub">${c.fallbacks} moved to another spot · ${c.returned} sent home</span>`)}
    </div>
    <div class="rp-legend">${STATE.map(([k, l, c]) => `<span><i style="background:${c}"></i>${l}</span>`).join('')}</div>
    <div class="sc-foot"><button type="button" class="black" data-sc="plan">Change the plan and run again</button><button type="button" class="pill" data-sc="memory">Open Memory</button><button type="button" class="pill" data-sc="close">Close</button></div>`;
}
$('l10-score').addEventListener('click', (e) => {
  const a = e.target.closest('[data-sc]')?.dataset.sc; if (!a) return;
  scoreOpen = false; renderScore();
  if (a === 'memory') setMode('memory');
});

// ---------------- modes ----------------
function setMode(m) {
  mode = m; document.body.dataset.mode = m; if (scoreOpen && m !== 'map') { scoreOpen = false; renderScore(); }
  document.querySelectorAll('#l10-switch button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
  window.__l10.drawMain = m !== 'memory';
  if (m === 'map') {
    replay = null; stage.clear();
    if (run) { const want = Math.min(3, Math.max(1, Math.floor(run.cur))); if (run.stages[want]) { useBuilt(run.stages[want].built); world = run.stages[want].world; } }
    else { clearTimeout(previewTimer); previewTimer = setTimeout(() => { if (!run && mode === 'map') showPreview(); }, 60); }
    renderPlan();
  }
  if (m === 'memory') { stage.clear(); renderMemory(); clearReplayView(); sizeBig(); }
  logSig = ''; renderBoard(); renderSide(); renderStatus();
}
$('l10-switch').addEventListener('click', (e) => { const b = e.target.closest('[data-mode]'); if (b) setMode(b.dataset.mode); });
function toast(msg) { const t = $('toast'); if (!t) return; t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2600); }

// ---------------- frame loop (called by main.js after it draws the city) ----------------
function frame(dt) {
  hideAirspaceDrones();
  const pr = city.parade;
  if (mode === 'memory') {
    if (replay) {
      const w = replay.world; if (w.state.t < replay.tEnd && !w.state.done) { let left = dt; while (left > 1e-6) { const s = Math.min(0.1, left); w.step(s); left -= s; } }
      const d = w.droneOf(replay.droneId); stage.sync(w, d?.id);
      if (pr?.paradeVisual && pr.engine?.paradeAtTime) pr.paradeVisual.update(pr.engine.paradeAtTime(w.state.t), w.state.t);
      if (d) { const cam = stage.renderBig(w, d, $('l10-big').getContext('2d'), replay.view ?? 0); drawOverlay(w, d, cam); $('l10-cam').innerHTML = `<span class="dot bg-red" style="width:7px;height:7px"></span>Stage ${replay.s} · ${fmtT(w.state.t)} · ${esc(replay.label)}`; if ((uiClock += dt) > 0.25) { uiClock = 0; renderTimeline(w, d); } }
    }
    return;
  }
  if (!world) { fx.style.display = 'none'; return; }
  if (mode === 'map' && run && !run.done && run.cur % 1 === 0 && running && !world.state.done) { let left = dt * SPEEDS[speedIx]; while (left > 1e-6 && !world.state.done) { const s = Math.min(0.1, left); world.step(s); left -= s; } if (world.state.done) endStage(); }
  stage.sync(world, null);
  stage.syncTrails(world, mode === 'map' && showTrails);
  if (pr?.paradeVisual && pr.engine?.paradeAtTime) pr.paradeVisual.update(pr.engine.paradeAtTime(world.state.t), world.state.t);
  fx.style.display = mode === 'map' ? 'block' : 'none';
  if (mode === 'map') drawMap();
  uiClock += dt; memClock += dt;
  if (uiClock > 0.3) { uiClock = 0; renderStatus(); if (mode === 'map') { renderSide(); if (run && !run.done) renderBoard(); } }
  if (memClock > 5) { memClock = 0; store.set('l10.v3.memory', memory); }
}

window.__l10 = { drawMain: true, frame, get world() { return world; }, get run() { return run; }, get plan() { return plan; }, setMode, get mode() { return mode; },
  startRun, finishInstantly, setPlan: (p) => { plan = { ...plan, ...p }; planChanged(); }, openScore: () => { scoreOpen = true; renderScore(); },
  advance: (sec) => { for (let t = 0; t < sec && world && !world.state.done; t += 0.1) world.step(0.1); if (world?.state.done && run && !run.done) endStage(); }, get replay() { return replay; }, startReplay, setSpeed: (i) => { speedIx = i; } };
setMode('map');
