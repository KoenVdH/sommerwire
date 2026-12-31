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
function showTab(name) { if (name === 'geometry') showSide('antenna'); else if (name === 'view') { showView('model', 'modelView'); maximize(null); } }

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
  $$('#patFig tbody tr').forEach(r => { const c = [...r.cells].map(x => x.textContent); if (c.length < 5) return; const t = 'Azimuth: ' + c[2] + '. ' + c[4]; if (r.title !== t) r.title = t; });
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
$('#optStart').addEventListener('click', showOptBands); showOptBands();
$('#varClear').onclick = () => { S.opt.vars = []; renderVars(); showPicks(); };
$('#optStart').addEventListener('click', () => { if (!WB.opt) { WB.opt = true; showOpt(); saveWB(); } if (S.opt.vars.length) showView('dock', 'optView'); });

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
