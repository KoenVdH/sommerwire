<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logo-dark.svg">
    <img src="brand/logo-light.svg" alt="Sommerwire, Wire Antenna Modeler" width="300">
  </picture>
</p>

# Sommerwire

A wire antenna modeler that runs in your browser. Sommerwire calculates feed impedance, SWR, gain and radiation
patterns of wire antennas with the method of moments, over free space, perfect ground or real soil, and reads and
writes MMANA-GAL `.maa` files.

Its distinguishing feature is the real-ground model: the impedance over lossy soil is solved with Sommerfeld
integrals, as NEC-2 does, so radials a few centimetres above the ground, low dipoles and feed lines near the soil
agree with NEC-2, ground loss included. That is where the name comes from. Since version 1.17 it also models wires in
the soil and through its surface (buried radials, ground rods), which NEC-2, MININEC and MMANA-GAL cannot. This part
is a **beta feature**, off until you turn on *Beta features* at the top right: measurements and NEC-4 runs to compare with are very welcome (open an issue).

Sommerwire was made by **ON9PK Koen Van den Heuvel** with the help of Claude Opus 5.5 in November 2026, with reviews, contributions and ideas from **ON6URE Joeri Van Dooren** (RF.Guru). Free software under the MIT License (see [LICENSE](LICENSE)).

## Features

- **Geometry** as editable tables (with expressions such as `R/4` or `33*F`) or drawn in a **3D editor** with snapping,
  wire splitting, undo/redo and live recalculation while you drag; wires in the soil are drawn dashed.
- **Sources** with an optional ideal balun or unun (4:1, 49:1…), **loads** (series L–C or parallel L–C traps with coil and
  capacitor loss and coil self-capacitance, or R + jX) and **transmission lines** across feed gaps, like NEC's TL card, with
  velocity factor and cable loss, for example a coax centre line in a hexbeam.
- **Insulated wire** (thin-sheath approximation, applied to the charge on the wire) and wire materials from copper to magnetic steel.
- **Tube elements**: build telescoping Yagi elements from their sections; steps in diameter are solved directly (no
  NEC-2-style substitution needed), and the DL6WU/G3SEK boom correction handles elements through a metal boom.
- **Ground**: free space, perfect ground, or real ground with εr and conductivity, typed in or picked from nine ground types (sea water to city ground, after the ARRL Antenna Book). Impedance over real ground with
  **Sommerfeld integrals** (default), a complex image (fast approximation) or a perfect mirror (as MININEC/MMANA-GAL);
  far field with Fresnel reflection.
- **Wires in the soil** (beta: turn on *Beta features* at the top right): buried radials, radials lying on the ground, ground rods and buried counterpoises, bare or
  insulated, over real ground with Sommerfeld; wires through the surface are split there automatically. An **Add
  radials** tool in the 3D editor lays a fan of radials at any height or depth.
- **Buildings**: a house beside the antenna with a metal roof as a wire grid, rain gutters and downpipes to earth.
- **Far field**: azimuth and elevation plots, horizontal/vertical/total polarization, a rotatable 3D pattern, and gain
  at takeoff angles line by line: RDF, mean gain for DX (5–30°) and NVIS (60–90°), over a window of your own
  (elevations, optionally azimuths), and at elevations you choose.
- **World map**: the azimuth plot over a map centred on your location (detected, or typed as a QTH locator or coordinates), turned the
  way your antenna stands, with the bearing, distance and gain of the place you point at. The location stays in your browser.
- **Antenna efficiency**: radiated share of the feed-point power, with the losses in wires, insulation, each load,
  transmission lines and the ground (checked against NEC-2); also over a frequency sweep.
- **Feed line from the radio**: a coax library (RG-58 to Ecoflex 15) or your own cable; impedance, SWR and system
  efficiency at the radio, with the extra loss from SWR on the line.
- **Ununs, baluns and ferrite chokes** (after Owen Duffy, VK1OD; Fair-Rite data): EFHW 49:1/64:1, 9:1 and 4:1
  Ruthroff/Guanella designs or your own, with core, copper and line loss, flux and core temperature at your power and mode;
  a ferrite choke as a load on a coax-shield wire.
- **Tuner**: L or T network with lossy parts (coil and capacitor Q, part limits), at the radio or at the antenna, or
  a radio without one; the whole chain from the radio to the radiated power, over the sweep too.
- **HF, VHF and UHF**: the same solver from 160 m to 23 cm; long passive wires such as masts are coarsened automatically
  when a VHF/UHF model would otherwise exceed the 2500-unknown limit.
- **Frequency sweep** over a custom range, one HF or VHF/UHF amateur band, both 2 m and 70 cm at once (split axis), or the whole
  HF range (IARU Region 1, 2 or 3), with SWR,
  R/jX, gain and F/B charts, a Smith chart and a per-band summary. Runs on all processor cores.
- **Band strip**: a button per band under the readout with SWR, impedance, F/B and RDF, in view while you edit; choose one
  to calculate there. The list of bands is saved in `.maa` files and share links.
- **Optimizer** (bounded Nelder–Mead) for design parameters, lengths, positions and load values against SWR, jX, gain, F/B and
  elevation goals over several frequencies.
- **Examples**: Yagi, a 20 m Yagi of telescoping tubes on a metal boom, dipoles, inverted V, ground plane, quad loop, loaded dipole, 80/40 m trap dipole, fan dipole, OCF dipole, G5RV, ZS6BKW, delta loop, horizontal loop, Moxon,
  two-element quad, spiderbeam-style tri-band wire Yagi, 14–30 MHz LPDA, 160 m inverted-L, 40 m 4-square, 20 m magnetic loop, 40/20 m trap vertical, 160 m Beverage, a 20 m vee beam, a terminated 20–10 m rhombic, a G3TXQ 5-band hexbeam tuned per band,
  an EFOC29 end-fed flat top, an EFHW-8010 end-fed half-wave for 80–10 m, the DX Commander vertical with 16 radials, a 40 m ground-mounted vertical with 4, 16 and 60 radials buried or 5 cm up, and on VHF/UHF a 6 m 3-element Yagi, a 2 m ground plane and 5/8-wave vertical, and 6-element 2 m and 9-element 70 cm Yagis
  on a mast. Each comes with its main dimensions as design parameters, named as in the New dialog.
- **New designs** from 20 common types (dipoles, inverted V, OCF, end-fed half-wave and random wire, verticals, 5/8-wave, J-pole, inverted L,
  loops, Yagi, Moxon, hexbeam, quad, vee beam, rhombic) with their height, wire and shape, tuned to resonance at the design frequency over the chosen ground,
  and two broadband beams: a log-periodic dipole array for the band you give (Carrel's design method, crossed feeder included) and an axial-mode
  helix in front of a ground plate (after Kraus), both checked against NEC-2;
  the ground-mounted vertical with raised or buried, bare or insulated radials. Each comes with its design parameters
  (a Yagi: height, three element lengths, two spacings), ready for the optimizer.
- **Share links**: one button makes a link that opens your antenna, with its Calculate settings, for anyone. The
  model travels inside the link (after the `#`), so nothing is uploaded or stored.
- **Design parameters**: named values (a height, an element length, a spacing, an angle) that any cell of wires,
  sources, loads, lines and houses can use by name, with `^` and `sqrt sin cos tan atan` in expressions; change one
  and everything that uses it follows. The
  optimizer can vary them, so a whole design is tuned through a few numbers and stays symmetric. Saved in `.maa`
  files and share links, which MMANA-GAL still opens as plain numbers.
- **Installable, works offline**: Chrome and Edge offer to install the site as an app from the address bar; after one visit
  it also opens without internet (`manifest.webmanifest`, `sw.js`). A new page or script file goes in the list in `sw.js`.
- **Metres or feet, day or night**: lengths shown and typed in metres or feet (files and links stay in metres;
  `R/4` means the same quarter wave in both), and light, dark or automatic colours. Both choices stay in your browser.
- A complete **Help** tab: how to use everything, the physics behind each model, sources, validation, limitations
  and open questions.
- **Workbench** (`index.html`, the default page since version 2): a full-screen application for a wide monitor, with the
  input on the left and all results on the right. Up to three designs, A, B and C, each with inputs of its own, are
  compared in the same panes. It is built from `classic.html` and `tools/workbench/` with
  `node tools/make_workbench.js`; run that after changing either, or the engine, and do not edit `index.html` itself.
- **Classic page** (`classic.html`): the page with tabs that was the interface up to version 1, with the same calculations. Phones
  get this page, as the workbench needs a wide screen; `index.html?workbench` opens the workbench there too.

**Try it online:** <https://www.sommerwire.com>

## Running it

Sommerwire is plain HTML and JavaScript with no dependencies. `index.html` carries the engine inside and can be opened from
disk. `classic.html` loads its engine into Web Workers, so it must be served over HTTP:

```bash
python3 -m http.server 8000
```

from the repository folder, then open <http://localhost:8000>. Any static web host works too, for example GitHub
Pages serving the repository root.

## How it works

- **Wires**: thin-wire method of moments in the MININEC style: pulse currents at the nodes, constant charge per
  segment, reduced kernel, point matching, k − 1 unknowns at a k-wire junction, tapered segmentation as in
  MMANA-GAL.
- **Real ground**: the reflected field is split into a quasi-static image (the perfect mirror scaled by
  (εc − 1)/(εc + 1), integrated with the same reduced kernel as the wires) and a smooth remainder from the Sommerfeld half-space
  integrals, tabulated once per frequency and interpolated during the matrix fill: the same organisation as NEC-2,
  with the formulas derived independently and written without numerical cancellation.
- **Wires in the soil**: the same split for each pair of media (Kelvin images of a charge at the interface, and
  Sommerfeld remainders tabulated soil to soil and, on a 3-D grid, soil to air), with a node at Z = 0 where a wire
  crosses the surface and the two terms the mismatch of the static parts leaves there; segmentation on the soil
  wavelength in the soil.
- **Far field**: sum over all segments with Fresnel reflection, and for currents in the soil the wave transmitted
  through the surface; gain relative to input power, so wire, load and ground losses lower it.

The Help tab describes every model in detail, with references.

## Validation

Compared with nec2c (the C translation of the public-domain NEC-2), same geometry and comparable segmentation (NEC-2
feeds the centre of an odd segment, Sommerwire a node between even ones), average ground (εr 13, 5 mS/m), Sommerfeld
ground in both. The gains are the peaks of one elevation cut:

| Case | nec2c | Sommerwire |
|---|---|---|
| 20 m dipole at 0.3 m | 100.3 + j55.0 Ω, −5.77 dBi | 100.1 + j53.4 Ω, −5.78 dBi |
| 20 m dipole at 1 m | 63.9 + j8.5 Ω, −0.76 dBi | 63.7 + j7.0 Ω, −0.77 dBi |
| 20 m dipole at 10 m | 71.2 − j12.7 Ω, 7.06 dBi | 71.0 − j14.2 Ω, 7.06 dBi |
| Vertical dipole, bottom at 0.5 m | 89.6 − j2.9 Ω, 0.27 dBi | 89.3 − j4.6 Ω, 0.27 dBi |
| λ/4 vertical, 16 × 5 m radials at 5 cm, 7.1 MHz | 44.9 − j35.9 Ω, −1.21 dBi | 44.2 − j38.5 Ω, −1.18 dBi |

Resistance agrees within 1–3 %, gain within 0.1 dB; the reactance offset of 1–4 Ω is the usual difference between
MININEC- and NEC-style current expansions. On the DX Commander's small, crowded hub the codes differ more; a power
balance over perfect ground shows NEC-2 losing about 20 % of the input power there while Sommerwire conserves it,
which points to NEC-2 but does not prove either result. These are comparisons between programs, not measurements.
The decks, outputs and scripts are in [validation/nec2c](validation/nec2c).

Wires in the soil have no NEC-2 counterpart. Against L. B. Cebik's published NEC-4 runs of buried radials (126 cases
plus a 160 m study of insulated radials) they agree within a few ohms and 0.35 dB from about 16 radials up and over very
good soil; with 4 radials over average or poor soil Sommerwire finds 4–15 Ω more loss (open: Cebik's segments in the
soil are about a third of the soil wavelength, Sommerwire's results are converged), and insulated buried radials
differ in kind (Sommerwire's insulation follows the exact mode of an insulated wire in soil; NEC-4's as used there
hardly changes anything). They have not been compared with measurements. They are also checked
against exact limits (soil equal to air gives free space; deep burial gives homogeneous soil), independence of how the
field is split between static terms and Sommerfeld remainder (0.001–0.11 %), Dwight's ground-rod formula (two 1.5 m
rods at 50 kHz: 234.5–235.9 Ω against 235.3 Ω), the far limit of the Sommerfeld field, the power balance over lossless
soil (sky plus soil within 0.15 % of the input), and the trend N6LF measured:

| 40 m vertical, 10 m radials, average soil | 4 radials | 16 radials | 60 radials |
|---|---|---|---|
| Buried 5 cm | 68 Ω, −2.9 dBi | 44 Ω, −0.8 dBi | 36 Ω, +0.1 dBi |
| 5 cm above the ground | 38 Ω, −0.6 dBi | 36 Ω, −0.2 dBi | 35 Ω, −0.1 dBi |

The tests are in [validation](validation) (`buried-*.test.js`, `medium.test.js`).

## Limitations

Thin wires only; a wire touching the ground switches the impedance to the perfect mirror unless it continues into
the soil, and the gain is then approximate (marked ≈, and limited so the pattern never holds more power than the feed
supplies); wires in the soil need real ground with Sommerfeld, take one to a few seconds per frequency, lose more than NEC-4 with
few radials over average soil and are not compared with measurements; no layered soil or ground wave; walls and other dielectrics apart from wire insulation are not modelled; baluns are ideal
transformers; at most 2500 unknowns. The
Help tab lists these and the open questions in full.

## Repository layout

```
index.html           the workbench, built by tools/make_workbench.js
classic.html         the classic page, with engine.js, structgen.js, hexgen.js, worldmap.js, startgen.js and help.html beside it
workbench.html       sends the first address of the workbench to index.html
brand/               logo and icon (light, dark and auto-switching SVG)
tools/               make_logo.py, which generates the logo files, and make_workbench.js with workbench/, which build index.html,
                     and make_worldmap.js, which packs the map data into worldmap.js
models/              example model files (.maa)
validation/nec2c/    comparison with NEC-2: decks, outputs, scripts
```

## Acknowledgements

Sommerwire was written from published methods; no code from MMANA-GAL, MININEC or NEC was used. It builds on the
work behind MININEC (Julian, Logan and Rockway), NEC-2 (Burke and Poggio), Sommerfeld's half-space solution, and
MMANA-GAL, whose `.maa` format it shares. The hexbeam example follows Steve Hunt G3TXQ's broadband design, and the Moxon
rectangle of the New dialog L. B. Cebik W4RNL's dimension formulas. The world map is made with
[Natural Earth](https://www.naturalearthdata.com/) (public domain).

## Licence

[MIT License](LICENSE), Copyright (c) 2026 ON9PK Koen Van den Heuvel and contributors: anyone may use, copy, modify, merge, publish,
distribute, sublicense or sell Sommerwire, for any purpose, as long as the copyright notice and the licence text are
kept with it. It comes without any warranty. Versions up to 1.10.0 were released under the Unlicense.
