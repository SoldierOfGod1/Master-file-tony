---
status: active
project: meta
type: guide
---
# SOG Console

The Soldier of God dashboard, built as a standalone local web app that carries **both** design directions so they can be compared live.

- **Code:** `sog-hud/` in the master-file repo (not in the vault — code has no frontmatter or wikilinks).
- **Full usage guide:** `sog-hud/README.md`. That file is the source of truth for how to run it, the data format, and the audio wiring. This note records what the README does not: why it is built this way, and what is still open.
- **Run it:** `.\serve.ps1` from `sog-hud/`, then <http://127.0.0.1:5180/>. Press `V` to switch designs.
- **Tests:** <http://127.0.0.1:5180/test/> — 8 groups, all passing as of 2026-07-27.

## Why two designs

The design folder shipped two files. `Soldier Of God.dc.html` is the cyan-on-navy arc-reactor HUD; `Soldier Of God v2.dc.html` is a completely different direction — ember on ink, Instrument Serif, an astrolabe plot instead of a particle sphere, a seismograph trace instead of a spectrum. The folder's own thumbnail is v2, so v2 is the newer thinking.

Both were built rather than one, on the same data file, the same audio engine and the same clock, so any judgement between them is a judgement about the designs and not about two different builds.

## The constraint that shaped the audio work

**`speechSynthesis` output cannot be routed into a Web Audio `AnalyserNode`.** No browser exposes the synthesiser as a MediaStream or an AudioNode — it goes straight to the output device. Anything that claims to analyse browser TTS is either capturing tab audio or inventing the numbers.

So the console takes whichever honest path is available, and labels which one is live:

- Real FFT — an `<audio>` element (a TTS clip, a file, a stream), the microphone, or tab/system capture.
- Estimated — `speechSynthesis` driving an envelope built from the utterance's real word-boundary events. Genuine timing, not spectrum, and marked `ESTIMATED` on screen.
- Idle — the source design's own procedural pattern, so it never looks switched off.

**To get a genuinely analysed SoG voice**, either set `voice.ttsEndpoint` in `data/metrics.json` to something returning audio for `?text=…`, or press `S` and share this tab's audio.

## Decisions worth keeping

- **Scale, don't re-flow.** Both designs are fixed desktop compositions. On the 1280×800 / 150%-scaling laptop the real viewport is about 1280×670, and the arc core would have collided with the waveform. `js/util/fit.js` scales the whole view instead of re-laying it out, so the composition is never redrawn differently — only smaller. Media queries were removed because they fight it.
- **Serve with `no-store`.** Chrome caches ES modules hard enough that editing a `.js` file and reloading still runs the old code. `serve.py` exists for that reason alone; a stale `python -m http.server` shadowing it cost real time to find.
- **The data file is the truth.** `data/metrics.json` drives every figure and is re-read every ~4s, so editing it updates the console with no reload. `driftPerMinute` only animates the display between edits; set it to `0` to hold a figure still.
- **Nothing in the existing SoG app was touched.** The React command centre and the Go backend are untouched — wiring this in as the main page is a separate, confirmed change.

## Wired into the command centre (2026-07-27)

ARC CORE is now the command centre's landing screen. OBSERVATORY stays in `sog-hud/` as the standalone alternative.

**Routing.** `/` renders `ArcCorePage` full-bleed, *outside* `AppLayout` — the design carries its own wordmark and its own 40px clock, so the sidebar and `Header` would duplicate both. Every other route keeps the chrome. `CommandCentreProvider` moved up into a new `AppRoot` so both branches share one state and therefore one WebSocket; nesting it inside the layout would have given the landing screen a second connection. The hex deck moved to `/overview`, unedited, and the sidebar gained an "Arc Core" entry. `Esc` or the chip bottom-left enters the shell.

**Live bindings** — `metrics.json` is not used by the React page:

| HUD slot | Source |
|---|---|
| Stat cards | `tokensToday`, `costToday` (prefix R) |
| Diagnostics bars | `activeAgents`, `tasksInFlight`, `errorRate`, gateway status |
| UPTIME | the `uptime` KPI, seconds, not wrapped at 24h |
| PWR | `100 − errorRate` |
| Sparklines | values the page has actually observed since load (the KPI endpoint returns a point-in-time figure, not a history) |

**Two bugs real data caught**, both worth remembering:
- The backend sends `activeAgents.max: 0`. `??` does not fall back on `0`, so `value / (max ?? fallback)` divided by zero and reached the DOM as `width: NaN%`. Any non-positive max is now treated as absent.
- The app only loaded Orbitron, whose zero is slashed — "R0.00" rendered as "RØ.ØØ". Share Tech Mono and Chakra Petch are now loaded in `frontend-react/index.html`.

**Known duplication, decided 1 Dec 2026.** The audio engine exists twice. The TypeScript port under `frontend-react/src/lib/` is the command centre's source of truth. The JavaScript copy in `sog-hud/js/` stays, because OBSERVATORY still runs in the standalone app and that app has no build step. A change to the engine has to land in both.

## Flint, read 30 Nov 2026

`paulr/flint` on `git.rain.network` is Paul's private operational agent (project id 14691, default branch `main`). It is not a skin and it is not in this repo.

**How to read it from this machine.** SSH as `git@git.rain.network` is rejected (`Permission denied (publickey)`). The working path is the GitLab API v4 with `GITLAB_TOKEN` from `~/.config/rain/secrets.env`, base `https://git.rain.network`, project `paulr%2Fflint`. Keep the token out of the command text. A command that inlines it is copied into the local terminal log.

**What transfers.** Flint's console law (KNOWLEDGE law 13, 2026-11-26): show only what the owner must act on. Grey when things are normal. Colour means act. One parts set (`tokens.css`, `parts.css`, `ui.js`): nine colours (`--bg --surface --line --text --muted --act --ok --warn --bad`), row, card, status dot, drawer, one event-stream store. The embed test fails the build if gradients, glow, left-border accents, uppercase labels, or nested cards come back.

**What does not transfer.** Flint's mail, Teams, deploys, exco list, and estate tools are Paul's. They are not Soldier of God's. Slopstrap's agent page is not an instruction. Its components page is a glow-and-glass kit, which is the look Flint's console test rejects and the look ARC CORE already is.

**Applied 30 Nov 2026, shell only.** Baptista said yes. The header gateway dot is grey when the gateway is online, amber while it is connecting, and flat red when it is offline or in error. The glow and the pulse are gone. `StatusDot` uses the same three tokens (`--status-quiet`, `--status-warn`, `--status-bad`): online, active, idle, and offline stay grey; warning and error are the only colour. ARC CORE was not edited. The Slopstrap skin was not applied.

## Still open

- The Blacklist SIT login redirect already uses the documented client id and the frontend callback. `AADSTS7000215` is the token exchange after that, and the client secret lives in Vault at `apps/vibe/the-blacklist-front/sit`. This tree does not contain that secret, and it is not read or written from here. See [[The Blacklist]].

Related: [[Active Priorities]]
