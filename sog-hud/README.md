# SOG Console

Two Soldier of God dashboard designs, built as a local web app you can run,
compare side by side, and point at real data.

> **ARC CORE now ships in the command centre.** It is the landing screen at
> `/` in `frontend-react`, bound to live KPIs, with the TypeScript port under
> `frontend-react/src/lib/` as its source of truth. This standalone app stays
> as the home of OBSERVATORY. Its JavaScript audio engine stays too: this app
> has no build step, so it cannot import the TypeScript port. Change one, change
> the other.

```powershell
cd "sog-hud"
.\serve.ps1
```

Opens <http://127.0.0.1:5180/>. No build step, no dependencies, no npm install.

| Key | Action |
|-----|--------|
| `V` | switch design |
| `M` | analyse microphone |
| `S` | analyse tab / system audio |
| `F` | analyse an audio file |
| `Space` | speak |
| `I` | back to idle |

The same controls sit in the console at the bottom right, which fades back to
32% until you hover it.

---

## The two designs

Both are ports of the design files in `Downloads/Soldier Of God Dashboard`.
Geometry, colours and animation timings are taken from the source verbatim;
only the delivery changed (inline styles to classes, per-canvas rAF loops to
one shared loop).

**ARC CORE** (`Soldier Of God.dc.html`) — cyan `#5fe6ff` on navy `#05080f`,
Share Tech Mono + Chakra Petch. A 520-point Fibonacci sphere over a radial
core glow, three counter-rotating orbit rings with satellites, two stat cards
with corner marks and sparklines, a diagnostics rail, and a spectrum-bar
waveform across the bottom.

**OBSERVATORY** (`Soldier Of God v2.dc.html`) — ember `#ff4d1c` on ink
`#0a0a09`, Instrument Serif + IBM Plex Mono. A graduated astrolabe with four
inclined orbits and particle trails, three stat rows, and a seismograph ink
trace with a playhead. No glow anywhere — the design's argument is that it is
printed, not lit.

They share the data file, the audio engine and the clock, so any comparison is
between the designs rather than between two different builds.

---

## Data

Everything on screen comes from `data/metrics.json`. Edit it and the console
updates within ~4 seconds — no reload, no restart.

```json
{
  "cards": [
    { "id": "revenue", "label": "REVENUE", "obsLabel": "REVENUE / MONTH",
      "prefix": "$", "value": 2384102, "delta": "+4.7% MTD",
      "note": "+4.7 AGAINST FORECAST", "driftPerMinute": 137,
      "spark": [4, 6, 5, 8, 7, 9, 7, 11, 10, 13] }
  ],
  "diagnostics": [{ "name": "CPU LOAD", "value": 34 }],
  "power": 98,
  "declination": 27
}
```

- `value` is the truth. `driftPerMinute` only decides how the display moves
  *between* edits so a static dashboard does not look frozen. Set it to `0` to
  hold a figure perfectly still.
- ARC CORE shows the first two cards, OBSERVATORY the first three.
- A missing or malformed file does not blank the console: it keeps running and
  the status line reads `DATA.SOURCE // UNREACHABLE`.

Pointing this at a live API later means changing `fetchMetrics()` in
`js/data.js` and nothing else.

---

## Audio

The bottom waveform is driven by a real `AnalyserNode`. Both designs read the
same engine: ARC CORE takes the frequency domain (spectrum bars), OBSERVATORY
takes the time domain (waveform trace).

**One constraint worth stating plainly: `speechSynthesis` output cannot be fed
into an AnalyserNode.** No browser exposes the synthesiser as a MediaStream or
an AudioNode — it goes straight to the output device. Anything claiming to
"analyse speechSynthesis" is either capturing tab audio or inventing the
numbers. So there are two honest paths, and the console takes whichever is
available:

| Source | Status reads | What drives the bars |
|--------|--------------|----------------------|
| `<audio>` element (TTS clip, file, stream) | `STREAM · …` | real FFT |
| Microphone | `MIC · INPUT` | real FFT |
| Tab / system audio | `SYSTEM · TAB CAPTURE` | real FFT |
| `speechSynthesis` with no capture | `SPEECH · ESTIMATED` | word-boundary envelope |
| Nothing connected | `IDLE · SYNTHETIC` | the source design's own pattern |

The estimated path uses the utterance's real `boundary` events, so the timing
is genuine even though the spectrum is not — and it is labelled `ESTIMATED`
everywhere so it is never mistaken for the real thing.

**To make the SoG voice genuinely analysed, pick either:**

1. `voice.ttsEndpoint` in `data/metrics.json` is set to
   `http://127.0.0.1:8080/api/v1/voice/speak`. That route is on the command
   centre backend. It returns a WAV for `?text=…`, the clip plays through the
   monitored `<audio>` element, and the analyser sees actual samples. The
   backend has to be running.
2. Press `S` (SYSTEM), choose this tab, and tick **Share tab audio**. Chrome
   only offers the audio checkbox when video is also requested, so the console
   asks for a 1×1 video track and drops it immediately.

Browsers will not start audio without a gesture. If the context is still
suspended the status reads `BLOCKED — CLICK TO ENABLE`, and the next click
anywhere on the page brings it up.

---

## Embedding it

`window.sog` is the integration surface — nothing needs to reach into modules:

```js
sog.voice.speak('All systems online.');          // speak and react
sog.engine.attachElement(myAudioElement);        // react to audio you control
sog.engine.attachStream(stream, 'AGENT', 'TTS'); // react to a MediaStream
sog.setView('observatory');
sog.metrics;                                     // last loaded data file
```

To make the HUD pulse while an agent talks, play its audio through an
`<audio>` element and hand that element to `attachElement` once.

---

## Fitting

Both designs are fixed desktop compositions — absolutely positioned rails, a
520px core, a bottom strip. ARC CORE needs about 1180×760 and OBSERVATORY about
960×920 before anything collides.

Below that, `js/util/fit.js` scales the whole view rather than re-flowing it,
so the composition is never redrawn differently — only smaller. Canvases fold
the same factor into their backing-store density, so a fitted console is still
pixel-sharp rather than a resampled bitmap. `--vh` / `--vw` are re-pointed at
the fitted box, because v2 sizes its type with `clamp(min, Nvh, max)` and raw
`vh` would resolve against the real viewport and pin every clamp to its floor.

On a 1280×800 display at 150% scaling (a ~1280×670 CSS viewport) ARC CORE sits
at about 0.79 and OBSERVATORY at about 0.67.

---

## Performance

- **One `requestAnimationFrame` loop** for the whole page (`js/util/loop.js`).
  One browser callback per frame, deterministic draw order, one place to
  suspend work. The inactive design does not render at all, and everything
  stops when the tab is hidden.
- **No layout reads on the render path.** Canvas boxes are cached by a
  `ResizeObserver`; the usual `if (cv.width !== cv.clientWidth * dpr)` pattern
  forces a style recalc every frame.
- **The spectrum row is one fill.** The source design draws ~200 rects each
  with its own `shadowBlur`, i.e. ~200 shadow rasterisations per frame. Here
  every bar goes into one `Path2D` filled once, with the per-bar alpha carried
  by a gradient that reproduces the same hump.
- **Point sphere batched by colour**, near and far shells in two passes, rather
  than 520 `fillStyle` changes.
- Device pixel ratio is capped, and `dt` is clamped so a stall does not
  fast-forward every animation on the next frame.

---

## Tests

```
http://127.0.0.1:5180/test/
```

Eight groups covering formatting, the data projection rules, and the audio
engine. The audio tests exercise the shipping sampling path — a real
`AudioContext`, real analyser buffers, real log-spaced band edges, with only
the sample source stubbed — and assert that a loud low band drives its bars
near full height while a silent high band stays at the floor.

Results are also on `window.__results` as `{ passed, failed, failures }`.

---

## Layout

```
sog-hud/
├── index.html              both views + the shared console
├── serve.ps1 / serve.py    local server (no-store, so edits show up)
├── data/metrics.json       every figure on screen
├── css/
│   ├── base.css            shell, view switching, operator console
│   ├── hud.css             ARC CORE
│   └── observatory.css     OBSERVATORY
├── js/
│   ├── main.js             wiring, keyboard, window.sog
│   ├── data.js             load + watch the data file
│   ├── audio/
│   │   ├── engine.js       AnalyserNode pipeline, idle fallback
│   │   ├── sources.js      mic / tab capture / file
│   │   └── speak.js        the voice, and the constraint above
│   ├── util/               loop, canvas, fit, dom, format
│   └── views/              hud, hud-orb, hud-wave,
│                           observatory, obs-plot, obs-trace
└── test/                   browser test runner
```

---

## Known limits

- The `no-store` server matters. Chrome caches ES modules hard enough that
  editing a `.js` file and reloading still runs the old code.
- Tab capture needs the audio checkbox ticked in Chrome's picker; without it
  the status reads `SYSTEM · NO AUDIO TRACK` rather than silently doing
  nothing.
- Fonts come from Google Fonts. Offline, both designs fall back to the generic
  monospace and serif stacks, which changes the type but not the layout.
