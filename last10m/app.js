// Last 10m v3.1 — the density city. The user plays two roles beside one live map: city planner (a few density centres, each with
// its own density and reach, decide the whole city) and fleet operator (how many drones). Fixed rules generate shops, hubs and drop
// points, and every event is handled by a rule — nobody sits at a console. Each run is one 10-minute shift; the report puts the last
// three runs side by side. Views: Map (plan left, run + fleet right) · Memory (a run on the plan, with a zoomed replay).
import { createWorld, TITLE, TIER, EVENT_TYPES } from './world.js?v=17';
import { createStage } from './stage.js?v=32';
import { installTour } from './tour.js?v=1';
import { buildLots, generateInfra, approxObstacles, PRESETS, LEVELS, floorsOfPeak, FLEET_MAX, SCALE_M, LOT_HALF } from './plan.js?v=36';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtT = (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const fmtN = (v, u = '') => (v == null || Number.isNaN(v) ? '—' : `${v}${u}`);
const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable: run without persistence */ } },
};
const TIER_COLOR = { 1: '#D93A26', 2: '#E8791B', 3: '#E3A11B' };
const INK = '#141414', MUTED = '#6E6C69', LIGHT = '#D9D5CD';
// the plan is drawn in greys; red is kept for the density centres and for events
const KIND_FILL = { house: '#E9E7E1', mid: '#A9A7A1', tower: '#4A4946', park: '#D8D6CF', pond: '#D8D6CF', hub: '#141414', civic: '#DEDCD6', care: '#DEDCD6' };
const SPEEDS = [1, 4, 8, 16];
const SHIFT_MIN = 10;
const MEMORY_RUNS = 24;   // runs kept for the report, the history and Memory (every run of the visit, up to this many)

const city = window.__sim;
if (!city) throw new Error('Last 10m: the city (main.js) did not start.');

// ---------------- state ----------------
const clonePlan = (p) => JSON.parse(JSON.stringify(p));
let plan = store.get('l10.v31.plan', null) ?? { centres: clonePlan(PRESETS.mixed.centres), drones: 9, seed: 2026, memory: 'retained' };
const memory = store.get('l10.v3.memory', {});
let mode = 'map', selC = 0, speedIx = 2, running = false, showTrails = true, showKnow = false, scoreOpen = false;
let built = null;                 // the city on screen: { sig, lots, data, infra }
let run = null;                   // the run on screen: { n, plan, label, built, world, card, done }
const runs = [];                  // every finished run of this visit (oldest first): the report, the history and Memory read them
const lastOfPlan = new Map();   // plan signature → the number of the last run of that plan
let repIx = -1, repTab = 'report';   // the run the report is about, and its tab (report | history)
let runCount = 0, world = null, memIx = -1, replay = null, uiClock = 0, memClock = 0, logSig = '', previewTimer = 0;

// ---------------- building the city: geometry (main.js) → measured obstacles → infrastructure rules ----------------
const planSig = (p) => JSON.stringify([p.centres.map((c) => [Math.round(c.x), Math.round(c.z), Math.round(c.r), c.peak]), p.seed, p.drones]);
function useBuilt(b) {
  if (built === b || built?.sig === b.sig) { built = b; return b; }
  city.buildPlanCity(b.lots); planCache.clear(); stage.resetCache(); stage.syncInfra(b.infra.points, b.infra.hubs);
  built = b; return b;
}
function buildCity(p = plan) {
  const sig = planSig(p); if (built && built.sig === sig) return built;
  const lots = buildLots(p, 3);
  city.buildPlanCity(lots);
  const data = city.exportCity();
  const infra = generateInfra(lots, { obstacles: data.obstacles, low: data.low, drones: p.drones });
  planCache.clear(); stage.resetCache(); stage.syncInfra([], []);   // drop points stay hidden until the city runs
  built = { sig, lots, data, infra };
  return built;
}
function makeWorld(b, p) {
  return createWorld({ stage: 3, seed: p.seed, memory: p.memory, drones: p.drones, shiftMin: SHIFT_MIN },
    { obstacles: b.data.obstacles, low: b.data.low, roads: b.data.roads, tiles: b.data.tiles, memory, plan: planner, city: { lots: b.lots, ...b.infra } });
}
const planCache = new Map();
function planner(from, to, opts) {
  const r1 = (v) => Math.round(v * 20) / 20, key = `${built?.sig}|${r1(from.x)},${r1(from.y)},${r1(from.z)}>${r1(to.x)},${r1(to.y)},${r1(to.z)}|${opts?.base ?? ''}`;
  if (planCache.has(key)) return planCache.get(key);
  const r = city.planRoute(from, to, opts); const out = r?.ok ? { ok: true, pts: r.pts } : { ok: false };
  if (planCache.size > 4000) planCache.clear(); planCache.set(key, out); return out;
}
/** which preset the plan still is, if any */
const presetOf = (p) => Object.keys(PRESETS).find((k) => JSON.stringify(PRESETS[k].centres) === JSON.stringify(p.centres.map(({ x, z, r, peak }) => ({ x, z, r, peak }))));
const planLabel = (p) => PRESETS[presetOf(p)]?.label ?? 'Custom';

// ---------------- 3D ----------------
const stage = createStage({ scene: city.scene, couriers: city.S.couriers, obstacles: () => city.world.obstacles });
stage.setMainOnly([stage.trails]);
city.S.layers.rest = false; city.S.layers.perm = false; city.S.layers.cand = false; city.S.layers.sel = false;
const hideAirspaceDrones = () => city.S.couriers.forEach((c) => { c.mesh.visible = false; if (c.label) c.label.visible = false; if (c.halo) c.halo.visible = false; });
/** frame the whole city in the free space between the two side cards */
function fitCity() {
  const cam = city.camera, ctl = city.controls, W = window.innerWidth, H = window.innerHeight;
  const left = 324, right = W > 900 ? 424 : 16, top = 76, bottom = 80, fw = Math.max(200, W - left - right), fh = Math.max(200, H - top - bottom);
  ctl.target.set(0, 0, 0); cam.position.set(60, 52, 64); cam.zoom = 0.4; cam.updateProjectionMatrix(); ctl.update();
  for (let k = 0; k < 3; k++) {
    const pts = [[-66, 0, -66], [66, 0, -66], [66, 0, 66], [-66, 0, 66], [0, 22, 0]].map(([x, y, z]) => stage.projectWith(cam, { x, y, z }, W, H));
    const x0 = Math.min(...pts.map((p) => p.x)), x1 = Math.max(...pts.map((p) => p.x)), y0 = Math.min(...pts.map((p) => p.y)), y1 = Math.max(...pts.map((p) => p.y));
    cam.zoom *= Math.min(fw / (x1 - x0), fh / (y1 - y0)) * 0.96; cam.updateProjectionMatrix();
    // slide the view so the city's centre sits in the middle of the free space
    const c = stage.projectWith(cam, { x: 0, y: 0, z: 0 }, W, H), want = { x: left + fw / 2, y: top + fh / 2 };
    const right3 = new city.camera.position.constructor().setFromMatrixColumn(cam.matrixWorld, 0), up3 = new city.camera.position.constructor().setFromMatrixColumn(cam.matrixWorld, 1);
    const ppu = (cam.right - cam.left) / cam.zoom / W;   // world units per pixel
    const dx = (c.x - want.x) * ppu, dy = (c.y - want.y) * ppu;
    const off = right3.multiplyScalar(dx).add(up3.multiplyScalar(-dy));
    ctl.target.add(off); cam.position.add(off); cam.updateProjectionMatrix(); ctl.update();
  }
  ctl.saveState?.();
}
fitCity();
let fitTimer = 0; window.addEventListener('resize', () => { clearTimeout(fitTimer); fitTimer = setTimeout(fitCity, 200); });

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
    if (l.kind === 'park' || l.kind === 'pond') { out += `<rect x="${x}" y="${y}" width="${LOT_HALF * 2}" height="${LOT_HALF * 2}" rx="1.2" fill="${f}"><title>${esc(l.name)} (fixed)</title></rect><path d="${[2.5, 5.5, 8.5].map((k) => `M${x + k} ${y + 11.2}L${x + 11.2} ${y + k}M${x + 0.8} ${y + k}L${x + k} ${y + 0.8}`).join('')}" stroke="#A9A69F" stroke-width=".45" pointer-events="none"/>`; continue; }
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
    const X = (r) => `<path d="M${p.x - r} ${p.z - r}L${p.x + r} ${p.z + r}M${p.x + r} ${p.z - r}L${p.x - r} ${p.z + r}" stroke="${INK}" stroke-width=".6" stroke-linecap="round"/>`;
    if (p.type === 'private') out += `<g${c}><circle cx="${p.x}" cy="${p.z}" r="1.5" fill="#fff" fill-opacity=".85"/>${X(0.95)}<title>Yard spot · ${p.households} household${p.households > 1 ? 's' : ''}</title></g>`;
    else if (p.type === 'rooftop') out += `<g${c}><rect x="${p.x - 1.7}" y="${p.z - 1.7}" width="3.4" height="3.4" rx=".4" fill="#fff" stroke="${INK}" stroke-width=".5"/>${X(0.95)}<title>Rooftop · ${p.floors} floors · ${p.households} households</title></g>`;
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
    return `<g${click ? ` class="clk ev" data-ev="${c.first.id}" data-type="${c.type}"` : ''}>${svgEvIcon(c.type, x, y, r)}${c.n > 1 ? `<text x="${x + r * 0.9}" y="${y - r * 0.7}" font-size="${r * 1.05}" font-weight="700" fill="${INK}" stroke="#fff" stroke-width=".35" paint-order="stroke">×${c.n}</text>` : ''}<title>${esc(TITLE[c.type])} × ${c.n}</title></g>`; }).join('');
}

// ---------------- left: the city plan (always beside the map) ----------------
const SPOTS = [{ x: -36, z: -36 }, { x: 36, z: 36 }, { x: -36, z: 36 }, { x: 36, z: -36 }, { x: 0, z: -40 }, { x: 40, z: 0 }];
const lvlIx = (peak) => { let b = 0; LEVELS.forEach((v, i) => { if (Math.abs(v - peak) < Math.abs(LEVELS[b] - peak)) b = i; }); return b; };
const ICON = { minus: '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6h8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>', plus: '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6h8M6 2v8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>', x: '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 2l6 6M8 2 2 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>' };
/** the drop points the plan card shows: only once the city has run (they come from the built city, not from the plan) */
const shownRun = () => (run ?? null);
function renderPlan() {
  const p = run && !run.done ? run.plan : plan, lots = buildLots(p, 3), preset = presetOf(p), locked = run && !run.done, R = shownRun();
  let hh = 0, towers = 0; for (const l of lots) { hh += l.households ?? 0; if (l.kind === 'tower') towers++; }
  const centres = p.centres.map((q, k) => `<circle cx="${q.x}" cy="${q.z}" r="${q.r}" fill="#D93A26" fill-opacity="${k === selC ? 0.1 : 0.04}" stroke="#D93A26" stroke-width="${k === selC ? 0.8 : 0.55}" stroke-dasharray="2.4 2" class="hdl" data-ring="${k}"/>
    <g class="ctr" data-c="${k}"><circle cx="${q.x}" cy="${q.z}" r="${k === selC ? 4.2 : 3.6}" fill="#D93A26" stroke="#fff" stroke-width="1" data-c="${k}"/><text x="${q.x}" y="${q.z + 1.5}" text-anchor="middle" font-size="4.2" font-weight="700" fill="#fff" pointer-events="none">${k + 1}</text><title>Centre ${k + 1} · up to ${floorsOfPeak(q.peak)} floors</title></g>`).join('');
  const t = R?.built.infra.stats.byType;
  $('l10-plan').innerHTML = `
    <div class="p-head"><h2><span class="stepno">1</span>City plan</h2><span class="small">${locked ? 'running · locked' : 'you are the planner'}</span></div>
    <span class="seg presets" role="group" aria-label="Preset layouts">${Object.entries(PRESETS).map(([k, v]) => `<button type="button" data-preset="${k}" aria-pressed="${k === preset}" ${locked ? 'disabled' : ''}>${v.label}</button>`).join('')}<button type="button" aria-pressed="${!preset}" disabled>Custom</button></span>
    <svg id="l10-plansvg" class="plan-svg ${locked ? '' : 'edit'} mini" viewBox="-62 -62 124 124" role="img" aria-label="City plan: drag a red centre to move it, drag its ring to change its reach">${lotsSVG(lots)}${R ? infraSVG(R.built.infra) : ''}${centres}</svg>
    <div class="p-sum"><span><b>${hh}</b> homes</span><span><b>${towers}</b> towers</span>${t ? `<span><b>${t.private}</b> yard · <b>${t.rooftop}</b> roof · <b>${t.locker}</b> locker</span>` : ''}</div>
    ${R ? '' : '<div class="p-sum diff">drop points appear when the city runs</div>'}
    <div class="c-list" role="list" aria-label="Density centres">${p.centres.map((q, k) => `<div class="c-row ${k === selC ? 'on' : ''}" role="listitem" data-row="${k}">
        <span class="num">${k + 1}</span>
        <span class="step sm"><button type="button" class="rnd" data-pd="-1" data-k="${k}" aria-label="Centre ${k + 1} lower" ${locked || lvlIx(q.peak) === 0 ? 'disabled' : ''}>${ICON.minus}</button><b class="far">up to ${floorsOfPeak(q.peak)} fl.</b><button type="button" class="rnd" data-pd="1" data-k="${k}" aria-label="Centre ${k + 1} higher" ${locked || lvlIx(q.peak) === LEVELS.length - 1 ? 'disabled' : ''}>${ICON.plus}</button></span>
        <button type="button" class="del" data-del="${k}" aria-label="Remove centre ${k + 1}" ${locked || p.centres.length <= 1 ? 'disabled' : ''}>${ICON.x}</button>
        <span class="meter ${locked ? '' : 'live'}" data-meter="${k}" role="slider" aria-label="Centre ${k + 1} density" aria-valuemin="1" aria-valuemax="${LEVELS.length}" aria-valuenow="${lvlIx(q.peak) + 1}">${LEVELS.map((_, i) => `<i data-lv="${i}" class="${i <= lvlIx(q.peak) ? 'on' : ''}"></i>`).join('')}</span>
      </div>`).join('')}
      ${p.centres.length < 4 ? `<button type="button" class="add" data-add="1" ${locked ? 'disabled' : ''}>${ICON.plus} Add a centre</button>` : ''}
    </div>
    <span class="small hint">Drag a red dot to move it, drag its ring to change how far it reaches.</span>
    <div class="p-legend"><span><i style="background:${KIND_FILL.house}"></i>houses</span><span><i style="background:${KIND_FILL.mid}"></i>4–8 fl.</span><span><i style="background:${KIND_FILL.tower}"></i>towers</span><span><i style="background:${KIND_FILL.park}"></i>park</span>${R ? `<span><svg viewBox="-2 -2 4 4"><path d="M-1 -1L1 1M1 -1L-1 1" stroke="${INK}" stroke-width=".5"/></svg>yard</span><span><svg viewBox="-2 -2 4 4"><rect x="-1.6" y="-1.6" width="3.2" height="3.2" fill="#fff" stroke="${INK}" stroke-width=".4"/><path d="M-.9 -.9L.9 .9M.9 -.9L-.9 .9" stroke="${INK}" stroke-width=".45"/></svg>roof</span><span><svg viewBox="-2 -2 4 4"><rect x="-1.8" y="-1.1" width="3.6" height="2.2" fill="${INK}"/></svg>locker</span>` : ''}</div>`;
}
let drag = null, meterDrag = null;
/** the density bar of a centre: press a segment (or drag along the bar) to set that level */
const meterLevel = (bar, e) => { const b = bar.getBoundingClientRect(); return Math.max(0, Math.min(LEVELS.length - 1, Math.floor((e.clientX - b.left) / b.width * LEVELS.length))); };
function setMeter(k, lv, settle) { const c = plan.centres[k]; if (!c) return; selC = k; if (c.peak !== LEVELS[lv]) { c.peak = LEVELS[lv]; if (!settle) renderPlan(); } if (settle) planChanged(); }
$('l10-plan').addEventListener('pointerdown', (e) => { const bar = e.target.closest('[data-meter]'); if (!bar || (run && !run.done)) return; e.preventDefault(); meterDrag = { k: +bar.dataset.meter }; setMeter(meterDrag.k, meterLevel(bar, e), false); });
window.addEventListener('pointermove', (e) => { if (!meterDrag) return; const bar = $('l10-plan').querySelector(`[data-meter="${meterDrag.k}"]`); if (bar) setMeter(meterDrag.k, meterLevel(bar, e), false); });
window.addEventListener('pointerup', () => { if (meterDrag) { const k = meterDrag.k; meterDrag = null; setMeter(k, lvlIx(plan.centres[k]?.peak ?? 0), true); } });
const svgPt = (svg, e) => { const r = svg.getBoundingClientRect(); return { x: -62 + (e.clientX - r.left) / r.width * 124, z: -62 + (e.clientY - r.top) / r.height * 124 }; };
$('l10-plan').addEventListener('pointerdown', (e) => {
  const svg = e.target.closest('#l10-plansvg'); if (!svg || (run && !run.done)) return;
  const t = e.target;
  const ctr = t.closest('[data-c]');
  if (ctr) { selC = +ctr.dataset.c; drag = { k: selC, mode: 'move' }; }
  else if (t.dataset.ring != null) { selC = +t.dataset.ring; drag = { k: selC, mode: 'size' }; }
  else return;
  e.preventDefault(); renderPlan();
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
  if (run && !run.done) return;
  const pr = e.target.closest('[data-preset]'); if (pr) { plan.centres = clonePlan(PRESETS[pr.dataset.preset].centres); selC = 0; planChanged(); return; }
  const add = e.target.closest('[data-add]');
  if (add && plan.centres.length < 4) { const sp = SPOTS.find((q) => plan.centres.every((c) => Math.hypot(c.x - q.x, c.z - q.z) > 34)) ?? SPOTS[plan.centres.length]; plan.centres.push({ ...sp, r: 26, peak: 2.5 }); selC = plan.centres.length - 1; planChanged(); return; }
  const del = e.target.closest('[data-del]'); if (del && !del.disabled && plan.centres.length > 1) { plan.centres.splice(+del.dataset.del, 1); selC = Math.min(selC, plan.centres.length - 1); planChanged(); return; }
  const pd = e.target.closest('[data-pd]'); if (pd && !pd.disabled) { const k = +pd.dataset.k, c = plan.centres[k]; selC = k; c.peak = LEVELS[Math.max(0, Math.min(LEVELS.length - 1, lvlIx(c.peak) + +pd.dataset.pd))]; planChanged(); return; }
  const row = e.target.closest('[data-row]'); if (row) { selC = +row.dataset.row; renderPlan(); }
});
// hovering a row lights its centre on the plan
$('l10-plan').addEventListener('mouseover', (e) => { const row = e.target.closest('[data-row]'); const svg = $('l10-plansvg'); if (!svg) return; svg.querySelectorAll('[data-ring]').forEach((c) => c.classList.toggle('hot', row && c.dataset.ring === row.dataset.row)); });
/** a plan or fleet edit: redraw now; the 3D city follows once the user stops editing */
function planChanged() {
  store.set('l10.v31.plan', plan);
  if (run?.done) { run = null; world = null; stage.syncInfra([], []); scoreOpen = false; renderScore(); }
  renderPlan(); renderBoard(); renderStatus(); renderSide();
  clearTimeout(previewTimer); previewTimer = setTimeout(() => { if (!run && mode === 'map') showPreview(); }, 350);
}
function showPreview() { stage.clear(); world = null; buildCity(plan); stage.syncInfra([], []); }

// ---------------- right: run (big play / pause) + fleet ----------------
let touchedFleet = false;
const PAUSE_SVG = '<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><rect x="4" y="3" width="5" height="16" rx="1.5" fill="#fff"/><rect x="13" y="3" width="5" height="16" rx="1.5" fill="#fff"/></svg>', PLAY_SVG = '<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4l13 8-13 8z" fill="#fff"/></svg>';
const runText = () => {
  const S = world?.state, live = run && !run.done;
  return { live, playing: live && running, frac: live && S ? Math.min(1, S.t / (SHIFT_MIN * 60)) : run?.done ? 1 : 0,
    title: run ? `Run ${run.n} · ${run.label}` : `Run ${runCount + 1} · ${planLabel(plan)}`,
    hint: !run ? `press play to run ${planLabel(plan)} · ${SHIFT_MIN} min shift` : run.done ? 'shift over · change the plan or play again' : `${running ? 'running' : 'paused'} · ${fmtT(S?.t ?? 0)} of ${fmtT(SHIFT_MIN * 60)} · ${S?.events.length ?? 0} events` };
};
/** the whole right column; it is rebuilt only when its controls change (never while a click may be on its way) */
function renderBoard() {
  const el = $('l10-board'), { live, playing, frac, title, hint } = runText(), n = live ? run.plan.drones : plan.drones;
  el.innerHTML = `<section class="fleetcard">
      <div class="head"><h2><span class="stepno">2</span>Fleet</h2><span class="small">you are the operator</span></div>
      <div class="p-row"><span class="lbl">Drones</span><span class="step lg"><button type="button" class="rnd" data-dr="-1" aria-label="One drone fewer" ${plan.drones <= 3 || live ? 'disabled' : ''}>${ICON.minus}</button><b>${n}</b><button type="button" class="rnd on" data-dr="1" aria-label="One drone more" ${plan.drones >= FLEET_MAX || live ? 'disabled' : ''}>${ICON.plus}</button></span></div>
      <div class="dots ${live ? '' : 'live'}" role="group" aria-label="Number of drones">${Array.from({ length: FLEET_MAX }, (_, k) => `<button type="button" data-dn="${k + 1}" class="${k < n ? 'on' : ''}" aria-label="${k + 1} drones" ${live || k < 2 ? 'disabled' : ''}></button>`).join('')}</div>
      <div class="p-row"><span class="lbl">Agent memory</span><button type="button" class="toggle" data-act="mem" aria-pressed="${plan.memory !== 'fresh'}" ${live ? 'disabled' : ''}>${plan.memory === 'fresh' ? 'Fresh' : 'Retained'}</button></div>
      <div class="p-row"><span class="lbl">Flight trails</span><button type="button" class="toggle" data-act="trails" aria-pressed="${showTrails}">${showTrails ? 'Shown' : 'Hidden'}</button></div>
    </section>
    <section class="run">
      <div class="head"><h2><span class="stepno">3</span>Run</h2><span class="small">one ${SHIFT_MIN}-minute shift</span></div>
      <div class="play-row"><button type="button" class="play" data-act="play" aria-label="${playing ? 'Pause' : 'Play'}">${playing ? PAUSE_SVG : PLAY_SVG}</button>
        <div class="play-txt"><b data-live="title">${esc(title)}</b><span class="small" data-live="hint">${hint}</span><div class="prog"><i data-live="bar" style="width:${(frac * 100).toFixed(1)}%"></i></div></div></div>
      ${!run && !runs.length && !touchedFleet ? '<p class="nudge">Set the plan (1) and the fleet (2) first, then press play.</p>' : ''}
      <div class="p-row"><span class="lbl">Speed</span><span class="seg" role="group" aria-label="Speed">${SPEEDS.map((v, i) => `<button type="button" data-speed="${i}" aria-pressed="${i === speedIx}">${v}×</button>`).join('')}</span></div>
      <div class="runbtns"><button type="button" class="pill" data-act="skip">${run?.done ? 'Open the report' : 'Skip to results'}</button>${live ? '<button type="button" class="pill" data-act="stop">Stop</button>' : ''}</div>
    </section>`;
}
/** while a run plays only the clock, the text and the bar change: no rebuild, so the pause button always takes the click */
function tickBoard() {
  const el = $('l10-board'), { frac, title, hint } = runText(), q = (k) => el.querySelector(`[data-live="${k}"]`);
  if (q('title')) q('title').textContent = title; if (q('hint')) q('hint').textContent = hint; if (q('bar')) q('bar').style.width = `${(frac * 100).toFixed(1)}%`;
}
$('l10-board').addEventListener('click', (e) => {
  const sp = e.target.closest('[data-speed]'); if (sp) { speedIx = +sp.dataset.speed; renderBoard(); return; }
  const dr = e.target.closest('[data-dr]'); if (dr && !dr.disabled) { touchedFleet = true; plan.drones = Math.max(3, Math.min(FLEET_MAX, plan.drones + +dr.dataset.dr)); planChanged(); return; }
  const dn = e.target.closest('[data-dn]'); if (dn && !dn.disabled) { touchedFleet = true; plan.drones = Math.max(3, Math.min(FLEET_MAX, +dn.dataset.dn)); planChanged(); return; }
  const a = e.target.closest('[data-act]')?.dataset.act; if (!a) return;
  if (a === 'play') { if (!run || run.done) startRun(); else { running = !running; renderBoard(); } }
  if (a === 'skip') { if (run?.done) { scoreOpen = true; renderScore(); } else { if (!run) startRun(); finishInstantly(); } }
  if (a === 'stop') { stage.syncInfra([], []); run = null; running = false; world = null; stage.clear(); toast('Run stopped.'); renderPlan(); renderBoard(); renderSide(); renderStatus(); }
  if (a === 'mem') { touchedFleet = true; plan.memory = plan.memory === 'fresh' ? 'retained' : 'fresh'; planChanged(); }
  if (a === 'trails') { showTrails = !showTrails; renderBoard(); }
});
// hovering a drone dot previews that fleet size
$('l10-board').addEventListener('mouseover', (e) => { const dn = e.target.closest('[data-dn]'); const dots = $('l10-board').querySelector('.dots'); if (!dots) return; const k = dn && !dn.disabled ? +dn.dataset.dn : 0; dots.querySelectorAll('[data-dn]').forEach((b) => b.classList.toggle('pre', k > 0 && +b.dataset.dn <= k)); });
$('l10-board').addEventListener('mouseleave', () => $('l10-board').querySelectorAll('.dots .pre').forEach((b) => b.classList.remove('pre')));

// ---------------- a run: one city, one 10-minute shift ----------------
function startRun() {
  if (plan.memory === 'fresh') for (const k of Object.keys(memory)) delete memory[k];
  const p = clonePlan(plan); stage.clear(); const b = buildCity(p);
  const sig = planSig(p), same = lastOfPlan.get(sig) ?? null;
  run = { n: ++runCount, plan: p, label: planLabel(p), built: b, world: makeWorld(b, p), card: null, done: false, sameAs: same };
  lastOfPlan.set(sig, run.n);
  revealInfra(b.infra);
  world = run.world; running = true; logSig = ''; scoreOpen = false; renderScore();
  if (mode !== 'map') setMode('map');
  toast(`Run ${run.n} · ${run.label}: ${b.infra.stats.households} homes, ${world.state.drones.length} drones`);
  renderPlan(); renderBoard(); renderSide(); renderStatus();
}
function finishInstantly() {
  if (!run || run.done) return;
  run.world.run(SHIFT_MIN * 60 + 0.5); completeRun();
}
function completeRun() {
  run.card = run.world.scorecard(); run.done = true; running = false; store.set('l10.v3.memory', memory);
  runs.push(run); while (runs.length > MEMORY_RUNS) runs.shift(); memIx = repIx = runs.length - 1;   // every run stays until the page is closed or refreshed
  scoreOpen = true; renderScore(); renderPlan(); renderBoard(); renderStatus();
  toast(`Run ${run.n} done: here is the report.`);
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
/** the run history: one numbered bullet per run of this visit; a bullet opens that run's report (Map) or its Memory (Memory) */
let statusSig = '';
function renderStatus() {
  const el = $('l10-status'), liveN = run && !run.done ? run.n : null;
  el.hidden = mode !== 'memory' || !runs.length; if (el.hidden) return;
  const sel = memIx, sig = `${runs.map((r) => r.n).join()}|${liveN}|${sel}|${mode}`;
  if (sig === statusSig) return; statusSig = sig;
  el.innerHTML = `<span class="rl">Runs</span>${runs.map((r, i) => `<button type="button" class="rb" data-rb="${i}" aria-pressed="${i === sel}" title="Run ${r.n} · ${esc(r.label)} · ${r.plan.drones} drones · ${r.card.eventsTotal} events">${r.n}</button>`).join('')}`;
}
function selectRun(i) {
  if (!runs[i]) return; repIx = memIx = i;
  if (mode === 'memory') { renderMemory(); clearReplayView(); autoReplay(); if (scoreOpen) renderScore(); } else { scoreOpen = true; renderScore(); }
  statusSig = ''; renderStatus();
}
$('l10-status').addEventListener('click', (e) => { const b = e.target.closest('[data-rb]'); if (b) selectRun(+b.dataset.rb); });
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

// ---------------- drop points: they pop into the 3D city when it runs (stage.js draws and animates them) ----------------
function revealInfra(infra) { stage.syncInfra(infra.points, infra.hubs, { pop: true }); }

// ---------------- Memory: a finished run on the plan (left) + a zoomed replay (right) ----------------
const memFocus = new Set();   // event types highlighted on the Memory plan
function renderMemory() {
  const el = $('l10-memory');
  if (!runs.length) { el.innerHTML = '<div class="p-head"><div><h2>Memory</h2><p>Run a city first. Every run is recorded here: the plan, where the drones flew and every event, with a replay.</p></div></div>'; return; }
  if (!runs[memIx]) memIx = runs.length - 1;
  statusSig = ''; renderStatus();
  const r = runs[memIx], S = r.world.state, b = r.built;
  const counts = Object.fromEntries(EVENT_TYPES.map((t) => [t, S.events.filter((e) => e.type === t).length]));
  el.innerHTML = `<div class="p-head"><div><h2>Memory</h2></div><span class="grow"></span>
      <button type="button" class="pill" data-mrep="1">Report</button><button type="button" class="black" data-reuse="${memIx}" title="Load this run's plan and fleet into the plan card, to change it and run again">Start from this run</button></div>
    <svg class="plan-svg" id="l10-memsvg" viewBox="-62 -62 124 124" role="img" aria-label="Run ${r.n} on the plan: drop points, routes and events">${lotsSVG(b.lots)}${tracksSVG(S)}${infraSVG(b.infra, { click: true })}${clustersSVG(S, { click: true })}
      ${S.drones.map((d) => `<g class="clk" data-drone="${d.id}"><circle cx="${d.x.toFixed(1)}" cy="${d.z.toFixed(1)}" r="1.5" fill="#fff" stroke="${INK}" stroke-width=".5"/><text x="${d.x.toFixed(1)}" y="${(d.z - 2).toFixed(1)}" text-anchor="middle" font-size="2" fill="${INK}">${d.id.slice(2)}</text></g>`).join('')}</svg>
    <div class="m-events">${EVENT_TYPES.filter((t) => counts[t]).map((t) => `<button type="button" data-ftype="${t}" aria-pressed="${memFocus.has(t)}">${evIcon(t, 22)}${esc(TITLE[t])} ×${counts[t]}</button>`).join('') || '<span class="small" style="border:0">No events in this run.</span>'}</div>`;
  const svg = $('l10-memsvg'); svg.classList.toggle('focus', memFocus.size > 0);
  svg.querySelectorAll('[data-ev]').forEach((g) => g.classList.toggle('hot', memFocus.has(g.dataset.type)));
}
$('l10-memory').addEventListener('click', (e) => {
  const ru = e.target.closest('[data-reuse]');
  if (ru) {
    if (run && !run.done) { toast('Stop the current run first.'); return; }
    const r = runs[+ru.dataset.reuse]; if (!r) return;
    plan = { ...plan, ...clonePlan(r.plan) }; selC = 0; setMode('map'); planChanged(); toast(`Plan of run ${r.n} loaded: change it and press play.`); return;
  }
  const mr = e.target.closest('[data-mrun]'); if (mr) { memIx = repIx = +mr.dataset.mrun; if (scoreOpen) renderScore(); replay = null; memFocus.clear(); renderMemory(); clearReplayView(); autoReplay(); statusSig = ''; renderStatus(); return; }
  if (e.target.closest('[data-mrep]')) { repIx = memIx; scoreOpen = true; renderScore(); statusSig = ''; renderStatus(); return; }
  const ft = e.target.closest('[data-ftype]'); if (ft) { const t = ft.dataset.ftype; memFocus.has(t) ? memFocus.delete(t) : memFocus.add(t); renderMemory(); return; }
  const r = runs[memIx]; if (!r) return; const S = r.world.state;
  const ev = e.target.closest('[data-ev]'); if (ev) { const x = S.events.find((q) => q.id === ev.dataset.ev); if (x) startReplay(memIx, x.drone, x.opened - 6, `${TITLE[x.type]} · ${x.drone}`); return; }
  const pt = e.target.closest('[data-pt]'); if (pt) { const o = S.orders.filter((q) => q.addr.point.id === pt.dataset.pt && q.tDone != null).at(-1); if (o) startReplay(memIx, o.drone, o.tDone - 25, `${o.addr.name} · order #${o.id}`); else toast('Nothing was delivered here in this run.'); return; }
  const dr = e.target.closest('[data-drone]'); if (dr) { const d = S.drones.find((q) => q.id === dr.dataset.drone), last = d.log.filter((q) => q.code === 'DEPART').at(-1); startReplay(memIx, d.id, (last?.t ?? S.t - 40) - 2, `${d.id} · its last trip`); }
});
/** Memory never opens empty: it plays the run's first two-drone conflict (else its first event, else its first delivery) */
const AUTO_ORDER = ['conflict', 'ped', 'nofly', 'dog', 'car', 'pigeon', 'occluded'];
function autoReplay() {
  const r = runs[memIx]; if (!r) return; const S = r.world.state;
  for (const t of AUTO_ORDER) { const x = S.events.find((q) => q.type === t && q.drone); if (x) { startReplay(memIx, x.drone, x.opened - 6, `${TITLE[x.type]} · ${x.drone}`); return; } }
  const o = S.orders.find((q) => q.tDone != null && q.drone); if (o) startReplay(memIx, o.drone, o.tDone - 25, `${o.addr.name} · order #${o.id}`);
}
/** replays are re-simulated: the world is deterministic, so the same run re-played to a moment shows exactly what happened */
function startReplay(ix, droneId, t0, label) {
  const r = runs[ix]; if (!r) return;
  if (replay?.world) stage.clear();
  const b = useBuilt(r.built); const w = makeWorld(b, r.plan); w.run(Math.max(0, t0));
  stage.clear(); stage.resetFocus();
  // the replay lasts until the event it shows is over (plus a few seconds), never a fixed 40 s that could cut it off in the middle
  const ev = r.world.state.events.find((e) => e.drone === droneId && Math.abs(e.opened - (t0 + 6)) < 0.6), tEnd = Math.max(0, t0) + (ev ? Math.min(150, Math.max(40, (ev.closedAt ?? ev.opened + 30) - t0 + 8)) : 40);
  replay = { ix, n: r.n, world: w, droneId, t0: Math.max(0, t0), tEnd, label }; sizeBig();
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
  for (const z of w.activeZones()) if (dist(z, d) < 14) { const q = P(z.x, z.z, 0.6); L.push({ ...q, side: 'r', cls: 'red', text: `No-fly zone · ${z.kind === 'parade' ? 'parade' : z.name} · ${Math.ceil(z.t1 - S.t)} s` }); }
  const cl = w.activeCloud(); if (cl && dist(cl, d) < 14) { const q = P(cl.x, cl.z, cl.top * 0.5); L.push({ ...q, side: 'r', text: 'Confetti' }); }
  const sx = $('l10-view').clientWidth / W, sy = $('l10-view').clientHeight / H, GAP = 24, OFF = 16, vis = L.filter((l) => l.x > 0 && l.x < W && l.y > 0 && l.y < H);
  for (const side of ['l', 'r']) { const col = vis.filter((l) => l.side === side).sort((p, q) => p.y - q.y); let last = 70 / sy - GAP / sy; for (const l of col) { l.ly = Math.max(l.y, last + GAP / sy); last = l.ly; } }
  $('l10-labels').innerHTML = vis.map((l) => `<span class="label ${l.side} ${l.cls ?? ''}" style="left:${(l.x + (l.side === 'l' ? -OFF : OFF)) * sx}px;top:${l.ly * sy}px">${esc(l.text)}</span>`).join('');
}
function renderTimeline(w, d) {
  const S = w.state, t0 = replay.t0, span = replay.tEnd - t0, keys = new Set(['EVENT', 'RULE', 'ADAPT', 'ABORT', 'DELIVERED', 'VERIFY_FAIL', 'PICKUP']);
  const ev = d.log.filter((e) => e.t >= t0 && keys.has(e.code)), ended = S.t >= replay.tEnd - 0.05, f = Math.min(100, (S.t - t0) / span * 100);
  $('l10-timeline').innerHTML = `<button type="button" class="rp-play" data-rp="toggle" aria-label="${replay.paused || ended ? 'Play' : 'Pause'}">${replay.paused || ended ? '<svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4l13 8-13 8z" fill="#fff"/></svg>' : '<svg width="14" height="14" viewBox="0 0 22 22" aria-hidden="true"><rect x="4" y="3" width="5" height="16" rx="1.5" fill="#fff"/><rect x="13" y="3" width="5" height="16" rx="1.5" fill="#fff"/></svg>'}</button>
    <div class="track" data-rp="seek" title="Click or drag to jump"><div class="line"></div><div class="fill" style="width:${f}%"></div>${ev.map((e) => `<span class="tick" style="left:${(e.t - t0) / span * 100}%" data-text="${esc(`${e.time} · ${e.text}`)}"></span>`).join('')}<span class="knob" style="left:${f}%"></span></div>
    <span class="dist">${fmtT(S.t)} · ${esc(ev.at(-1)?.text ?? phaseText(d))}</span><button type="button" class="pill" id="l10-again">Replay again</button>`;
}
/** jump to a moment of the replay: forward by stepping on, backward by re-simulating from the start (the world is deterministic) */
function seekReplay(t) {
  if (!replay) return; t = Math.max(replay.t0, Math.min(replay.tEnd, t));
  const r = runs[replay.ix]; let w = replay.world;
  if (t < w.state.t - 0.05) { w = makeWorld(useBuilt(r.built), r.plan); w.run(t); stage.clear(); replay.world = w; } else if (t > w.state.t) w.run(t - w.state.t);
  const d = w.droneOf(replay.droneId); if (d) renderTimeline(w, d);
}
let scrub = false;
const seekAt = (e) => { const tr = $('l10-timeline').querySelector('.track'); if (!tr || !replay) return; const b = tr.getBoundingClientRect(); seekReplay(replay.t0 + Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)) * (replay.tEnd - replay.t0)); };
$('l10-timeline').addEventListener('pointerdown', (e) => { if (e.target.closest('[data-rp="seek"]') && replay) { scrub = true; replay.paused = true; seekAt(e); } });
window.addEventListener('pointermove', (e) => { if (scrub) seekAt(e); });
window.addEventListener('pointerup', () => { scrub = false; });
$('l10-timeline').addEventListener('click', (e) => {
  if (!replay) return;
  if (e.target.id === 'l10-again') { startReplay(replay.ix, replay.droneId, replay.t0, replay.label); return; }
  if (e.target.closest('[data-rp="toggle"]')) {
    const ended = replay.world.state.t >= replay.tEnd - 0.05;
    if (ended) { seekReplay(replay.t0); replay.paused = false; } else replay.paused = !replay.paused;
    const d = replay.world.droneOf(replay.droneId); if (d) renderTimeline(replay.world, d);
  }
});
$('l10-rot').addEventListener('click', () => { if (replay) replay.view = ((replay.view ?? 0) + 1) % 4; });
$('l10-know').addEventListener('click', () => { showKnow = !showKnow; $('l10-know').setAttribute('aria-pressed', String(showKnow)); });

// ---------------- report: the last runs side by side ----------------
const STATE = [['w', 'At the drop spot', INK], ['f', 'Flying', '#8E8B85'], ['p', 'At the shop', '#B9B5AE'], ['h', 'Holding (queue / yield)', TIER_COLOR[3]], ['a', 'Handling an event', TIER_COLOR[1]], ['r', 'Going home', LIGHT], ['i', 'At the hub', '#EEEBE4']];
const STATE_OF = Object.fromEntries(STATE.map(([k, l, c]) => [k, { l, c }]));
function ganttSVG(S) {
  const rows = S.gantt ?? [], T = Math.max(1, ...rows.map((r) => r.length)), W = 300, RH = 6, G = 2, H = rows.length * (RH + G);
  const bars = rows.map((r, i) => { let out = '', k = 0; while (k < r.length) { let j = k; while (j < r.length && r[j] === r[k]) j++; const st = STATE_OF[r[k]] ?? STATE_OF.i; out += `<rect x="${(k / T * W).toFixed(2)}" y="${i * (RH + G)}" width="${Math.max(0.5, (j - k) / T * W).toFixed(2)}" height="${RH}" fill="${st.c}"><title>${S.drones[i].id} · ${fmtT(k)}–${fmtT(j)} · ${st.l}</title></rect>`; k = j; } return out; }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;display:block" role="img" aria-label="What each drone did">${bars}</svg>`;
}
const arrow = (cur, prev, better) => { if (prev == null || cur == null || cur === prev) return ''; const up = cur > prev, good = better > 0 ? up : !up; return ` <em style="font-style:normal;font-size:11px;font-weight:600;color:${good ? '#2E9A57' : '#D93A26'}">${up ? '▲' : '▼'}${Math.abs(+(cur - prev).toFixed(1))}</em>`; };
const tabsHTML = () => `<div class="sc-tabs" role="tablist"><button type="button" role="tab" data-sc="tab-report" aria-pressed="${repTab === 'report'}">Report</button><button type="button" role="tab" data-sc="tab-history" aria-pressed="${repTab === 'history'}">History</button><button type="button" class="pill" data-sc="close">Close</button></div>`;
/** one small line chart per measure across every run: see what a change of plan, drones or memory did to the numbers */
/** the density level of a run, from its plan: the mean FAR (floor-area ratio) over the lots the planner shaped */
const densityOf = (r) => { const L = r.built.lots.filter((l) => !l.fixed && l.far != null); return L.length ? +(L.reduce((a, l) => a + l.far, 0) / L.length).toFixed(2) : 0; };
const HIST = [
  ['Density (average FAR)', '', (r) => densityOf(r), 0],
  ['Completed deliveries', '%', (r) => r.card.handedPct, 1], ['Average delivery time', ' min', (r) => r.card.toHandMin, -1], ['Residents walk', ' m', (r) => r.card.walkAvgM, -1],
  ['Fleet busy', '%', (r) => r.card.busyPct, -1], ['Events', '', (r) => r.card.eventsTotal, -1], ['Two-drone conflicts', '', (r) => r.card.conflicts, -1],
  ['Homes', '', (r) => r.card.households, 0], ['Orders', '', (r) => r.card.received, 0], ['Moved to another spot', '', (r) => r.card.fallbacks, -1], ['Sent home', '', (r) => r.card.returned, -1], null];
/** one line chart per measure across every run (it grows wider with the runs; the box scrolls). A measure with nothing to count is 0, never a gap. */
function histChart([title, unit, fn]) {
  const n = runs.length, sel = Math.min(Math.max(repIx, 0), n - 1), W = Math.max(290, n * 58), H = 84, L = 22, R = 22, T = 16, B = 26, base = H - B, vals = runs.map((r) => fn(r) ?? 0), mn = Math.min(...vals), mx = Math.max(...vals), pad = (mx - mn) * 0.2 || Math.max(1, Math.abs(mx) * 0.1), lo = mn - pad, hi = mx + pad, span = hi - lo;
  const X = (i) => (n === 1 ? W / 2 : L + i / (n - 1) * (W - L - R)), Y = (v) => T + (1 - (v - lo) / span) * (base - T);
  const UP = '#1FA463', DN = '#D93A26', GREY = '#B4B0A8', dir = (i) => (i < 1 ? 0 : Math.sign(vals[i] - vals[i - 1])), col = (i) => (dir(i) > 0 ? UP : dir(i) < 0 ? DN : '#8E8B85');
  const seg = (i, c, w) => `<line x1="${X(i - 1).toFixed(1)}" y1="${Y(vals[i - 1]).toFixed(1)}" x2="${X(i).toFixed(1)}" y2="${Y(vals[i]).toFixed(1)}" stroke="${c}" stroke-width="${w}" stroke-linecap="round"/>`;
  const area = (i, c, op) => `<path d="M${X(i - 1).toFixed(1)} ${Y(vals[i - 1]).toFixed(1)}L${X(i).toFixed(1)} ${Y(vals[i]).toFixed(1)}L${X(i).toFixed(1)} ${base}L${X(i - 1).toFixed(1)} ${base}Z" fill="${c}" fill-opacity="${op}"/>`;
  let fills = '', lines = '';
  for (let i = 1; i < n; i++) { const on = i <= sel; fills += area(i, on ? col(i) : GREY, on ? 0.16 : 0.1); lines += seg(i, on ? col(i) : GREY, on ? 2.2 : 1.4); }
  const cur = col(sel);
  return `<div class="hc"><div class="hh"><span>${title}</span><b>${fmtN(vals[sel], unit)}</b></div>
    <svg viewBox="0 0 ${W} ${H}" style="min-width:${W}px" role="img" aria-label="${esc(title)} for each run"><line x1="${L - 8}" x2="${W - R + 8}" y1="${base}" y2="${base}" stroke="${LIGHT}"/>${fills}
    <line x1="${X(sel).toFixed(1)}" x2="${X(sel).toFixed(1)}" y1="${T - 6}" y2="${base}" stroke="${cur}" stroke-width="1" stroke-dasharray="2 3" opacity=".7"/>${lines}
    ${vals.map((v, i) => `<g class="hp" data-hrun="${i}"><rect x="${(X(i) - 14).toFixed(1)}" y="0" width="28" height="${H}" fill="transparent"/><circle cx="${X(i).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="${i === sel ? 5 : 2.6}" fill="${i === sel ? cur : i < sel ? col(i) : GREY}" stroke="${i === sel ? '#fff' : 'none'}" stroke-width="1.6"/><text x="${X(i).toFixed(1)}" y="${(Y(v) - 8).toFixed(1)}" text-anchor="middle" font-size="${i === sel ? 10 : 9}" font-weight="${i === sel ? 700 : 400}" fill="${i === sel ? INK : MUTED}">${v}</text><title>Run ${runs[i].n} · ${esc(runs[i].label)}: ${v}${unit}</title></g>`).join('')}
    ${runs.map((r, i) => `<text x="${X(i).toFixed(1)}" y="${H - 14}" text-anchor="middle" font-size="9" font-weight="${i === sel ? 700 : 400}" fill="${i === sel ? INK : MUTED}">${r.n}</text><text x="${X(i).toFixed(1)}" y="${H - 4}" text-anchor="middle" font-size="8" fill="${MUTED}">${esc(r.label)}</text>`).join('')}</svg></div>`;
}
/** the selected run read as a short report: a verdict from backlog, load and airspace, plus how it compares with the best run so far */
function summaryHTML() {
  const q = (r) => r.card.handedPct * 1000 - (r.card.toHandMin ?? 0) * 10 - r.card.conflicts - r.plan.drones * 0.01;
  const best = runs.reduce((b, r) => (q(r) > q(b) ? r : b), runs[0]), r = runs[Math.min(Math.max(repIx, 0), runs.length - 1)], c = r.card;
  const [word, tone, why] = c.backlog > 0 ? ['Under-served', '#D93A26', `${c.backlog} of ${c.received} orders never got a drone; the ${r.plan.drones}-drone fleet was busy ${c.busyPct}% of the time.`]
    : c.handedPct < 80 ? ['Partly served', '#D98A00', `Only ${c.handedN} of ${c.received} orders reached residents; the rest were sent home or lost to events, not to a lack of drones (busy ${c.busyPct}%).`]
    : c.busyPct >= 85 ? ['At capacity', '#D98A00', `Orders were served, but drones were busy ${c.busyPct}% of the time, so there is no spare room.`]
    : c.busyPct < 40 ? ['Over-supplied', '#5B6BD6', `Every order was served while drones were busy only ${c.busyPct}% of the time; a smaller fleet would do.`]
    : ['Balanced', '#1FA463', `Nearly all orders were served with drones busy ${c.busyPct}% of the time.`];
  const crowd = c.conflicts >= 6 ? ` Airspace was crowded (${c.conflicts} two-drone conflicts).` : '';
  return `<div class="hc rec"><div class="rec-h"><span class="rec-t">Summary · Run ${r.n} ${esc(r.label)}</span><span class="rec-w" style="color:${tone}">${word}</span></div>
    <div class="rec-st"><div><b>${c.handedPct}%</b><span>delivered</span></div><div><b>${c.toHandMin ?? 0} min</b><span>avg delivery</span></div><div><b>${r.plan.drones}</b><span>drones · ${c.received} orders</span></div></div>
    <div class="rec-d">${why}${crowd}</div>
    <div class="rec-f">Best of ${runs.length} run${runs.length > 1 ? 's' : ''}: ${best.n === r.n ? 'this run' : `run ${best.n}`} · ${best.card.handedPct}% delivered · ${best.card.toHandMin ?? 0} min · ${best.plan.drones} drones</div></div>`;
}
function historyHTML() {
  return `${tabsHTML()}<div class="sc-head"><div><h2>History</h2></div></div>
    <div class="scr"><div class="hgrid">${HIST.map((h) => (h ? histChart(h) : summaryHTML())).join('')}</div></div>
    <div class="sc-foot"><button type="button" class="black" data-sc="close">Change the plan and run again</button></div>`;
}
function renderScore() {
  const el = $('l10-score'); el.hidden = !scoreOpen || !runs.length; if (el.hidden) return;
  if (!runs[repIx]) repIx = runs.length - 1;
  const first = 0, rs = runs, cards = rs.map((r) => r.card);   // every run of the visit, side by side
  if (repTab === 'history') { el.innerHTML = historyHTML(); return; }
  const cell = (fn) => rs.map((r, i) => `<div>${fn(cards[i], r, i)}</div>`).join('');
  const big = (v, u, sub, pv, better) => `<span class="big">${fmtN(v, u)}${arrow(v, pv, better)}</span>${sub ? `<span class="sub">${sub}</span>` : ''}`;
  const P = (i) => (i > 0 ? cards[i - 1] : first > 0 ? runs[first - 1].card : null);
  const bars = (rows) => `<div class="bars3">${rows.map(([l, v, max, col, txt]) => `<div class="r"><span>${l}</span><span class="tr"><i style="width:${max ? Math.min(100, v / max * 100) : 0}%;background:${col}"></i></span><b>${txt}</b></div>`).join('')}</div>`;
  const maxWalk = Math.max(1, ...cards.map((c) => c?.walkMaxM ?? 0)), maxYard = Math.max(1, ...cards.map((c) => c.points.private)), maxBox = Math.max(1, ...cards.map((c) => Math.max(c.points.rooftop, c.points.locker)));
  el.innerHTML = `${tabsHTML()}<div class="sc-head"><div><h2>Report</h2></div><button type="button" class="pill" data-sc="close">Close</button></div>
    <div class="scr"><div class="rp3" style="grid-template-columns:130px repeat(${rs.length}, minmax(230px, 1fr))">
      <div class="cnr"></div>${rs.map((r) => `<div class="ch">Run ${r.n} · ${esc(r.label)}<span class="sub" style="display:block;font-weight:400">${r.plan.centres.length} centre${r.plan.centres.length > 1 ? 's' : ''} · ${r.plan.drones} drones · ${r.plan.memory}</span>${r.sameAs ? `<span class="same">same plan as run ${r.sameAs} · ${r.plan.memory === 'fresh' ? 'fresh memory: a repeat' : `memory from run ${r.sameAs}`}</span>` : ''}</div>`).join('')}
      <div class="rh">The city</div>${cell((c, r, i) => `<div class="cityrow"><svg class="thumb" viewBox="-62 -62 124 124">${lotsSVG(r.built.lots)}${infraSVG(r.built.infra)}${clustersSVG(r.world.state, { r: 2.6 })}</svg><div class="evn"><span class="big">${c.eventsTotal}${arrow(c.eventsTotal, P(i)?.eventsTotal, -1)}</span><span class="sub">events</span><span class="sub">${c.conflicts} conflicts</span></div></div>`)}
      <div class="rh">Homes · orders</div>${cell((c, r, i) => big(c.households, '', `${c.received} orders in ${SHIFT_MIN} min`, P(i)?.households, 1))}
      <div class="rh">Completed deliveries</div>${cell((c, r, i) => big(c.handedPct, '%', `${c.handedN} of ${c.received} · ${c.backlog} still waiting for a drone`, P(i)?.handedPct, 1))}
      <div class="rh">Average delivery time</div>${cell((c, r, i) => big(c.toHandMin, ' min', `flight ${fmtN(c.flightMin, ' min')}`, P(i)?.toHandMin, -1))}
      <div class="rh">Drop points</div>${cell((c, r, i) => { return `${bars([['yard', c.points.private, maxYard, INK, c.points.private], ['roof', c.points.rooftop, maxBox, MUTED, c.points.rooftop], ['locker', c.points.locker, maxBox, '#B9B5AE', c.points.locker]])}<span class="sub">${r.built.infra.hubs.length} hub${r.built.infra.hubs.length > 1 ? 's' : ''}</span>`; })}
      <div class="rh">Residents walk</div>${cell((c, r, i) => big((c.walkAvgM ?? 0), ' m', `longest ${fmtN(c.walkMaxM ?? 0, ' m')} · ${c.liftFloors != null ? `lift ${Math.round(c.liftFloors)} floors` : 'no lifts'} · ${c.coveragePct}% within 200 m`, P(i)?.walkAvgM, -1))}
      <div class="rh">Fairness: in hands by home type</div>${cell((c) => bars(['house', 'mid', 'tower'].map((k) => [k === 'mid' ? '4–8 fl.' : k, c.fair[k].handedPct ?? 0, 100, k === 'tower' ? INK : k === 'mid' ? MUTED : '#B9B5AE', c.fair[k].orders ? `${c.fair[k].handedPct}%` : '—'])))}
      <div class="rh">Walk by home type</div>${cell((c) => bars(['house', 'mid', 'tower'].map((k) => [k === 'mid' ? '4–8 fl.' : k, c.fair[k].walkM ?? 0, maxWalk, '#8E8B85', c.fair[k].walkM != null ? `${Math.round(c.fair[k].walkM)} m` : '—'])))}
      <div class="rh">Fleet</div>${cell((c, r, i) => `${big(c.busyPct, '% busy', `${c.drones} drones · ${c.conflicts} conflicts`, P(i)?.busyPct, -1)}${ganttSVG(r.world.state)}`)}
      <div class="rh">Events</div>${cell((c) => `<div class="icons">${EVENT_TYPES.filter((t) => c.byType[t]).map((t) => `<span>${evIcon(t, 16)}×${c.byType[t]}</span>`).join('') || '<span class="sub">none</span>'}</div><span class="sub">${c.fallbacks} moved to another spot · ${c.returned} sent home</span>`)}
    </div></div>
    <div class="rp-legend">${STATE.map(([k, l, c]) => `<span><i style="background:${c}"></i>${l}</span>`).join('')}</div>
    <div class="sc-foot"><button type="button" class="black" data-sc="close">Change the plan and run again</button>${mode === 'memory' ? '' : '<button type="button" class="pill" data-sc="memory">Open Memory</button>'}</div>`;
  const g = el.querySelector('.rp3'); if (g) { const k = rs.length + 1, ch = [...g.children], rows = Math.ceil(ch.length / k); ch.forEach((d, j) => { if (j % k === repIx + 1) d.classList.add('sel', ...(j < k ? ['selT'] : []), ...(j >= (rows - 1) * k ? ['selB'] : [])); }); }
  el.querySelector('.ch.sel')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  statusSig = ''; renderStatus();
}
$('l10-score').addEventListener('click', (e) => {
  const hp = e.target.closest('[data-hrun]'); if (hp) { selectRun(+hp.dataset.hrun); return; }
  const a = e.target.closest('[data-sc]')?.dataset.sc; if (!a) return;
  if (a === 'tab-report' || a === 'tab-history') { repTab = a === 'tab-history' ? 'history' : 'report'; renderScore(); return; }
  scoreOpen = false; renderScore(); statusSig = ''; renderStatus();
  if (a === 'memory') setMode('memory');
});

// ---------------- modes ----------------
function setMode(m) {
  mode = m; document.body.dataset.mode = m; if (scoreOpen && m !== 'map') { scoreOpen = false; renderScore(); }
  document.querySelectorAll('#l10-switch button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
  window.__l10.drawMain = m !== 'memory';
  if (m === 'map') {
    replay = null; stage.clear();
    if (run) { useBuilt(run.built); stage.syncInfra(run.built.infra.points, run.built.infra.hubs); world = run.world; }
    else { clearTimeout(previewTimer); previewTimer = setTimeout(() => { if (!run && mode === 'map') showPreview(); }, 60); }
    renderPlan();
  }
  if (m === 'memory') { stage.clear(); renderMemory(); clearReplayView(); sizeBig(); autoReplay(); }
  logSig = ''; renderBoard(); renderSide(); renderStatus();
}
$('l10-switch').addEventListener('click', (e) => { const b = e.target.closest('[data-mode]'); if (b) setMode(b.dataset.mode); });
function toast(msg) { const t = $('toast'); if (!t) return; t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2600); }
// ---------------- frame loop (called by main.js after it draws the city) ----------------
function frame(dt) {
  hideAirspaceDrones(); stage.animateInfra(performance.now() / 1000, mode === 'memory' ? 0.4 : 1);   // smaller in the close-up replay
  const pr = city.parade;
  if (mode === 'memory') {
    if (replay) {
      const w = replay.world; if (!replay.paused && w.state.t < replay.tEnd && !w.state.done) { let left = dt; while (left > 1e-6) { const s = Math.min(0.1, left); w.step(s); left -= s; } }
      const d = w.droneOf(replay.droneId); stage.sync(w, d?.id);
      if (pr?.paradeVisual && pr.engine?.paradeAtTime) pr.paradeVisual.update(pr.engine.paradeAtTime(w.state.t), w.state.t);
      if (d) { const cam = stage.renderBig(w, d, $('l10-big').getContext('2d'), replay.view ?? 0); drawOverlay(w, d, cam); $('l10-cam').innerHTML = `<span class="dot bg-red" style="width:7px;height:7px"></span>Run ${replay.n} · ${fmtT(w.state.t)} · ${esc(replay.label)}`; if ((uiClock += dt) > 0.25) { uiClock = 0; renderTimeline(w, d); } }
    }
    return;
  }
  if (!world) { fx.style.display = 'none'; return; }
  if (mode === 'map' && run && !run.done && running && !world.state.done) { let left = dt * SPEEDS[speedIx]; while (left > 1e-6 && !world.state.done) { const s = Math.min(0.1, left); world.step(s); left -= s; } if (world.state.done) completeRun(); }
  stage.sync(world, null);
  stage.syncTrails(world, mode === 'map' && showTrails);
  if (pr?.paradeVisual && pr.engine?.paradeAtTime) pr.paradeVisual.update(pr.engine.paradeAtTime(world.state.t), world.state.t);
  fx.style.display = mode === 'map' ? 'block' : 'none';
  if (mode === 'map') drawMap();
  uiClock += dt; memClock += dt;
  if (uiClock > 0.3) { uiClock = 0; renderStatus(); if (mode === 'map') { renderSide(); if (run && !run.done) tickBoard(); } }
  if (memClock > 5) { memClock = 0; store.set('l10.v3.memory', memory); }
}

window.__l10 = { drawMain: true, frame, get world() { return world; }, get run() { return run; }, get runs() { return runs; }, get plan() { return plan; }, setMode, get mode() { return mode; },
  startRun, finishInstantly, fitCity, setPlan: (p) => { plan = { ...plan, ...clonePlan(p) }; planChanged(); }, openScore: () => { scoreOpen = true; renderScore(); },
  advance: (sec) => { for (let t = 0; t < sec && world && !world.state.done; t += 0.1) world.step(0.1); if (world?.state.done && run && !run.done) completeRun(); }, get replay() { return replay; }, startReplay, setSpeed: (i) => { speedIx = i; } };
// guided tour: opt-in on the first visit, reopened any time from the Tour button
const tour = installTour({ prepare() { if (scoreOpen) { scoreOpen = false; renderScore(); } if (mode !== 'map') setMode('map'); } });
$('l10-tour').addEventListener('click', () => tour.start());
setMode('map');
tour.maybeAutoStart();
