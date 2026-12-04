// Last 10m — guided tour. An opt-in, step-by-step walkthrough (Accept / Skip) of the planner and operator screens.
// Brought over from the AIRSPACE tour (tutorial.js): same card, spotlight frame, floating label pill and handwritten margin note,
// restyled for the Last 10m look (paper, ink outline, hard shadow, red accent) and rewritten for this page's controls.
const KEY = 'l10-tour-dismissed';
const CURSOR = '<svg class="tcursor" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M4 2.5l15.5 8.3-6.8 1.9-2.6 6.9z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
const SPARK = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M12 2l1.9 6.1L20 10l-6.1 1.9L12 18l-1.9-6.1L4 10l6.1-1.9z" fill="currentColor"/></svg>';

// sel: what to spotlight · chips: a small preview of the control (chip `hit` carries the cursor) · note: margin scribble
export const STEPS = [
  { welcome: true, title: 'Introducing the Crowded Sky tour', text: 'Your package is ten metres away. In two minutes: plan a city, staff a fleet, press play, and read what the drones did.' },
  { sel: '#l10-plan', tag: '1 · City plan', title: 'You are the city planner', text: 'A few red density centres decide the whole city: the nearer and denser a centre, the taller the buildings around it. What this small plan shows is exactly the city that runs.', chips: ['Houses', '4–8 floors', 'Towers'], hit: 2, note: 'start here' },
  { sel: '#l10-plan .presets', tag: 'Presets', title: 'Three cities to start from', text: 'Low is houses only (about 60 homes), Mixed is mostly 4–8 floors (about 750), High is towers up to 28 floors (about 4,800). Any edit afterwards makes it Custom.', chips: ['Low', 'Mixed', 'High'], hit: 1, note: 'pick one' },
  { sel: '#l10-plansvg', tag: 'Density centres', title: 'Drag a red dot, drag its ring', text: 'Move a centre by dragging its red dot; drag the dashed ring to change how far it reaches. The city on the map follows when you let go.', chips: ['Drag dot · move', 'Drag ring · reach'], hit: 0, note: 'try it' },
  { sel: '#l10-plan .c-list', tag: 'Centres', title: 'One row per centre', text: 'Use − / + (or press along the density bar) to set the tallest building a centre grows, from 2 to 28 floors. × removes a centre; Add a centre gives you up to four.', chips: ['− up to 12 fl. +', 'Add a centre', '×'], hit: 0, note: 'density bar' },
  { sel: '#l10-board .fleetcard', tag: '2 · Fleet', title: 'You are the fleet operator', text: 'Choose 3–14 drones (− / +, or click a dot), whether agents keep what they learn between runs (Retained) or start Fresh, and whether flight trails are drawn.', chips: ['Drones 9', 'Retained', 'Trails'], hit: 0, note: 'then play' },
  { sel: '#l10-board .play-row', tag: '3 · Run', title: 'Press play: one 10-minute shift', text: 'The city is built, drop points pop in (yard spots, rooftops and lockers), and the drones fly. Nobody sits at a console: every event is handled by a rule.', chips: ['▶ Play', '04:12 of 10:00'], hit: 0, note: 'no operator' },
  { sel: '#l10-board .run .seg', tag: 'Speed', title: 'Run it faster', text: 'Play the shift at 1×, 4×, 8× or 16×. “Skip to results” finishes the shift instantly and opens the report; Stop abandons the run.', chips: ['1×', '4×', '8×', '16×'], hit: 2, note: 'speed up' },
  { sel: '#l10-side', tag: 'Drone log', title: 'What the drones did', text: 'Every rule the drones use shows up here as it happens: events met on the way, how they adapted, deliveries and separations.', chips: ['EVENT', 'ADAPT', 'DELIVERED'], hit: 1, note: 'live log' },
  { sel: '#l10-trails', tag: 'Trails', title: 'Flight trails on the map', text: 'Show or hide the lines each drone has flown, drawn on the 3D city and on the plan.', chips: ['Trails on', 'Trails off'], hit: 0, note: 'toggle' },
  { sel: '#l10-switch', tag: 'Map · Memory', title: 'Map now, Memory afterwards', text: 'Map is the live city. Memory keeps every run of this visit: the plan, where the drones flew and every event, with a zoomed replay of any moment you click.', chips: ['Map', 'Memory'], hit: 1, note: 'replay' },
  { sel: '#l10-board .runbtns', tag: 'Report', title: 'Read the verdict', text: 'When a shift ends, the report sets the last runs side by side with a per-run verdict. Its History tab charts every measure run by run and recommends an ideal fleet size.', chips: ['Report', 'History', 'Ideal fleet'], hit: 0, note: 'compare runs' },
  { done: true, title: 'You’re ready to plan', text: 'Set the plan, set the fleet, press play. You can reopen this tour any time from the Tour button at the top right.' },
];

/**
 * @param {{ prepare?: () => void }} opts  prepare() puts the page in the state the steps expect (Map view, report closed)
 */
export function installTour({ prepare = () => {} } = {}) {
  let i = 0, open = false, root;
  const $ = (q, r = root) => r.querySelector(q);
  const store = { get() { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } }, set(v) { try { v ? localStorage.setItem(KEY, '1') : localStorage.removeItem(KEY); } catch { /* storage unavailable */ } } };
  const find = (st) => document.querySelector(st.sel);

  function build() {
    root = document.createElement('div'); root.className = 'l10tour'; root.hidden = true;
    root.innerHTML = `<div class="tour-block"></div><div class="tour-frame" hidden>${'<b></b>'.repeat(8)}</div>
      <div class="tour-pill" hidden>${SPARK}<span></span>${CURSOR}</div>
      <section class="tour-card" role="dialog" aria-modal="true" aria-labelledby="l10tour-title">
        <i class="tour-tail"></i>
        <header><h2 id="l10tour-title"></h2><button class="tour-x" type="button" aria-label="Close tour">×</button></header>
        <div class="tour-prev"><div class="tour-chips"></div><span class="tour-note"></span></div>
        <p class="tour-text"></p>
        <label class="tour-never"><input type="checkbox"> Don’t offer this tour again</label>
        <footer><span class="tour-dots"></span><span class="tour-actions"><button class="tour-skip" type="button">Skip tour</button><button class="tour-back" type="button">Back</button><button class="tour-next" type="button">Next</button></span></footer>
      </section>`;
    document.getElementById('l10').append(root);
    $('.tour-x').onclick = $('.tour-skip').onclick = () => close();
    $('.tour-next').onclick = () => { if (STEPS[i].done) close(true); else go(i + 1); };
    $('.tour-back').onclick = () => go(i - 1);
    $('.tour-never input').onchange = (e) => store.set(e.target.checked);
    addEventListener('keydown', (e) => { if (!open) return; if (e.key === 'Escape') close(); else if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); $('.tour-next').click(); } else if (e.key === 'ArrowLeft' && i > 0) go(i - 1); });
    addEventListener('resize', () => open && place());
  }

  function targetRect(st) { const r = find(st)?.getBoundingClientRect(); return r && r.width && r.height ? r : null; }

  function place() {
    const st = STEPS[i], card = $('.tour-card'), frame = $('.tour-frame'), pill = $('.tour-pill'), tail = $('.tour-tail');
    const r = st.welcome || st.done ? null : targetRect(st);
    card.style.visibility = 'hidden'; const cw = card.offsetWidth, ch = card.offsetHeight; card.style.visibility = '';
    if (!r) {   // welcome, done, or a target that is not on screen: a centred card on a dimmed page
      frame.hidden = true; pill.hidden = true; tail.hidden = true;
      card.style.left = (innerWidth - cw) / 2 + 'px'; card.style.top = Math.max(16, (innerHeight - ch) / 2) + 'px'; root.classList.add('dim'); return;
    }
    root.classList.remove('dim');
    const pad = 6;
    Object.assign(frame.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px' }); frame.hidden = false;
    $('span', pill).textContent = st.tag; pill.hidden = false;
    const pw = pill.offsetWidth;
    pill.style.left = Math.min(Math.max(12, r.left + r.width / 2 - pw / 2), innerWidth - pw - 12) + 'px';
    pill.style.top = (r.top > 70 ? r.top - pad - 40 : r.bottom + pad + 8) + 'px';
    const g = 22, room = { right: innerWidth - r.right, left: r.left, bottom: innerHeight - r.bottom, top: r.top };
    const fits = { right: room.right >= cw + g, left: room.left >= cw + g, bottom: room.bottom >= ch + g + 40, top: room.top >= ch + g + 40 };
    const side = ['right', 'left', 'bottom', 'top'].find((s) => fits[s]) ?? null;
    const cl = (v, a, b) => Math.min(Math.max(a, v), Math.max(a, b));
    let x, y;
    if (side === 'right') { x = r.right + g; y = cl(r.top + r.height / 2 - ch / 2, 16, innerHeight - ch - 16); }
    else if (side === 'left') { x = r.left - g - cw; y = cl(r.top + r.height / 2 - ch / 2, 16, innerHeight - ch - 16); }
    else if (side === 'bottom') { y = r.bottom + g; x = cl(r.left + r.width / 2 - cw / 2, 16, innerWidth - cw - 16); }
    else if (side === 'top') { y = r.top - g - ch; x = cl(r.left + r.width / 2 - cw / 2, 16, innerWidth - cw - 16); }
    else { x = (innerWidth - cw) / 2; y = cl(r.top - ch - g > 16 ? r.top - ch - g : r.bottom + g, 16, innerHeight - ch - 16); }   // no room beside it: above or below
    card.style.left = x + 'px'; card.style.top = y + 'px';
    tail.hidden = !side; tail.dataset.side = side ?? '';
    tail.style.top = tail.style.left = '';
    if (side === 'right' || side === 'left') tail.style.top = cl(r.top + r.height / 2 - y - 8, 18, ch - 34) + 'px';
    else if (side) tail.style.left = cl(r.left + r.width / 2 - x - 8, 18, cw - 34) + 'px';
  }

  function go(n) {
    i = Math.max(0, Math.min(STEPS.length - 1, n));
    // a step whose control is not on screen (a narrow window, a rebuilt panel) is skipped rather than shown pointing at nothing
    const st = STEPS[i];
    if (!st.welcome && !st.done && !targetRect(st)) { const dir = n >= i ? 1 : -1, nx = i + dir; if (nx >= 0 && nx < STEPS.length && nx !== i) return go(nx); }
    $('.tour-card').classList.toggle('welcome', !!st.welcome);
    $('#l10tour-title').textContent = st.title; $('.tour-text').textContent = st.text;
    const prev = $('.tour-prev');
    prev.hidden = !st.chips;
    $('.tour-chips').innerHTML = st.chips ? st.chips.map((c, k) => `<span class="${k === st.hit ? 'hit' : ''}">${c}${k === st.hit ? CURSOR : ''}</span>`).join('') : '';
    $('.tour-note').textContent = st.note ?? '';
    $('.tour-never').hidden = !st.welcome;
    $('.tour-skip').textContent = st.welcome ? 'Skip' : 'Skip tour'; $('.tour-skip').hidden = !!st.done;
    $('.tour-back').hidden = i === 0 || !!st.welcome;
    $('.tour-next').textContent = st.welcome ? 'Show me' : st.done ? 'Start planning' : 'Next';
    $('.tour-dots').innerHTML = st.welcome ? '' : STEPS.slice(1).map((_, k) => `<i class="${k === i - 1 ? 'on' : ''}"></i>`).join('');
    requestAnimationFrame(() => { place(); $('.tour-next').focus({ preventScroll: true }); });
  }

  function start() { if (!root) build(); try { prepare(); } catch (e) { console.error(e); } open = true; root.hidden = false; $('.tour-never input').checked = store.get(); go(0); }
  function close() { open = false; if (root) root.hidden = true; }
  return { start, close, get isOpen() { return open; }, maybeAutoStart() { if (!store.get()) start(); } };
}
