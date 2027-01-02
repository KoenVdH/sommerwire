#!/usr/bin/env node
/* Builds index.html, the full-screen interface, from classic.html and tools/workbench/.
 *
 *   node tools/make_workbench.js            write index.html
 *   node tools/make_workbench.js --check    exit 1 when index.html is out of date
 *
 * The calculations, tables, plots and files are those of classic.html, taken from it at build time, so a fix there reaches
 * the workbench with the next build. tools/workbench/ holds only what differs:
 *   layout.html    the arrangement; {{...}} pulls a piece of classic.html in (see `pieces` below)
 *   workbench.css  added after the styles of classic.html
 *   workbench.js   panes, splitters and pop-ups; takes the place of the tab code of classic.html
 * The engine is put inside the page, so that index.html also runs at full speed, with its background workers, when
 * it is opened straight from disk (file://), where a page may not fetch its neighbours.
 */
const { readFileSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const read = f => readFileSync(path.join(ROOT, f), 'utf8');

// a phone gets the classic page, with the shared model in the address; index.html?workbench stays here
const PHONE = `<script>
if (matchMedia('(max-width: 999px)').matches && screen.width < 1000 && !/[?&]workbench\\b/.test(location.search)) location.replace('classic.html' + location.search + location.hash);
</script>
`;

function build() {
  const classic = read('classic.html');
  const fail = msg => { throw new Error('make_workbench: ' + msg); };
  const between = (a, b, from = 0) => {
    const i = classic.indexOf(a, from), j = classic.indexOf(b, i + a.length);
    if (i < 0 || j < 0) fail('not found in classic.html: ' + a);
    return classic.slice(i + a.length, j);
  };
  const styleEnd = classic.indexOf('</style>');
  const appTag = '<script src="startgen.js"></script>\n<script>';
  const body = classic.slice(styleEnd, classic.indexOf('<script src="engine.js">'));

  // the element that starts at i, up to its own closing tag
  const element = i => {
    const tag = /^<([a-z0-9]+)/i.exec(body.slice(i))[1], re = new RegExp('<(/?)' + tag + '\\b[^>]*>', 'gi');
    if (/^(input|br|img)$/i.test(tag)) return body.slice(i, body.indexOf('>', i) + 1);
    re.lastIndex = i;
    for (let depth = 0, m; (m = re.exec(body));) { depth += m[1] ? -1 : 1; if (!depth) return body.slice(i, re.lastIndex); }
    return fail('unclosed <' + tag + '>');
  };
  const at = (needle, open, what) => {
    const i = body.indexOf(needle); if (i < 0) fail(what + ' not found in classic.html');
    return body.lastIndexOf(open, i);
  };
  const used = new Set();
  const pieces = {
    id: x => element(at(' id="' + x + '"', '<', '#' + x)),                                    // an element by id
    fld: x => element(at(' id="' + x + '"', '<label class="fld', 'field ' + x)),              // a field with its label
    icon: x => { const i = body.lastIndexOf('<svg', body.indexOf(' id="' + x + '"')); return element(i); },   // a stage symbol
    hint: x => { const i = body.indexOf(x); if (i < 0) fail('help text not found: ' + x); return element(body.lastIndexOf('<p ', i)); },
    svg: () => element(body.indexOf('<svg class="brand-mark"')),
    dialogs: () => body.match(/<dialog [\s\S]*?<\/dialog>/g).join('\n\n'),
    feedback: () => element(body.indexOf('<div class="card" id="feedbackBox"')).replace('<h2>Feedback</h2>', ''),
    footer: () => element(body.indexOf('<footer>'))
  };
  const layout = read('tools/workbench/layout.html').replace(/\{\{(\w+)(?::([^}]+))?\}\}/g, (all, kind, x) => {
    if (!pieces[kind]) fail('unknown piece ' + all);
    if (used.has(all)) fail('used twice: ' + all);
    used.add(all); return pieces[kind](x);
  });

  // the application code, with the few places that know about the tabs of classic.html
  let app = classic.slice(classic.indexOf(appTag) + appTag.length, classic.lastIndexOf('</script>'));
  const swap = (a, b) => { if (app.split(a).length !== 2) fail('expected once in classic.html: ' + a.slice(0, 80)); app = app.replace(a, () => b); };
  const tabs = '/* ---------------- tabs ---------------- */', opt = '/* ---------------- optimizer ---------------- */';
  const i = app.indexOf(tabs), j = app.indexOf(opt); if (i < 0 || j < i) fail('tab code not found');
  app = app.slice(0, i) + read('tools/workbench/workbench.js').trimEnd() + '\n\n' + app.slice(j);
  swap("await Promise.all(['engine.js', 'startgen.js'].map(async u => (await fetch(u)).text()))", "[$('#srcEngine').textContent, $('#srcStartgen').textContent]");
  swap("const az = $('#azPlot'); if (!az.offsetParent) return;", "drawFF3D(); const az = $('#azPlot'); if (!az.offsetParent) return;");
  swap("  if (S.held) $('#patLegend .heldName').textContent = S.held.label;\n  drawFF3D();", "  if (S.held) $('#patLegend .heldName').textContent = S.held.label;");
  swap("const cv = $('#chSwr'); if (!cv.offsetParent) return;", "const cv = $('#chSwr'); if (!$('#sweepView').offsetParent && !$('#bandsView').offsetParent) return;");
  swap("{ const t = $('button[data-tab=geometry]'); if (t) t.click(); }", "showTab('geometry');");
  swap("let tab = null; try { tab = localStorage.getItem('wm-tab'); } catch (e) {}", '');
  swap("showTab(shared ? 'view' : tab && $('[data-panel=\"' + tab + '\"]') ? tab : 'view');", "startWorkbench(!!shared);");
  // turning by itself is off here until it is chosen: the model stays in view while you work elsewhere on the screen
  swap("cb.checked = saved === null ? !reduce : saved === '1';", "cb.checked = saved === '1' && !reduce;");
  // a new model sets the optimizer's frequency: its band boxes follow
  swap("$('#oFreqs').value = S.calcFreq; renderVars();", "$('#oFreqs').value = S.calcFreq; $('#oFreqs').dispatchEvent(new Event('input')); renderVars();");
  // the results panes can show a design of the optimizer's run in place of the model (see "steps of a run" in workbench.js)
  ['drawView', 'drawPatterns', 'drawEdPolar', 'drawFF3D', 'drawSmith', 'renderResults'].forEach(f => swap('function ' + f + '() {', 'function ' + f + '() { return asShown(' + f + '0); }\nfunction ' + f + '0() {'));
  swap('function renderReadout(early) {', 'function renderReadout(early) { return asShown(shown => renderReadout0(shown ? undefined : early)); }\nfunction renderReadout0(early) {');
  swap("if (k === 'at') { patternFigures(S.last); return; }", "if (k === 'at') { renderReadout(); return; }");
  swap("  if (modelEdited) { invalidateSweep(); staleBands(); }", "  if (modelEdited) { stepsEnd(); invalidateSweep(); staleBands(); } else stepsDraw();");
  swap("  const d = ED.drag, pl = PLANES[ED.plane];", "  stepsEnd(); const d = ED.drag, pl = PLANES[ED.plane];");
  swap("S.opt.history = []; S.opt.steps = [];\n", "S.opt.history = []; S.opt.steps = []; stepsEnd();\n");
  swap("  renderVars(); optStatus('Starting…');", "  stepsStart(model); renderVars(); optStatus('Starting…');");
  swap("  return b.vals[i];", "  return (stepNow() || b).vals[i];");
  swap("  const st = S.opt.start, b = S.opt.best;\n", "  const st = S.opt.start, sn = stepNow(), b = sn || S.opt.best;\n");
  swap("row('Best', r)", "row(sn && sn.at !== S.opt.steps.at(-1).at ? 'Step ' + sn.at : 'Best', r)");
  swap("color: css('--accent') }], {});\n}\nfunction optStatus", "color: css('--accent') }], {});\n  stepsMark(cv, h.length);\n}\nfunction optStatus");
  swap("  renderVars(); renderOptTable(); drawOpt();\n}", "  stepsNew(); renderVars(); renderOptTable(); drawOpt();\n}");
  swap("  const b = S.opt.best; if (!b) return;", "  const b = stepNow() || S.opt.best; if (!b) return;");
  swap("$('#optApply').disabled = !S.opt.best;", "$('#optApply').disabled = !S.opt.best; stepsDone();");
  // the ground sliders follow their fields, and a live result reaches the losses too
  swap("$('#cSig').disabled = $('#cSoil').disabled = m.ground.type !== 2;", "$('#cSig').disabled = $('#cSoil').disabled = m.ground.type !== 2; slidesSync();");
  swap("if (S.history.length > 40) S.history.pop(); renderResults(); }", "if (S.history.length > 40) S.history.pop(); } renderResults();");
  // designs A, B and C: the panes draw the others along (see "designs" in workbench.js)
  swap("function renderReadout(early) { return asShown(shown => renderReadout0(shown ? undefined : early)); }", "function renderReadout(early) { return asShown(shown => { renderReadout0(shown ? undefined : early); if (shown || !early) cmpReadout(); }); }");
  swap("  renderEffBreakdown(r);\n}", "  renderEffBreakdown(r); if (r) cmpPower();\n}");
  swap('function drawSweep() {', "function drawSweep() { if ($('#sweepView').offsetParent || $('#bandsView').offsetParent) { if (!cmpCharts()) drawSweep0(); } }\nfunction drawSweep0() {");
  swap("r.name = S.model.name; r.ms = performance.now() - t0;", "if (design !== DS.cur) { S.dirty = true; S.calcAgain = 'full'; return; }\n    r.name = cmpName(S.model.name); r.ms = performance.now() - t0;");
  swap("  const key = JSON.stringify(model);\n  S.calcBusy = true;", "  const key = JSON.stringify(model), design = DS.cur;\n  S.calcBusy = true;");
  swap("if (!live && !S.dirty) bandsAfter(r, model, key);", "if (!live && !S.dirty) { bandsAfter(r, model, key); cmpCalc(); }");
  swap("    S.sweep = r.pts;\n", "    S.sweep = r.pts; drawSweep(); await cmpSweep(fl, segs); if (version !== sweepVersion) return;\n");
  swap("  const acc = css('--accent'), tr2 = css('--trace2'), muted = css('--muted');\n  const pick", "  const acc = cmpCol(css('--accent')), tr2 = cmpCol(css('--trace2')), muted = css('--muted');\n  const pick");
  swap("color: mode === 'hv' ? tr2 : acc });", "color: mode === 'hv' ? tr2 : acc, dash: mode === 'hv' && comparing() });");
  swap("const ref = Math.max(r.gain, S.held ? S.held.gain : -999);", "const ref = Math.max(r.gain, S.held ? S.held.gain : -999, cmpMax(r));");
  swap("drawPolar(az, build(", "drawPolar(az, cmpCuts('cutAz', mode, r).concat(build("); swap("S.held && S.held.cutAz), false", "S.held && S.held.cutAz)), false");
  swap("drawPolar($('#elPlot'), build(", "drawPolar($('#elPlot'), cmpCuts('cutEl', mode, r).concat(build("); swap("S.held && S.held.cutEl), r.ground", "S.held && S.held.cutEl)), r.ground");
  swap("$('#patLegend').innerHTML = lg;", "$('#patLegend').innerHTML = cmpPatLegend(lg, mode, r);");
  swap("  const W = numWires().filter(Boolean);\n  WMStruct", "  const W = numWires().filter(Boolean).concat(cmpEnds());\n  WMStruct");
  swap("  // wires, coloured by current when the result matches", "  cmpWires(c, P);\n  // wires, coloured by current when the result matches");
  swap("    (fresh ? '<span>Wire colour", "    cmpKey() + (fresh ? '<span>Wire colour");
  swap("    c.strokeStyle = acc; c.lineWidth = 2; c.beginPath();\n    smithPts.forEach", "    c.strokeStyle = cmpCol(acc); c.lineWidth = 2; c.beginPath();\n    smithPts.forEach");
  swap("c.strokeStyle = tr2; c.lineWidth = 2; c.beginPath(); c.arc(lx, ly, 7,", "c.strokeStyle = cmpCol(tr2); c.lineWidth = 2; c.beginPath(); c.arc(lx, ly, 7,");
  swap("  // hover\n  if (smithHover >= d.length)", "  cmpSmith(c, P, z0);\n  // hover\n  if (smithHover >= d.length)");
  app = app.split("'sw-spin'").join("'sw-wb-spin'");

  const src = f => { const t = read(f); if (/<\/script/i.test(t)) fail(f + ' contains </script'); return t.trimEnd(); };
  let page = '<!DOCTYPE html>\n<html lang="en">\n<!-- Generated by tools/make_workbench.js from classic.html and tools/workbench/: change those, then build again. -->\n' +
    classic.slice(0, styleEnd).replace(/<title>[^<]*/, '<title>sommerwire.com').replace('<title>', () => PHONE + '<title>').replace(/<meta name="claude:[^>]*>\n/, '').trimEnd() + '\n\n/* ---- workbench ---- */\n' + read('tools/workbench/workbench.css').trimEnd() + '\n</style>\n\n' +
    layout.trimEnd() + '\n\n';
  // texts that point to a tab of classic.html
  const where = [
    [/Unun or balun<\/i> on the Calculate tab/g, 'Unun or balun</i> under Station'],
    [/(unun or balun|unun or balun design|Feed line|SWR reference|reference impedance is set) on the Calculate tab/gi, '$1 under Station'],
    [/feed point values are on the Calculate tab/g, 'feed point values are under Sources and loads'],
    [/the Calculate tab also gives the impedance at the antenna/g, 'the Sources and loads results also give the impedance at the antenna'],
    [/set Insulation on the Calculate tab/g, 'set Insulation under Antenna'],
    [/boom correction is on \(Calculate tab\)/g, 'boom correction is on (under Antenna)'],
    [/See the warning on the Calculate tab/g, 'See the warnings at the bottom of the screen'],
    [/The breakdown is on the Calculate tab/g, 'The breakdown is under Power and losses'],
    [/warning\(s\) on the Calculate tab/g, 'warning(s), listed at the bottom right'],
    [/Sommerfeld model \(Calculate tab\)/g, 'Sommerfeld model (under Ground)'],
    [/Add height on the Calculate tab/g, 'Add height'],
    [/; choose them on the Calculate tab/g, '; choose them under Station'],
    [/\(shown on the Geometry tab\)/g, '(shown under Feed and loads)'],
    [/of the Geometry tab/g, 'under Antenna'],
    [/on the Geometry tab/g, 'under Antenna'],
    [/the Far field tab can draw/g, 'the Far field pane can draw'],
    [/the Far field tab draws/g, 'the Far field pane draws'],
    [/\(Feedback tab\)/g, '(About, at the top)']
  ];
  const text = t => where.reduce((s, [a, b]) => s.replace(a, b), t);
  page = text(page); app = text(app);
  const left = (page + app.replace(/^\s*(\/\/|\/?\*).*$/gm, '')).match(/.{0,60}(Calculate|Geometry|Far field|Feedback) tab\b.{0,20}/g);
  if (left) fail('text still points to a tab:\n  ' + left.join('\n  '));

  // every element the code looks up when it starts must be in the layout
  const ids = new Set([...page.matchAll(/ id="([\w-]+)"/g)].map(m => m[1]));
  const missing = [...body.matchAll(/ id="([\w-]+)"/g)].map(m => m[1]).filter(x => !ids.has(x) && new RegExp("['\"`]#" + x + "\\b").test(app));
  if (missing.length) fail('in classic.html but not in the workbench: ' + missing.join(', '));

  return page + '<script id="srcEngine">\n' + src('engine.js') + '\n</script>\n<script>\n' + src('hexgen.js') + '\n</script>\n<script>\n' + src('worldmap.js') + '\n</script>\n<script>\n' + src('structgen.js') +
    '\n</script>\n<script id="srcStartgen">\n' + src('startgen.js') + '\n</script>\n<script>' + app + '</script>\n</body>\n</html>\n';
}

module.exports = { build };
if (require.main === module) {
  const out = build(), file = path.join(ROOT, 'index.html');
  if (process.argv.includes('--check')) {
    let now = ''; try { now = readFileSync(file, 'utf8'); } catch (e) { /* not built yet */ }
    if (now !== out) { console.error('index.html is out of date: run node tools/make_workbench.js'); process.exit(1); }
  } else { writeFileSync(file, out); console.log('index.html, ' + out.length + ' characters'); }
}
