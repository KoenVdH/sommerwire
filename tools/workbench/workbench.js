/* ---------------- workbench: sections, panes, splitters, pop-ups ---------------- */
const WB = { side: 'antenna', opt: false, model: 'modelView', far: 'polarView', dock: 'sweepView', closed: { mesh: true }, sizes: {}, shown: { cSwr: true, cZ: false, cG: false, cEff: true, cSmith: true } };
try { const o = JSON.parse(localStorage.getItem('sw-workbench') || '{}'); Object.keys(WB).forEach(k => { if (typeof o[k] === typeof WB[k]) WB[k] = typeof WB[k] === 'object' ? Object.assign(WB[k], o[k]) : o[k]; }); } catch (e) { /* storage blocked */ }
const saveWB = () => { try { localStorage.setItem('sw-workbench', JSON.stringify(WB)); } catch (e) { /* storage blocked */ } };
const drawAll = () => { drawView(); drawPatterns(); drawSweep(); drawOpt(); };
let drawDue = 0;
const redraw = () => { if (!drawDue) drawDue = requestAnimationFrame(() => { drawDue = 0; if (S.model) drawAll(); }); };

// the input section on the left
function showSide(name) {
  if (!$('[data-sidebox="' + name + '"]')) name = 'antenna';
  WB.side = name; saveWB();
  $$('[data-side]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.side === name)));
  $$('[data-sidebox]').forEach(p => p.hidden = p.dataset.sidebox !== name);
  $('#optDock').hidden = name !== 'antenna' && name !== 'feed';
  if (name === 'station') redraw();
}
$$('[data-side]').forEach(b => b.onclick = () => showSide(b.dataset.side));
// one view of a pane
function showView(pane, id) {
  const tabs = $$('[data-tabs="' + pane + '"] button');
  if (!tabs.some(b => b.dataset.view === id)) id = tabs[0].dataset.view;
  WB[pane] = id; saveWB();
  tabs.forEach(b => { const on = b.dataset.view === id; b.setAttribute('aria-selected', String(on)); $('#' + b.dataset.view).hidden = !on; });
  tabs[0].closest('.pane').querySelectorAll('[data-for]').forEach(t => { t.hidden = !t.dataset.for.split(' ').includes(id); });
  redraw();
}
$$('[data-tabs] button').forEach(b => b.onclick = () => showView(b.parentElement.dataset.tabs, b.dataset.view));
// the names the shared code uses for the tabs of the classic page
function showTab(name) { if (name === 'geometry') showSide('antenna'); else if (name === 'calc') { maximize(null); showSide('station'); } else if (name === 'view') { showView('model', 'modelView'); maximize(null); } }

function maximize(id) {
  ['paneModel', 'paneFar', 'paneDock', 'panePower'].forEach(p => document.body.classList.toggle('max-' + p, p === id));
  $$('[data-max]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.max === id)));
  redraw();
}
$$('[data-max]').forEach(b => b.onclick = () => maximize(b.getAttribute('aria-pressed') === 'true' ? null : b.dataset.max));

$$('.sec').forEach(s => {
  const k = s.dataset.sec, b = s.querySelector('.sec-t');
  const show = () => { s.classList.toggle('closed', !!WB.closed[k]); b.setAttribute('aria-expanded', String(!WB.closed[k])); };
  b.onclick = () => { WB.closed[k] = !WB.closed[k]; show(); saveWB(); }; show();
  // adding a row or checking opens a section that was folded away
  s.querySelectorAll(':scope > header button:not(.sec-t):not(.qm)').forEach(a => a.addEventListener('click', () => { if (WB.closed[k]) { WB.closed[k] = false; show(); saveWB(); } }));
});

/* splitters: drag, arrow keys, double-click for the standard size */
const SPLITS = {
  left: { std: () => Math.min(600, Math.max(430, innerWidth * 0.29)), lo: 380, hi: () => innerWidth - 74 - 620, el: () => $('#desk'), v: true, sign: 1, now: () => $('#left').offsetWidth },
  far: { std: () => $('#upper').clientWidth * 0.43, lo: 240, hi: () => $('#upper').clientWidth - 320, el: () => $('#upper'), v: true, sign: -1, now: () => $('#paneFar').offsetWidth },
  dock: { std: () => $('#right').clientHeight * 0.38, lo: 120, hi: () => $('#right').clientHeight - 330, el: () => $('#right'), v: false, sign: -1, now: () => $('#lower').offsetHeight },
  power: { std: () => $('#lower').clientWidth * 0.36, lo: 240, hi: () => $('#lower').clientWidth - 340, el: () => $('#lower'), v: true, sign: -1, now: () => $('#panePower').offsetWidth }
};
function sizeSplit(k) { const s = SPLITS[k], x = WB.sizes[k] || s.std(); s.el().style.setProperty('--' + k, Math.round(Math.max(s.lo, Math.min(s.hi(), x))) + 'px'); }
const sizeAll = () => { Object.keys(SPLITS).forEach(sizeSplit); redraw(); };
$$('[data-split]').forEach(el => {
  const k = el.dataset.split, s = SPLITS[k]; let from = null;
  const set = x => { WB.sizes[k] = Math.max(s.lo, Math.min(s.hi(), x)); sizeAll(); };
  el.addEventListener('pointerdown', e => { from = { p: s.v ? e.clientX : e.clientY, x: s.now() }; el.setPointerCapture(e.pointerId); el.classList.add('on'); e.preventDefault(); });
  el.addEventListener('pointermove', e => { if (from) set(from.x + s.sign * ((s.v ? e.clientX : e.clientY) - from.p)); });
  const end = () => { if (from) { from = null; el.classList.remove('on'); saveWB(); } };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('dblclick', () => { delete WB.sizes[k]; sizeAll(); saveWB(); });
  el.addEventListener('keydown', e => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return;
    e.preventDefault(); set(s.now() + s.sign * d * 16); saveWB();
  });
});

/* pop-ups open next to their button, inside the window */
$$('.pop').forEach(p => p.addEventListener('toggle', e => {
  if (e.newState !== 'open' || p.id === 'wirePop') return;
  const b = $('[popovertarget="' + p.id + '"]').getBoundingClientRect(), w = p.offsetWidth, h = p.offsetHeight;
  p.style.left = Math.max(8, Math.min(b.left, innerWidth - w - 8)) + 'px';
  p.style.top = (b.bottom + 6 + h <= innerHeight - 8 ? b.bottom + 6 : Math.max(8, b.top - h - 6)) + 'px';
}));

/* tables shown as cards take the names of their fields from the table head */
['#loadTbl', '#tlTbl', '#objTbl'].forEach(id => {
  const t = $(id), label = () => { const h = [...t.tHead.rows[0].cells].map(c => (id === '#loadTbl' && c.textContent.startsWith('Ferrite') ? 'Choke (core, material, stacked, turns, Cs pF) or table' : c.textContent)); [...t.tBodies[0].rows].forEach(r => [...r.cells].forEach((c, i) => { c.dataset.l = h[i] || ''; })); };
  new MutationObserver(label).observe(t.tBodies[0], { childList: true });
  new MutationObserver(label).observe(t.tHead, { childList: true, subtree: true, characterData: true });
});

$$('.two').forEach(t => t.addEventListener('click', e => { const h = e.target.closest('.hint'); if (h && !String(getSelection())) h.classList.toggle('open'); }));

// what each goal does goes into the help of the goals
$('#h-goal').insertAdjacentHTML('beforeend', '<ul class="hint">' + $$('#goalTbl tbody tr').map(r => '<li><b>' + r.cells[0].textContent + '</b>: ' + r.cells[3].textContent + '</li>').join('') + '</ul>');
new MutationObserver(() => { $('#viewLegend').title = [...$('#viewLegend').children].map(x => x.textContent).join(' · '); }).observe($('#viewLegend'), { childList: true });

// the gain table: a row explains itself when pointed at, with the azimuth that a narrow pane leaves out
new MutationObserver(() => {
  $$('#patFig tbody tr').forEach(r => { const c = [...r.cells].map(x => x.textContent); if (c.length < 5) return; const t = 'Elevation: ' + c[1] + ', azimuth: ' + c[2] + '. ' + c.at(-1); if (r.title !== t) r.title = t; });
  $('.elcol').classList.toggle('half', !!(S.last && S.last.ground > 0)); redraw();
}).observe($('#patFig'), { childList: true, subtree: true });

/* the optimizer: its variables are picked in the tables. S.opt.vars, the list the run uses, stays the only record; the
   rings show it and change it. */
const WIRE_PICKS = [['len-c', '', 'Length, centre fixed'], ['len-b', '', 'Length, begin fixed'], ['pos', 'x', 'Position, along X'], ['pos', 'y', 'Position, along Y'], ['pos', 'z', 'Position, along Z']];
const CELL_PICK = { x1: 'bx', y1: 'by', z1: 'bz', x2: 'ex', y2: 'ey', z2: 'ez' };
const picked = (type, idx, detail) => S.opt.vars.findIndex(v => v.type === type && +v.idx === idx && (v.detail || '') === detail);
function togglePick(type, idx, detail) {
  if (S.opt.running) return;
  const k = picked(type, idx, detail);
  if (k >= 0) S.opt.vars.splice(k, 1);
  else {
    // one wire has one length: the other way of changing it goes
    if (type === 'len-c' || type === 'len-b') S.opt.vars = S.opt.vars.filter(v => !(/^len/.test(v.type) && +v.idx === idx));
    const v = newVar(type, idx); v.detail = detail; autoRange(v); S.opt.vars.push(v);
  }
  renderVars(); showPicks();
}
const varName = v => {
  const k = +v.idx, c = Object.keys(CELL_PICK).find(x => CELL_PICK[x] === v.detail);
  if (v.type === 'param') return (S.model.params[k] || {}).name || 'Parameter ' + (k + 1);
  if (v.type === 'load') return 'Load ' + (k + 1) + ', ' + v.detail;
  return 'w' + (k + 1) + (v.type === 'end' ? ' ' + c.toUpperCase() : v.type === 'pos' ? ' along ' + v.detail.toUpperCase() : v.type === 'len-c' ? ' length, centre fixed' : ' length, begin fixed');
};
function ring(td, on, what, data) {
  let b = td.querySelector('.pk');
  if (!b) { b = document.createElement('button'); b.type = 'button'; b.className = 'pk'; td.append(b); }
  Object.assign(b.dataset, data);
  const lab = (on ? 'Optimized: ' : 'Optimize: ') + what;
  if (b.getAttribute('aria-pressed') !== String(on)) b.setAttribute('aria-pressed', String(on));
  if (b.title !== lab) { b.title = lab; b.setAttribute('aria-label', lab); }
  b.disabled = !!S.opt.running; td.classList.toggle('picked', on);
}
function showPicks() {
  if (!S.model) return;
  $$('#parTbl input[data-c="value"]').forEach(x => { const i = +x.dataset.i; ring(x.parentElement, picked('param', i, '') >= 0, 'this parameter', { type: 'param', idx: i, detail: '' }); });
  $$('#wireTbl input').forEach(x => { const i = +x.dataset.i, d = CELL_PICK[x.dataset.c]; if (d) ring(x.parentElement, picked('end', i, d) >= 0, 'wire ' + (i + 1) + ', ' + x.dataset.c.toUpperCase(), { type: 'end', idx: i, detail: d }); });
  $$('#wireTbl td.n').forEach((td, i) => ring(td, WIRE_PICKS.some(([t, d]) => picked(t, i, d) >= 0), 'length or position of wire ' + (i + 1), { type: 'wire', idx: i }));
  $$('#loadTbl input').forEach(x => {
    if (!['L', 'C', 'R', 'X'].includes(x.dataset.c) || x.disabled) return;
    const i = +x.dataset.i; ring(x.parentElement, picked('load', i, x.dataset.c) >= 0, 'load ' + (i + 1) + ', ' + x.dataset.c, { type: 'load', idx: i, detail: x.dataset.c });
  });
  const n = S.opt.vars.length;
  $('#optCount').textContent = n ? n + (n === 1 ? ' value' : ' values') : '';
  $('#varClear').disabled = !n || S.opt.running; $('#addVarPars').disabled = !S.model.params.length || S.opt.running; $('#addVarLens').disabled = !!S.opt.running;
}
const picksLater = () => queueMicrotask(showPicks);
['#parTbl', '#wireTbl', '#loadTbl'].forEach(id => new MutationObserver(picksLater).observe($(id).tBodies[0], { childList: true }));
new MutationObserver(() => {
  $$('#varTbl tbody tr').forEach((r, i) => { if (S.opt.vars[i]) r.cells[0].textContent = varName(S.opt.vars[i]); });
  showPicks();
}).observe($('#varTbl').tBodies[0], { childList: true });
$('#varTbl').tHead.rows[0].cells[0].textContent = 'Value';
function wirePicks(i) {
  $('#wirePopT').textContent = 'Wire ' + (i + 1) + ': let the optimizer change';
  $('#wirePopB').innerHTML = WIRE_PICKS.map(([t, d, lab]) => '<label class="ck"><input type="checkbox" data-type="' + t + '" data-detail="' + d + '"' + (picked(t, i, d) >= 0 ? ' checked' : '') + (S.opt.running ? ' disabled' : '') + '>' + lab + '</label>').join('');
  $('#wirePopB').onchange = e => { togglePick(e.target.dataset.type, i, e.target.dataset.detail); wirePicks(i); };
}
document.addEventListener('click', e => {
  const b = e.target.closest('.pk'); if (!b) return;
  const i = +b.dataset.idx;
  if (b.dataset.type !== 'wire') { togglePick(b.dataset.type, i, b.dataset.detail); return; }
  wirePicks(i); const p = $('#wirePop'), r = b.getBoundingClientRect(); p.showPopover();
  p.style.left = r.left + 'px'; p.style.top = Math.max(8, Math.min(r.bottom + 4, innerHeight - p.offsetHeight - 8)) + 'px';
});
function showOpt() { document.body.classList.toggle('pick', WB.opt); $('#optToggle').setAttribute('aria-expanded', String(WB.opt)); }
$('#optToggle').onclick = () => { WB.opt = !WB.opt; showOpt(); saveWB(); }; showOpt();
/* bands to optimize for: a box is ticked when the list of frequencies has one in that band */
const optFreqs = () => $('#oFreqs').value.split(/[\s,;]+/).map(Number).filter(x => x > 0);
const inBand = ([lo, hi]) => f => f >= lo - 1e-9 && f <= hi + 1e-9;
const usualF = b => WMStart.BANDS.map(x => x[1]).find(inBand(b));
const optBandList = () => bandsFor().filter(b => usualF(b));
function showOptBands() {
  const fl = optFreqs();
  $('#oFreqs').placeholder = 'current frequency';
  $('#optBands').innerHTML = optBandList().map(b => '<label class="ck"><input type="checkbox" value="' + b[2] + '"' + (fl.some(inBand(b)) ? ' checked' : '') + '>' + b[2] + '</label>').join('');
}
$('#optBands').onchange = e => {
  const v = e.target.value, b = optBandList().find(x => x[2] === v), is = inBand(b), fl = optFreqs().filter(f => !is(f));
  if (e.target.checked) fl.push([+S.calcFreq].concat(S.model.bands).find(is) || usualF(b));
  $('#oFreqs').value = fl.sort((x, y) => x - y).join(', '); showOptBands();
  $('#optBands input[value="' + v + '"]').focus();
};
$('#oFreqs').addEventListener('input', showOptBands); $('#swRegion').addEventListener('change', showOptBands);
showOptBands();
$('#varClear').onclick = () => { S.opt.vars = []; renderVars(); showPicks(); };
$('#optStart').addEventListener('click', () => { if (!WB.opt) { WB.opt = true; showOpt(); saveWB(); } if (S.opt.vars.length) showView('dock', 'optView'); });

/* steps of a run: the results panes show the best design up to a step of the optimizer's run, while S.model stays as it is.
   S.run = { num: numeric model at the start, own: S.model then, specs, got: results by step, w: worker };
   S.view = { at: step chosen, null while following the newest; shown: { step, model, r } in the panes now } */
function asShown(draw) {
  const p = S.view && S.view.shown;
  // while a ground slider moves, the wires keep the colours of the latest result
  if (!p && S.sliding && S.last && S.dirty) { S.dirty = false; try { return draw(false); } finally { S.dirty = true; } }
  if (!p || S.view.on) return draw(!!p);
  const was = [S.model, S.last, S.dirty], sel = ED.sel; S.view.on = true;
  S.model = p.model; S.last = p.r; S.dirty = false; if (sel && !p.model.wires[sel.wire]) ED.sel = null;
  try { return draw(true); } finally { [S.model, S.last, S.dirty] = was; ED.sel = sel; if (S.view) S.view.on = false; }
}
const stepFor = at => { const l = S.opt.steps || []; return at == null ? l.at(-1) : l.filter(s => s.at <= at).at(-1) || l[0]; };
function stepNow() { return S.view ? stepFor(S.view.at) || null : null; }
// a run only fits the model it started from while that has the same rows
const stepsFit = () => !!S.run && ['wires', 'loads', 'params'].every(k => S.run.own[k].length === S.model[k].length);
const stepKey = s => s.at + '@' + S.calcFreq + JSON.stringify(takeoffWindow());
function stepsPaint() { renderReadout(); renderResults(); renderOptTable(); renderVars(); redraw(); }
function stepsUi() {
  if (DS.ran !== S.opt.running) { DS.ran = S.opt.running; dsRail(); }
  const l = S.opt.steps || [], n = (S.opt.history || []).length, fit = l.length > 0 && stepsFit(), s = stepNow(), bar = $('#stepBar'), v = S.view, sh = v && v.shown;
  document.body.classList.toggle('stepview', !!sh); document.body.classList.toggle('steps', fit);
  bar.disabled = !fit; bar.max = Math.max(1, n); if (!v || v.at == null) bar.value = v || !fit ? bar.max : bar.value; else bar.value = v.at;
  const at = +bar.value;
  $('#stepPrev').disabled = !fit || !l.some(x => x.at < (s ? s.at : at)); $('#stepNext').disabled = !fit || !l.some(x => x.at > at);
  $('#stepAt').textContent = !l.length ? '' : !fit ? 'the model has other wires, loads or parameters now' : s ? 'step ' + (v.at == null ? n : v.at) + ' of ' + n + (sh && sh.key === stepKey(s) ? '' : v.err ? ': ' + v.err : ' · calculating…') : 'slide to see the run';
  $('#stepNote').hidden = !sh;
  if (sh) $('#stepNote span').textContent = (sh.step === l.at(-1) || sh.step.at === l.at(-1).at ? 'Best design' + (S.opt.running ? ' so far' : '') : 'Design') + ' of the optimizer, step ' + sh.step.at + '. Not applied.';
  $('#varTbl').tHead.rows[0].cells[7].textContent = s && s.at !== l.at(-1).at ? 'Step ' + s.at : 'Best';
  $('#optApply').textContent = s && s.at !== l.at(-1).at ? 'Apply step ' + s.at : 'Apply best to model';
  if (!S.opt.running && l.length && !fit) $('#optApply').disabled = true; else if (s && !S.opt.running) $('#optApply').disabled = false;
}
function stepsDraw() {
  const s = stepNow(); if (!s) { stepsUi(); return; }
  const v = S.view, key = stepKey(s), r = S.run.got.get(key); v.err = r && r.err;
  if (r && !r.err && !(v.shown && v.shown.key === key)) {
    const m = JSON.parse(JSON.stringify(S.run.own)), nm = MM.applyVars(S.run.num, S.run.specs, s.vals);
    m.wires.forEach((w, i) => ['x1', 'y1', 'z1', 'x2', 'y2', 'z2'].forEach(c => { w[c] = nm.wires[i][c]; }));
    v.shown = { key, step: s, model: m, r }; stepsPaint();
  } else if (v.drawn !== s) { renderOptTable(); renderVars(); redraw(); }
  v.drawn = s; stepsUi(); if (!r) stepsCalc();
}
// one design at a time in a worker of its own: the one asked for first, then the others of a finished run, so that the slider
// has them at hand
async function stepsCalc() {
  const run = S.run; if (!run || run.busy) return;
  const s = stepNow(), miss = x => x && !run.got.has(stepKey(x));
  const next = miss(s) ? s : S.view && !S.opt.running && run.ms < 800 ? S.opt.steps.find(miss) : null;
  if (!next) return;
  run.busy = true; const key = stepKey(next), t = performance.now(), win = takeoffWindow(); let r;
  try {
    if (!run.w && workerUrl) run.w = makeWorker();
    r = await job({ kind: 'calc', model: MM.applyVars(run.num, run.specs, next.vals), f: S.calcFreq, wins: win ? [win] : [] }, undefined, run.w);
    r.name = run.own.name; r.ms = performance.now() - t; r.win = win; run.ms = r.ms;
  } catch (e) { r = { err: e.message }; }
  run.busy = false; run.got.set(key, r);
  if (S.run !== run) { if (run.w) run.w.terminate(); return; }
  if (S.view) stepsDraw(); stepsCalc();
}
function stepsTo(at) {
  if (!stepsFit() || !(S.opt.steps || []).length) return;
  const n = S.opt.history.length; at = Math.max(1, Math.min(n, Math.round(at)));
  if (!S.view) S.view = {};
  S.view.at = at >= n ? null : at; stepsDraw(); redraw();
}
function stepsEnd() { const had = S.view && S.view.shown; if (S.run) S.run.off = true; S.view = null; stepsUi(); if (had) stepsPaint(); }
// news of the run: follow it, unless the slider was set to a step or the model was shown again
function stepsNew() { if (!S.view && S.run && !S.run.off && stepsFit()) S.view = { at: null }; if (S.view) stepsDraw(); else stepsUi(); }
function stepsDone() { if (S.view) stepsDraw(); else stepsUi(); stepsCalc(); }
function stepsMark(cv, n) {
  if (n < 1 || !S.view) return;
  const c = cv.getContext('2d'), w = cv.clientWidth, h = cv.clientHeight, x = 44 + ((S.view.at == null ? n : S.view.at) - 1) / (n - 1 || 1) * (w - 56);
  c.save(); c.strokeStyle = css('--trace2'); c.lineWidth = 2; c.beginPath(); c.moveTo(x, 10); c.lineTo(x, h - 24); c.stroke(); c.restore();
}
function stepsStart(num) {
  const old = S.run; stepsEnd(); if (old && old.w && !old.busy) old.w.terminate();
  S.run = { num, own: JSON.parse(JSON.stringify(S.model)), specs: S.opt.specs, got: new Map(), ms: 0 }; stepsUi(); showOptBands();
}
$('#stepBar').oninput = e => stepsTo(+e.target.value);
$('#stepBack').onclick = stepsEnd;
$('#stepPrev').onclick = () => { const c = stepNow(), at = c ? c.at : +$('#stepBar').value, p = S.opt.steps.filter(x => x.at < at).at(-1); if (p) stepsTo(p.at); };
$('#stepNext').onclick = () => { const p = S.opt.steps.find(x => x.at > +$('#stepBar').value); if (p) stepsTo(p.at); };
{
  const cv = $('#chOpt'), go = e => { const r = cv.getBoundingClientRect(), n = (S.opt.history || []).length; stepsTo(1 + (e.clientX - r.left - 44) / (r.width - 56) * (n - 1)); };
  cv.addEventListener('pointerdown', e => { if (e.button) return; cv.setPointerCapture(e.pointerId); go(e); });
  cv.addEventListener('pointermove', e => { if (cv.hasPointerCapture(e.pointerId)) go(e); });
}

/* sliders for the ground: the results follow while they move, and letting go counts as the edit */
function slidesSync() {
  if (S.sliding) return;
  const g = S.model.ground, h = +g.height || 0, half = Math.min(80, 150 / (S.calcFreq || 14)), top = Math.ceil(U.out(Math.max(30, half, 1.5 * h)) / 10) * 10, s = $('#slHeight'), e = $('#slEps'), c = $('#slSig');
  s.min = Math.min(0, Math.floor(U.out(h))); s.max = top; s.step = U.ft ? 0.5 : 0.1; s.value = U.out(h); s.disabled = $('#cHeight').disabled;
  e.value = g.eps; e.disabled = c.disabled = $('#cEps').disabled;
  c.value = Math.log10(Math.max(0.1, g.sigma * 1000)); c.setAttribute('aria-valuetext', $('#cSig').value + ' mS/m');
}
[['#slHeight', '#cHeight', v => { S.model.ground.height = U.num(v) || 0; }], ['#slEps', '#cEps', v => { S.model.ground.eps = +v; $('#cSoil').value = String(soilIndex(S.model.ground)); }],
  // the conductivity of soils spans decades: its slider holds the logarithm of mS/m, rounded to two figures
  ['#slSig', '#cSig', v => { S.model.ground.sigma = +v / 1000; $('#cSoil').value = String(soilIndex(S.model.ground)); }, x => +(10 ** x).toPrecision(2)]].forEach(([sl, fld, put, of = x => x]) => {
  $(sl).oninput = e => {
    S.sliding = true; const v = of(e.target.value); $(fld).value = v; put(v); if (sl === '#slSig') e.target.setAttribute('aria-valuetext', v + ' mS/m');
    stepsEnd(); invalidateSweep(); staleBands(); S.dirty = true; clearTimeout(calcTimer); drawView();
    if ($('#autoCalc').checked) calculate({ live: true });
  };
  $(sl).onchange = () => { S.sliding = false; changed(true); };
  $(fld).addEventListener('input', slidesSync);
});
$('#cSoil').addEventListener('change', slidesSync);

/* designs A, B and C. The one being edited lives in S, as always; the others wait in DS.slots with their inputs and their
   latest results, which the panes draw along, each in the colour of its letter. */
const DS = { cur: 'A', slots: { A: {} }, busy: false, w: null };
const LETTERS = ['A', 'B', 'C'], dsVar = k => '--d' + k.toLowerCase(), dsCol = k => css(dsVar(k));
const others = () => LETTERS.filter(k => k !== DS.cur && DS.slots[k]).map(k => [k, DS.slots[k]]);
const comparing = () => others().length > 0;
// the others with a result at the frequency on show
const othersAt = r => others().filter(([, s]) => r && s.last && !s.dirty && sameF(s.last.f, r.f));
const chip = k => '<i class="dchip" style="background:var(' + dsVar(k) + ')">' + k + '</i>';
const cmpCol = usual => (comparing() ? dsCol(DS.cur) : usual);
const cmpName = n => (comparing() ? DS.cur + ': ' : '') + n;
function withModel(m, fn) { const was = S.model; S.model = m; try { return fn(); } finally { S.model = was; } }

function dsStash() {
  return { model: S.model, last: S.last, dirty: S.dirty, opt: S.opt, run: S.run, sweep: S.sweep, sweepSegs: S.sweepSegs, band: S.band, bandStale: S.bandStale,
    phaseRef: S.phaseRef, wantI: S.wantI, undo: ED.undo, redo: ED.redo };
}
// S takes over design k; the view of the 3D model stays, unless that design has a very different size or place
function dsLoad(k) {
  const s = DS.slots[k], hOf = g => (g.type > 0 ? +g.height || 0 : 0), dh = hOf(S.model.ground) - hOf(s.model.ground); DS.cur = k; DS.slots[k] = { from: s.from };
  ['model', 'last', 'opt', 'run', 'sweep', 'sweepSegs', 'band', 'bandStale', 'phaseRef', 'wantI'].forEach(x => { S[x] = s[x]; });
  Object.assign(ED, { undo: s.undo, redo: s.redo, sel: null, start: null, hover: null, drag: null });
  S.dirty = s.dirty || !s.last || !sameF(s.last.f, S.calcFreq);
  renderModelFields(); renderTables(); renderInspector(); renderChainNotes(); edButtons(); $('#segCheckOut').hidden = true;
  const v = Object.assign({}, V, { ctr: [V.ctr[0], V.ctr[1], V.ctr[2] + dh] }); edFit();
  if (V.span < 1.6 * v.span && v.span < 1.6 * V.span && v3.len(v3.sub(V.ctr, v.ctr)) < 1.2 * v.span) Object.assign(V, v);
  const done = !!S.opt.best; $('#optApply').disabled = !done; optStatus('Design ' + k + '. Set variables and goals, then press Start.');
  if (S.dirty) changed(true, false);
  else { validateCells(); setStatus('ok', 'Design ' + k + ': ' + S.last.nseg + ' segments, ' + S.last.N + ' unknowns'); fillBands(); }
  $('#swStatus').textContent = '';
  dsPaint();
}
function dsPaint() { dsRail(); stepsUi(); renderReadout(); renderResults(); renderOptTable(); renderVars(); renderBands(); redraw(); }
function dsLeave() {
  // a sweep of the design itself is lost half-way; one that had come to the others only stops there
  if (sweepRun && DS.sweeping) { sweepVersion++; const s = sweepRun; sweepRun = null; s.stop(); $('#swRun').textContent = 'Run sweep'; } else if (sweepRun) invalidateSweep();
  stepsEnd(); stopBands(); clearTimeout(calcTimer); if (S.sliding) S.sliding = false;
}
function dsGo(k) {
  if (k === DS.cur || S.opt.running) return;
  dsLeave(); const now = dsStash(), from = DS.slots[DS.cur].from; now.from = from; DS.slots[DS.cur] = now;
  if (!DS.slots[k]) {
    // a new design starts as a copy of the one on show, results included
    const m = clone(now.model);
    DS.slots[k] = Object.assign({}, now, { model: m, from: JSON.stringify(m), run: null, undo: [], redo: [], band: now.band && Object.assign({}, now.band, { rows: new Map(now.band.rows), why: new Map(now.band.why) }),
      opt: { vars: clone(now.opt.vars), running: false, best: null, start: null, history: [], steps: [], stopFlag: false, jobId: 0, worker: null }, wantI: null });
  }
  dsLoad(k);
}
function dsDrop(k) {
  const s = DS.slots[k]; if (!s || !comparing() || S.opt.running) return;
  if (JSON.stringify(k === DS.cur ? S.model : s.model) !== s.from && !confirm('Remove design ' + k + '? Its inputs are lost, unless you saved them with Save .maa.')) return;
  if (k === DS.cur) { dsLeave(); delete DS.slots[k]; dsLoad(LETTERS.find(x => DS.slots[x])); } else { delete DS.slots[k]; dsPaint(); }
}
function dsRail() {
  const on = comparing(), dis = S.opt.running ? ' disabled title="Stop the optimizer first"' : '';
  document.body.classList.toggle('comparing', on); document.body.style.setProperty('--dcur', on ? 'var(' + dsVar(DS.cur) + ')' : 'transparent');
  $('#designs').innerHTML = LETTERS.map(k => (DS.slots[k]
    ? '<span class="dtab"><button type="button" data-design="' + k + '" aria-pressed="' + (k === DS.cur) + '" style="--d:var(' + dsVar(k) + ')"' + (dis || ' title="Edit design ' + k + '"') + '>' + k + '</button>' + (on ? '<button type="button" class="ddrop" data-drop="' + k + '" aria-label="Remove design ' + k + '" title="Remove design ' + k + '">×</button>' : '') + '</span>'
    : '<button type="button" class="dnew" data-design="' + k + '"' + (dis || ' title="Add design ' + k + ', a copy of ' + DS.cur + '"') + '>+ ' + k + '</button>')).join('');
}
$('#designs').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.drop) dsDrop(b.dataset.drop); else dsGo(b.dataset.design); });

// the others follow the frequency (and the window of the gain table) after a calculation of the design on show
async function cmpCalc() {
  if (DS.busy) return;
  const f = S.calcFreq, win = takeoffWindow(), wk = JSON.stringify(win);
  const it = others().find(([, s]) => s.model.wires.length && s.tried !== f + wk && (s.dirty || !s.last || !sameF(s.last.f, f) || JSON.stringify(s.last.win || null) !== wk)); if (!it) return;
  const [k, s] = it; s.tried = f + wk; DS.busy = true;
  try {
    if (!DS.w && workerUrl) DS.w = makeWorker();
    const t = performance.now(), r = await job({ kind: 'calc', model: withModel(s.model, numericModel), f, wins: win ? [win] : [] }, undefined, DS.w);
    r.name = k + ': ' + s.model.name; r.ms = performance.now() - t; r.win = win;
    if (DS.slots[k] === s) { s.last = r; s.dirty = false; s.err = ''; }
  } catch (e) { s.err = e.message; }
  DS.busy = false; renderReadout(); renderResults(); redraw(); cmpCalc();
}

/* readout: a line for each other design under the numbers of the one on show */
function cmpReadout() {
  const rows = comparing() ? others() : [], r = S.last;
  $$('#right .readout .cmp').forEach(x => x.remove());
  $('#roFK').innerHTML = rows.length ? chip(DS.cur) + ' Frequency' : 'Frequency';
  if (!rows.length) { $('#patFig').classList.remove('cmpfig'); return; }
  const sg = (R, X) => fmt(R, 1) + (X >= 0 ? ' + j' : ' − j') + fmt(Math.abs(X), 1), at = othersAt(r).map(([k]) => k);
  const put = (id, f) => $(id).insertAdjacentHTML('afterend', '<div class="cmp">' + rows.map(([k, s]) => '<div>' + f(at.includes(k) ? s.last : null, k, s) + '</div>').join('') + '</div>');
  const v = f => (q => (q ? f(q) : '–'));
  put('#roF', (q, k, s) => chip(k) + (q ? '' : s.err ? ' error' : ' …'));
  put('#roZ', v(q => { const z = shownZ(q, q.tuner); return sg(z.R, z.X); }));
  put('#roSWR', v(q => { const w = shownZ(q, q.tuner).swr; return '<span class="' + swrClass(w) + '">' + (w < 100 ? fmt(w, 2) : '> 99') + '</span>'; }));
  put('#roG', v(q => (q.approx ? '≈ ' : '') + fmt(q.gain, 2))); put('#roEff', v(q => (q.eff ? effPct(q.eff.rad * chainOf(q).k) : '–')));
  put('#roFB', v(q => fmt(q.fb, 1))); put('#roEl', v(q => fmt(q.el, 1) + '°')); put('#roPol', v(q => polLabel(q)));
  rows.forEach(([k, s], i) => { const c = $('#roF').nextElementSibling.children[i]; c.title = 'Design ' + k + ': ' + s.model.name + (s.err ? '. ' + s.err : ''); });
  cmpFigures(r);
}
/* the gain table gets a column for each design */
function cmpFigures(r) {
  const el = $('#patFig'), l = othersAt(r); el.classList.remove('cmpfig'); if (!r || !l.length) return;
  const cells = q => { patternFigures(q); return [...el.querySelectorAll('tbody tr')].map(t => [...t.cells].map(c => c.textContent)); };
  const rest = l.map(([k, s]) => [k, cells(s.last)]), own = cells(r), num = t => t.replace(/ dBi?$/, ''), unit = t => (/ dBi?$/.exec(t) || [''])[0].trim();
  el.classList.add('cmpfig');
  el.innerHTML = '<thead><tr><th>Figure</th><th>Elevation</th><th>Azimuth</th><th>' + chip(DS.cur) + '</th>' + rest.map(([k]) => '<th>' + chip(k) + '</th>').join('') + '<th>What it means</th></tr></thead><tbody></tbody>';
  own.forEach(c => {
    const tr = el.tBodies[0].insertRow();
    [c[0] + (unit(c[3]) ? ', ' + unit(c[3]) : ''), c[0] === 'F/B' ? 'at max' : c[1], c[2], num(c[3])].concat(rest.map(([, o]) => { const q = o.find(x => x[0] === c[0]); return q ? num(q[3]) : '–'; }), c[4]).forEach(t => { tr.insertCell().textContent = t; });
  });
}
/* far field */
const cmpMax = r => Math.max(-999, ...othersAt(r).map(([, s]) => s.last.gain));
function cmpCuts(cut, mode, r) {
  const half = cut === 'cutEl' && r.ground > 0;
  return othersAt(r).flatMap(([k, s]) => (mode === 'hv' ? [[2, false], [3, true]] : [[{ h: 2, v: 3 }[mode] || 1, false]]).map(([c, dash]) => ({ pts: s.last[cut].filter(p => !half || p[0] <= 180).map(p => [p[0], p[c]]), color: dsCol(k), dash, width: 1.8 })));
}
function cmpPatLegend(lg, mode, r) {
  const l = othersAt(r); if (!comparing()) return lg;
  const i = lg.indexOf('<span><i class="dash"'), held = i >= 0 ? lg.slice(i) : '';
  return [DS.cur].concat(l.map(([k]) => k)).map(k => '<span><i style="border-color:var(' + dsVar(k) + ')"></i>' + k + '</span>').join('') +
    '<span>' + { tot: 'Total', h: 'Horizontal', v: 'Vertical', hv: 'Horizontal solid, vertical dashed' }[mode] + ' · ' + fmt(r.f, 3) + ' MHz</span>' + held;
}
/* the wires of the others, thin, at their own height above the ground */
function cmpWires(c, P) {
  if (!$('#showOthers').checked) return;
  const g = S.model.ground, H = g.type > 0 ? +g.height || 0 : 0;
  others().forEach(([k, s]) => {
    const h = g.type > 0 && s.model.ground.type > 0 ? (+s.model.ground.height || 0) - H : 0;
    c.save(); c.strokeStyle = dsCol(k); c.lineWidth = 1.5; c.globalAlpha = 0.85;
    withModel(s.model, numWires).forEach(w => { if (!w) return; const a = P([w.a[0], w.a[1], w.a[2] + h]), b = P([w.b[0], w.b[1], w.b[2] + h]); c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke(); });
    c.restore();
  });
}
// Fit takes in the others when they are drawn
const cmpEnds = () => { const g = S.model.ground, H = g.type > 0 ? +g.height || 0 : 0; return comparing() && $('#showOthers').checked ? others().flatMap(([, s]) => { const h = g.type > 0 && s.model.ground.type > 0 ? (+s.model.ground.height || 0) - H : 0, up = p => [p[0], p[1], p[2] + h]; return withModel(s.model, numWires).filter(Boolean).map(w => ({ a: up(w.a), b: up(w.b) })); }) : []; };
const cmpKey = () => (comparing() && $('#showOthers').checked ? others().map(([k]) => '<span><i style="border-color:var(' + dsVar(k) + ')"></i>Design ' + k + '</span>').join('') : '');
$('#showOthers').onchange = () => redraw();
/* where the power goes, side by side */
function cmpPower() {
  const l = othersAt(S.last), box = $('#effRes'); if (!l.length || !S.last.eff) return;
  const all = [[DS.cur, S.last]].concat(l.map(([k, s]) => [k, s.last])).filter(([, r]) => r.eff), ld = e => e.loads.reduce((t, x) => t + (x.f || 0), 0);
  const of = key => (r, ch) => { const x = ch.of(key); return x ? x.lost : 0; };
  const rows = [['Radiated', (r, ch) => ch.k * r.eff.rad], ['Tuner, or reflected', of('tuner')], ['Feed line', of('feed')], ['Unun or balun', of('xfmr')],
    ['Wires', (r, ch) => ch.k * ((r.eff.wire || 0) + (r.eff.ins || 0))], ['Loads and chokes', (r, ch) => ch.k * ld(r.eff)], ['Lines in the model', (r, ch) => ch.k * (r.eff.line || 0)], ['Ground', (r, ch) => (r.eff.realGround ? ch.k * r.eff.ground : 0)]]
    .map(([n, f]) => [n, all.map(([, r]) => f(r, chainOf(r)))]).filter(([, v]) => v.some(x => x > 1e-6));
  box.insertAdjacentHTML('afterbegin', '<div class="tscroll" id="cmpEff"><table class="results"><thead><tr><th>Share of the power, %</th>' + all.map(([k]) => '<th>' + chip(k) + '</th>').join('') + '</tr></thead><tbody>' +
    rows.map(([n, v], i) => '<tr' + (i ? '' : ' class="latest"') + '><td>' + n + '</td>' + v.map(x => '<td>' + (x > 1e-6 ? effPct(x) : '–') + '</td>').join('') + '</tr>').join('') + '</tbody></table></div><p class="hint cmphead">' + chip(DS.cur) + ' in detail</p>');
}
/* sweeps: Run sweep takes the others along, at the same frequencies */
const sameFs = (pts, fl) => !!pts && pts.length === fl.length && pts.every((p, i) => Math.abs(p.f - fl[i]) < 1e-6);
function cmpPool(model, fl, k) {
  if (!workerUrl) return job({ kind: 'sweep', model, freqs: fl });
  return new Promise((resolve, reject) => {
    const got = [], ws = [], queue = fl.slice().sort((a, b) => b - a); let done = false;
    const end = err => { if (done) return; done = true; sweepRun = null; ws.forEach(w => w.terminate()); if (err) { err.pts = S.sweep; reject(err); } else resolve(got.sort((a, b) => a.f - b.f)); };
    sweepRun = { stop: () => end(new Error('Stopped')) };
    const feed = w => { if (done) return; if (got.length === fl.length) end(); else if (queue.length) w.postMessage({ id: 0, kind: 'sweep', model, freqs: [queue.shift()] }); };
    for (let i = Math.max(1, Math.min(fl.length, (navigator.hardwareConcurrency || 4) - 1, 8)); i > 0; i--) {
      const w = makeWorker(); ws.push(w);
      w.onmessage = e => { if (done) return; if (e.data.progress) { got.push(e.data.progress.pt); $('#swStatus').textContent = 'Sweeping design ' + k + '… ' + got.length + ' of ' + fl.length + ' points'; } else if (!e.data.ok) end(new Error('Design ' + k + ': ' + e.data.error)); else feed(w); };
      w.onerror = ev => end(new Error(ev.message || 'A background worker failed.')); feed(w);
    }
  });
}
async function cmpSweep(fl, segs) {
  DS.sweeping = true;
  try {
    for (const [k, s] of others()) {
      if (!s.model.wires.length || sameFs(s.sweep, fl)) continue;
      s.sweep = null; s.sweep = await cmpPool(withModel(s.model, numericModel), fl, k); s.sweepSegs = segs; drawSweep();
    }
  } finally { DS.sweeping = false; }
}
// the charts of a comparison: one line for each design. True when it drew them
function cmpCharts() {
  if (!comparing()) return false;
  const all = [[DS.cur, S.sweep, S.sweepSegs]].concat(others().map(([k, s]) => [k, s.sweep, s.sweepSegs])).filter(x => x[1] && x[1].length); if (!all.length) return false;
  const xs = all[0][1].map(p => p.f), l = all.filter(x => sameFs(x[1], xs)), segs = all[0][2] || null;
  const base = { marker: S.calcFreq, bands: bandsFor(), bandColor: css('--muted'), bandAlpha: 0.1, segs };
  const ser = (f, lab, o) => l.map(([k, d]) => Object.assign({ ys: d.map(f), v: dsVar(k), label: k + (lab || '') }, o));
  const feed = l.some(([, d]) => d.some(p => p.feed));
  sweepChart($('#chSwr'), $('#lgSwr'), xs, ser(p => Math.min(p.feed ? p.feed.swr : p.swr, 10)), Object.assign({ clamp: { left: [1, 10] }, floor: { left: 1 }, minMark: true }, base));
  if (feed) $('#lgSwr').insertAdjacentHTML('beforeend', '<span>at the radio where there is a feed line</span>');
  sweepChart($('#chZ'), $('#lgZ'), xs, ser(p => p.R, ' R').concat(ser(p => p.X, ' jX', { dash: true })), Object.assign({ zeroLine: 'left' }, base));
  sweepChart($('#chG'), $('#lgG'), xs, ser(p => p.gain, ' gain').concat(ser(p => p.fb, ' F/B', { dash: true, axis: 'right' })), Object.assign({ right: true }, base));
  sweepChart($('#chEff'), $('#lgEff'), xs, ser(p => (p.eff ? 100 * chainOf(p).k * p.eff.rad : NaN)), Object.assign({ clamp: { left: [0, 100] }, floor: { left: 0 } }, base));
  $('#effTitle').textContent = 'Efficiency, radiated (%)';
  const was = S.sweep, box = $('#swBands'); let h = '';
  l.forEach(([k, d]) => { S.sweep = d; renderBandTable(); if (box.innerHTML) h += '<div class="cmpband">' + chip(k) + box.innerHTML + '</div>'; }); S.sweep = was; box.innerHTML = h;
  drawSmith(); return true;
}
function cmpSmith(c, P, z0) {
  const own = S.sweep && S.sweep.length ? S.sweep.map(p => p.f) : null;
  const ring = (R, X, k) => { const [x, y] = P(...gammaOf(R, X, z0)); c.strokeStyle = dsCol(k); c.lineWidth = 2; c.beginPath(); c.arc(x, y, 7, 0, 2 * Math.PI); c.stroke(); };
  others().forEach(([k, s]) => {
    if (!s.sweep || !s.sweep.length || (own && !sameFs(s.sweep, own))) return;
    c.strokeStyle = dsCol(k); c.lineWidth = 1.8; c.beginPath(); s.sweep.forEach((p, i) => { const q = P(...gammaOf(p.R, p.X, z0)); i ? c.lineTo(...q) : c.moveTo(...q); }); c.stroke();
  });
  othersAt(S.last).forEach(([k, s]) => ring(s.last.R, s.last.X, k));
}
dsRail();

/* sweep: which charts are shown */
$$('[data-chart]').forEach(c => {
  const show = () => { c.checked = WB.shown[c.dataset.chart]; $('#' + c.dataset.chart).hidden = !c.checked; };
  c.onchange = () => { WB.shown[c.dataset.chart] = c.checked; show(); saveWB(); redraw(); }; show();
});

// a core that gets too hot is said in the head of the pane, as its table may be below the fold
new MutationObserver(() => {
  const m = $('#heatRes .hstat.bad, #heatRes .hstat.warn'), b = $('#heatNote');
  b.hidden = !m; b.innerHTML = m ? m.outerHTML : '';
}).observe($('#heatRes'), { childList: true });
$('#heatNote').onclick = () => $('#heatRes').scrollIntoView({ block: 'start' });

/* warnings of the last calculation: the first one in the status line, all of them on a click */
new MutationObserver(() => {
  const w = $$('#warnList li').map(li => li.textContent), b = $('#warnBtn');
  b.hidden = !w.length; b.textContent = '⚠ ' + (w.length > 1 ? w.length + ' warnings: ' : '') + (w[0] || '');
}).observe($('#warnList'), { childList: true, subtree: true, characterData: true });

$('#helpBtn').onclick = () => {
  const f = $('#helpFrame'), box = $('#helpBox'); box.hidden = !box.hidden;
  if (!f.getAttribute('src')) f.src = 'help.html';
  helpTheme();
};
// the help follows the colours chosen here where the browser lets one page reach the other (not when opened from disk)
function helpTheme() { try { const d = $('#helpFrame').contentDocument.documentElement, t = document.documentElement.dataset.theme; if (t) d.dataset.theme = t; else d.removeAttribute('data-theme'); } catch (e) { /* another origin */ } }
$('#helpFrame').onload = helpTheme;
$('#helpClose').onclick = () => { $('#helpBox').hidden = true; };
$('#aboutBtn').onclick = () => $('#aboutDlg').showModal();

window.addEventListener('resize', sizeAll);
if (window.matchMedia) window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', redraw);
new MutationObserver(() => { helpTheme(); redraw(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
if (window.ResizeObserver) { const o = new ResizeObserver(redraw); $$('.wb .canvasbox').forEach(b => o.observe(b)); }

function startWorkbench(shared) {
  sizeAll(); showSide(WB.side);
  ['model', 'far', 'dock'].forEach(p => showView(p, WB[p]));
  if (shared) showTab('view');
  renderInspector();
}
