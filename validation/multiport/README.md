# Multiport qualification of the source matrix (validation only)

This folder holds a small port-network candidate built on the source matrix that `engine.js` already computes,
`MM.solve(model, f, { zmatrix: true })` (`sourceMatrix`: one fill, one factorization, one unit right-hand side per
source). It also holds tests that qualify the candidate against fresh stock solves, for a narrow set of fixtures and
frequencies. Nothing in the app, the share format or the site loads these files, and no production file is changed. It
is not a feature and adds no UI.

The page already uses this matrix. Every Calculate with more than one source returns `zmat`, and the Calculate tab
shows "Impedances between the sources, and voltages for chosen currents" (`MM.voltagesFor`). This folder adds no second
path and no second matrix. It reuses the same `zmat` and checks:

- that it equals one stock unit solve per port, bit for bit (gate `N`);
- the port states the panel does not offer, against a fresh stock solve of each state: drives, shorts, open ports, port
  loads and mixtures of them;
- the geometries the evidence covers (qualified envelope, or unqualified with one code and reason per gap);
- the page's own Calculate, in Node and in headless Chromium, on states opened from a share link.

## Running

From the repository root:

```sh
node --test validation/multiport/                        # about 5 s; the Chromium test reports as skipped
SW_REQUIRE_CHROMIUM=1 node --test validation/multiport/  # with the page in headless Chromium: about 12 s
SW_MULTIPORT_RESULTS=<dir> node --test validation/multiport/  # one JSON record per fixture: each gate, value, limit
```

The environment variables:

- `SW_REQUIRE_CHROMIUM=1` runs `calculate-browser.test.js`, and makes a missing Chromium a failure instead of a skip.
  `SW_CHROMIUM=<binary>` names the binary and also turns the test on. `chromium.js` tries real binaries first
  (`/usr/lib/chromium/chromium`, …) and skips shell scripts, because a distribution wrapper such as `/usr/bin/chromium`
  can add the user's own flags, extensions or keyring.
- Chromium gets a new temporary profile, removed afterwards unless `SW_KEEP_CHROMIUM_PROFILE=1`.
- Keep `TMPDIR` short. Chromium's singleton socket path must fit in 107 bytes, and the test refuses up front instead of
  waiting on a browser that died.
- `SW_MULTIPORT_RESULTS=<dir>` writes the per-fixture JSON records.

Which commands include this folder:

- `node --test validation/*.test.js` expands in the shell and does not include it.
- `node --test` and `node --test validation/` search subfolders and do include it. They take about 2–3 s longer (the
  folder alone takes about 5 s), and the Chromium test reports as skipped.

The Chromium test serves the repository root on 127.0.0.1 and maps every other host to nothing
(`--host-resolver-rules`). The only external request the page makes there is the Google Fonts stylesheet in
`index.html`'s `<head>`, which fails by design; the test fails on any other.

| File | What it holds |
|---|---|
| `core.js` | the candidate: admission, mesh stage, matrix stage, state reduction, labels |
| `fixtures.js` | every fixture, state, refusal and label row, with its expectation re-derived on this engine; the page helpers (the `.maa` writer, reader and worker source are taken from `index.html` at run time, not copied) |
| `compare.js` | the stock reference (a fresh `MM.solve` per state) and the gates |
| `qualification.test.js` | constants, S1 and S2 primaries, controls, holdouts, refusals, guards (14 tests) |
| `labels.test.js` | the label tables, each cross-checked against the stock mesh (11 tests) |
| `calculate.test.js` | the share link and the page's Calculate worker, run in Node (2 tests) |
| `calculate-browser.test.js`, `chromium.js` | the page's own Calculate in headless Chromium (1 test, opt-in) |

## The call

```js
const core = require('./validation/multiport/core.js');
const out = core.solve({ model, f, ports, states, opts });
// { ok: true, ... } or { ok: false, refused: { stage, code, why, detail } }
```

- `model` is the page's numeric model (the fields of `numericModel()`), with these limits:
  - no sources, no transmission lines, no boom, insulation, feed line, transformer or tuner;
  - any field it does not know is refused, not ignored;
  - loads must be type 1 (R + jX) with R ≥ 0.
- `f` is the frequency in MHz.
- `ports` is `[{ id, at: 'w<k><b|c|e>', point?, dir? }]`, at most 6, at distinct positions. A declared `point` and unit
  `dir` are checked against the mesh.
- `states` is `[{ id, terms }]`, at most 64, with one term per port:
  - `{ kind: 'drive', mag, phase }`, in peak volts and degrees, a phasor formed exactly as `engine.js` forms a source;
  - `{ kind: 'short' }` or `{ kind: 'open' }`;
  - `{ kind: 'load', R, X }`, with R ≥ 0.
- `opts.unqualified: true` admits real ground and lossy wire, labelled unqualified. There is no other option.

An answer has these fields:

- `qualified`, `envelope`, `unqualifiedCodes`, `unqualifiedWhy`;
- `ports[]`, giving for each port its node, point, direction, basis and plane;
- `Y` (the port admittance matrix);
- `Zoc` and `ZocWhy` (Y⁻¹, the open-circuit impedances: unqualified, because an open gap has no stock form);
- `diag`, with `cond1Y`, `passivity` and `reciprocity`;
- `groundContact`, `fixedLoads`, `mesh` and `counters`;
- `provenance`, giving the `engine.js` sha256 and the call used;
- `states[]`.

Each state gives the port voltages and currents `V` and `I`, and the drive impedance `Z = V/I`. `Z` is `null` with
`Zwhy` where a current is below the floor or the port is open. A state also gives the Thévenin impedance `Zth` and the
works: per port, per port load, the source total and the apparent power.

The port plane is the gap terminals. Where a fixed model load sits in a port gap, the plane is the source terminals in
series with that load, and the answer is labelled unqualified.

Each call builds two stock meshes, with and without the ports, to show that the ports change nothing. It then makes one
`MM.solve` with `zmatrix` (`counters`: 2 meshes, 1 solve). The states are reductions of the P × P port network,
computed in compensated arithmetic with a small local LU. Nothing is symmetrized, clipped or rounded.

The candidate computes only port quantities. Wire currents, patterns, gain and the work of fixed model loads are what an
ordinary Calculate of that state gives. They are not recomputed here: `compare.js` uses the stock solve as the
reference, and `loss.loads` for fixed loads.

### Refusals

A refusal stops at its stage and does no work past it. Gate `E7` checks the counters for this.

| Stage | Codes |
|---|---|
| admission (no mesh) | `bad-input`, `bad-term`, `budget`, `duplicate`, `model-sources`, `non-finite`, `non-passive-termination`, `unqualified-ground` (real ground without `opts.unqualified`), `unresolved`, `unsupported-load` (load types other than 1), `unsupported-model` (lossy wire without `opts.unqualified`; a boom, insulation, feed line, transformer or tuner; unknown fields), `unsupported-network` (transmission lines) |
| mesh (no matrix) | `budget`, `coincident` (two ports in one gap), `fixed-load-unresolved`, `free-end`, `junction`, `mesh-warning` (`engine.js` warns about the mesh), `port-point`, `port-polarity`, `remesh` (a port would change the mesh), `unresolved` |
| matrix | `singular`, `solver-refused`, `mesh-warning`, `remesh`, `source-mismatch`, `native-unavailable` (the solve returned no `zmat`, or a note in place of one), `non-finite`, `passivity-unchecked`, `non-passive` (λmin of (Y + Yᴴ)/2 < −1e-10 max\|λ\|) |
| state | `ill-conditioned-state` (κ₁ of the reduction ≥ 1e10), `open-constraint`, `load-constraint`, `non-finite` |

When κ₁(Y) ≥ 1e10, a passive Y is still answered, but `Zoc` is withheld with the reason.

No test reaches these codes, because none of the fixtures produces their condition: `coincident` and `unresolved` at the
mesh stage; `solver-refused`, `source-mismatch`, `passivity-unchecked`, `mesh-warning` and `remesh` at the matrix stage;
`open-constraint`, `load-constraint` and `non-finite` at the state stage.

## What the evidence covers

The envelopes cover only the tested combinations. Anything else the candidate accepts is answered, but labelled
`qualified: false`, with one code and one reason per gap.

| Envelope | What it covers |
|---|---|
| `S1` | free space, or perfect ground with every wire clear of it; one to three ports at wire centres; no fixed load |
| `S2-1` | perfect ground; one or two ports, each at the ground contact of a conductor of its own; no other ground contact; no fixed load |
| `S2-2` | free space; four or five ports at wire centres; no fixed load |
| `S2-3` | free space; one to three ports at wire centres; exactly one type-1 fixed load at the strict centre `w<k>c` of a wire without a port, at an interior node of that wire only |

The unqualified codes:

- `real-ground`, `lossy`, `ports-6`;
- ground-contact ports: `ground-port-real`, `ground-ports-3`, `ground-centre-mixed`;
- `ground-contact-centre`: a wire touches the ground and every port is at a wire centre, for example a monopole on
  perfect ground fed at its centre;
- `ground-contact-unported`: an undeclared or interior ground contact beside a ground-contact port;
- `ground-ports-one-conductor`: two ground-contact ports on one conductor;
- `many-ports-pec`;
- fixed model loads: `fixed-loads-2`, `fixed-load-pec`, `fixed-load-ground-port`, `fixed-load-many-ports`,
  `fixed-load-position`, `fixed-load-in-port-gap`, `fixed-load-on-port-wire`, `fixed-load-junction`.

The label table checks each code. `labels.test.js` also reads the ground contacts and conductors straight from the stock
mesh, and requires that reading to give the same codes. Two provably non-passive port networks stay refused as
`matrix/non-passive`, and no label masks them: one is a two-segment wire inside the contact band with both ends ported
(λmin −1.6161 S); the other is a band wire with both ends ported (λmin −169.55 S).

The qualified fixtures, each at the listed frequencies only, with meshes A and B (twice the segments):

- **S1 F1**: a 10 m dipole in free space, 20/40 segments, at 14.175 and 10.1 MHz.
- **S1 F1P**: the same dipole 5 m over perfect ground, at 14.175 MHz.
- **S1 F2**: two parallel 10 m wires 1 m apart, at 14.175 and 10.1 MHz.
- **S1 F3**: three unequal wires, one raised by 0.5 m, at 14.175 and 18.1 MHz.
- **S1 controls**: the image pair, a driven dipole's sign, and the short dipole.
- **S1 holdouts**: F3 over perfect ground at 18.1, F2 with 80 segments at 10.1, and an F3 state no gate was written
  for.
- **S2-1 M2**: two 5 m monopoles on perfect ground, ports at their ground contacts, at 14.175 and 15 MHz.
- **S2-1 M1**: one monopole, at 15 MHz.
- **S2-1 control**: the free-space image dipoles (M2IMG).
- **S2-1 holdouts**: 40 segments at 14.6 MHz, and other states at 15 MHz.
- **S2-2 P5**: an asymmetric five-port free-space array (five wires, three directions, one wire reversed), at 14.175 and
  10.1 MHz.
- **S2-2 control**: the same array with port 5 removed (P4, E8).
- **S2-2 holdouts**: mesh C (56–80 segments per wire) at 14.175 MHz, and mesh A at 18.1 MHz.
- **S2-3 F3L**: F3 plus a passive wire with a fixed 30 − j40 Ω load at its centre, at 14.175 and 18.1 MHz.
- **S2-3 controls, same geometry**: the load at 0 Ω against no load, and the load as a fourth port terminated in the
  same impedance.
- **S2-3 holdouts**: mesh C, 10.1 MHz, and other loads.

Nothing outside these fixtures and frequencies is claimed:

- no real ground or soil;
- no true-open termination (an open port here is the reduction I = 0 on the port network);
- no mesh convergence and no physical accuracy.

Fresh-solve parity shows that the candidate reproduces the ordinary solver on the same mesh, and nothing more.

## Gates and tolerances

The limits are fixed in `fixtures.js` (`GATES`). `core.js` (`CAPS`, `LIMITS`, `FLOORS`) states its own, and the tests
check them.

| Gate | Check | Limit |
|---|---|---|
| `V`, `ACCEPT` | version, an answer | exact |
| `N` | Y against one stock unit solve per port | bitwise |
| `P1` | passivity: λmin of (Y + Yᴴ)/2 | ≥ −1e-10 max\|λ\| |
| `W` | work per call: meshes 2, solves 1 | exact |
| `G1` | unit states against the fresh stock unit drive (currents, works, Z) | bitwise |
| `G2`, `G3` | other drive and load states against a fresh stock solve: port currents, works | 1e-12 A + 1e-10 (drive) or 1e-9 (load) × peak |
| `G4` | Z where the stock current is above the floor; unavailable below it | 2 (abs + rel peak)/\|I\| + 1e-12 |
| `G6` | the meshes: segments, unknowns, fixed loads as located and as stamped | exact |
| `G7` | a zero state | I ≡ 0, no Z |
| `E1` | the ports listed in another order: the same Y and states | bitwise |
| `E2` | a negated drive: exactly negated currents and voltages, the same works | bitwise |
| `E3` | a 0 Ω port load against a short (the stock side: a stamped 0 Ω load against a 0 V source) | 1e-12 A + 1e-9 × peak (stock: bitwise) |
| `E5`, `E6` | the open-gap current; V + Z_L I at a load; the work balance | floors, 1e-10 relative |
| `A1`, `A2` | two-port closed forms (load, open) | 1e-12 |
| `A3`, `M-ORI`, `L-A3` | a wire reversed: the same port network (`A3` also: a driven dipole has R > 0, Re I > 0, W > 0) | 1e-9 |
| `A4` | the 1 m dipole at 14.175 MHz: R within 10 % of 20π²(L/λ)², X < −100 R | 10 % |
| `A5`, `M-IMG` | perfect ground against the free-space image | 1e-9 |
| `A6` | an open port against stock series 1e6 and 1e9 Ω loads | 1e-4, ratio 1e-2 |
| `NZ` | a cancelled port current: no drive impedance; 1e-6 left: Z given | — |
| `RCW` | the close-wire defect (two wires 5 cm apart, 20/80 segments) is refused at the mesh stage, because `engine.js` warns; its neighbours stay passive | exact |
| `E7` | every refusal at its stage, with no work past it | exact |
| `L`, `M-ATT`, `M-SIGN`, `L-STAMP`, `L-MESH`, `E8` | the fixture's envelope; the ground-contact attachment; signs; the stamped load; the four-port block of the five-port Y | exact |
| `L-SUB0`, `L-PORT` | a 0 Ω fixed load against none; the fixed load against a terminated fourth port, with its work and \|I\| against the stock `loss.loads` | bitwise, 1e-9 relative |
| `LABEL`, `DERIVED` | the label of each row, and the codes read independently from the stock mesh | exact |
| `C-*`, `LABEL-PAGE` | the share link carries each Calculate state unchanged, and each label row keeps its label; the page's worker (run in Node) against `MM.solve`; its warnings; the candidate against the page | bitwise or G2/G3 |
| `B-*` | the page in Chromium against Node; the candidate against the page; the page's `zmat` against the candidate's Y | 1e-10 relative (1e-9 for the candidate on load states, as `G3`); unit states and `zmat` bitwise where the page is bitwise with Node |

Two guard tests replace `MM.solve`'s answer during the call, to check the candidate's own guards. They check that:

- an ill-conditioned but passive Y is answered with Y⁻¹ withheld;
- an ill-conditioned state reduction is refused;
- a non-passive, non-finite or missing `zmat` is refused at the matrix stage after one solve.

## Notes for review

- **Last bits in Chromium.** The page in Chromium 158 and the same page code in Node 26 agree bit for bit on 7 of 21
  cases. The other 14 differ in the last bits: port currents by up to 6.9e-18 A, and Y by up to 1.2e-13 of its largest
  entry. Replaying `engine.js` in Node with the page's own `Math.sin`/`Math.cos` results reproduces the page's bits
  exactly in all 14. So the difference comes from 1-ulp sin and cos results that differ between the two V8 builds, not
  from the solver. For that reason `B-PAGE` gates numerically, and records bit identity separately.
- **Negative-feed warning.** The page's Calculate warns "Negative feed resistance: this result is not physical. …" on
  two of these states: F2 D1 (P1, R = −25.149 Ω) and P5 CD5 (P1, R = −129.268 Ω). Both are passive arrays. Power
  flows back into that one port through the coupling, while the total input stays positive (1.99 mW and 8.84 mW). So a
  negative feed resistance is physical in a driven array, and the warning's wording does not fit this case.
  `C-WARN` requires the warning exactly when a source R < 0. The page is unchanged.
- **States that the share link cannot carry.** The `.maa` writer writes a source's magnitude with one decimal, so 0.35 V
  arrives as 0.3 and 0.45 V as 0.5. The Calculate cases use states that survive it unchanged (`CD`, `CD5`, `CL5`),
  and `C-CODEC` checks every case.

## Differences from the fork's harness

This is a port of the harness in Guru-RF/sommerwire (commit 211aa56). It was adapted to this repository's own API, and
every expectation was rerun here; no fork number was carried over without a rerun. These changes follow from `engine.js`
exporting no matrix fill or factorization, and from the candidate computing port quantities only:

- **Dropped:**
  - the κ₁ test of the full impedance matrix (`matrix/ill-conditioned`);
  - segment currents (the half-current parts of G2/G3, the E4 residual);
  - patterns, gain and flux (G5, P2, and the pattern parts of A3, A4, M-SIGN);
  - the candidate's own fixed-load work (L-WORK), now covered by `L-PORT` against the stock `loss.loads`.
- **Changed outcomes:**
  - `overlap` (a wire inside another) is refused as `matrix/singular`, where the fork accepted any of four matrix codes;
  - the close-wire defect is `mesh/mesh-warning` (`engine.js` here warns about that mesh);
  - review row A2b (a wire lying 5e-5 m above the ground) is answered and labelled `ground-contact-unported`, where the
    fork refused it by matrix conditioning;
  - the work counters are 2 meshes and 1 `MM.solve`, where the fork counted its own fill, factorization and unit
    solves.
- **Kept:**
  - every label table, with 40 of the 41 review rows unchanged;
  - all 506 /4 variants and 328 /5 variants;
  - the archived Z11 of 31 review rows and the 6 conductor rows, with their λmin, at five significant digits.
- **Not ported:**
  - the MomWire benchmark reuse and its fixtures, which read data outside this repository;
  - K1, a recorded engine quirk measured on segment currents;
  - the bundled four-square over real ground: `validation/source-matrix.test.js` already checks a four-square over real
    ground through the same matrix;
  - the MCP parity tests, and the browser checks of the fork's `?embed=1` page (this page has no embed mode) and of the
    Save and Open .maa buttons (they use the same writer and reader as the share link, which is checked);
  - a browser diagnostic that relied on a page hook. It is replaced by the sin/cos replay above, which adds nothing to
    the page.
- **Added:**
  - `N`;
  - the page and Chromium gates (`C-*`, `B-*`, `LABEL-PAGE`);
  - `DERIVED`;
  - the guard tests;
  - three refusal cases: an unknown option, an unknown model field, and a fixed load of type 4.

## Site and licence

The site is published from the repository root (`.nojekyll`, `CNAME`, no workflow), and it serves tracked files outside
the app, for example `/validation/source-matrix.test.js` today. So after a merge these files would also be served,
under `/validation/multiport/`. Nothing links to them, and they hold no secrets or personal data. This change touches
no deployment, domain, setting or workflow.

The code is MIT, under this repository's `LICENSE`. Its sole author wrote it in the fork, which is also MIT, and adapted
it here. It contains no third-party code.
