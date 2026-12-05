# gun-feel-lab

**English** · [简体中文](README.zh-CN.md)

One M4A1, one shooting range, and a single question: **how does it feel to pull the trigger?**

Not a full FPS — no levels, no enemy AI, no networking. The goal is to take "the moment you fire" apart — recoil, gunshot, hit feedback, camera response, how movement affects aim — and turn it into a lab bench with tunable parameters and measurable output.

Live demo: <https://ackermannn.github.io/gun-feel-lab/>

## Highlights

- **Zero dependencies, zero build step** — plain ES modules plus a locally vendored three.js. `node serve.js`, refresh, done.
- **Everything is a parameter** — rate of fire, spread, recoil, movement and viewmodel placement live in `config/weapon.config.json`, with a live tuning panel on top (press `P`).
- **Verifiable by design** — `npm run sim` prints a fixed set of baseline numbers; a smoke test and same-viewport screenshot diffs keep them honest.
- **Four layers of feel** — tap-fire is accurate, sustained fire drifts, recoil has readable phases, and movement genuinely costs you accuracy.
- **Fully procedural audio** — gunshot, impacts, reloads and target falls are synthesised with WebAudio. No audio assets, no licensing baggage.

## Quick start

```bash
# 1. Fetch the weapon model (not committed, see "Model")
bash tools/fetch-model.sh

# 2. Serve it
npm start            # same as: node serve.js 8080

# 3. Open
open http://127.0.0.1:8080/
```

**Serve over HTTP.** Double-clicking `index.html` will not work: the model and config are loaded via `fetch`, and `file://` is blocked by CORS.

## Controls

| Input | Action |
| --- | --- |
| Left mouse | Fire (full auto, hold to spray; disabled while sprinting or reloading) |
| Right mouse | Aim down sights (240 ms, hold-to-aim by default) |
| WASD | Move |
| Shift | Sprint (only from idle with no aim/fire; 300 ms to bring the gun back up) |
| R | Reload (2.1 s, 2.4 s on empty) |
| P | Toggle the tuning panel (`?panel=1` opens it on load) |
| F2 | Export runtime metrics as `metrics.json` |

Movement and shooting are coupled. ADS scales walk speed by `adsSpeedK 0.55`; normalized speed `speed01` widens the spread cone, grows the crosshair ring and amplifies weapon bob — the faster you move, the wider you shoot.

## The range

Five targets: `t5 / t10 / t15` are static 0.70 m boards, `t20` strafes ±2.4 m at 0.55 Hz, `t25` is a head-only 0.372 m board (two headshots).

Each target accumulates damage independently (body 34 / head 60) against `range.down.hp = 90`. A downed target tips over about its base, lies there for 3.6 s, then stands back up. While down it is excluded from hit detection; incoming rounds are absorbed by `applyHit`.

## Configuration and debugging

| Entry point | Purpose |
| --- | --- |
| `config/weapon.config.json` | All default feel parameters |
| `config/recoil-pattern.json` | 30-round recoil pattern (degrees) |
| Panel (`P`) | Live tuning of placement, FOV, sway/bob, recoil and target behaviour; exports URL and JSON |
| URL query string | One-off overrides, e.g. `?k=1.4&adsx=-0.0563&amb=12&panel=1` |

Precedence is always **URL > localStorage > config default**, and every control in the panel shows which layer its current value came from.

## Architecture

- **Fixed timestep at 1/120 s** — movement, recoil, spread and the weapon state machine run on logic steps; visual quantities (bob, sway, shake) run on real time. Low frame rates slow the picture, not the gameplay.
- **Two cameras** — the world renders at FOV 90/80; the viewmodel renders separately at FOV 49, near 0.01, after `clearDepth()`. The gun never clips into walls and never takes the world fog.
- **Recoil split in two** — `patternShare 0.55` of the pattern lands on the crosshair (you have to pull down), the rest drives a visual spring that snaps back fast. That is what makes it kick without wrecking aim.
- **Speed feeds back** — `speed01` drives spread, the crosshair ring and bob simultaneously. Movement is not a cosmetic effect; it changes where your bullets go.

## Project layout

```
index.html                  page + HUD + importmap (three.js from local vendor)
serve.js                    dependency-free static server
src/tuning.js               config hydration, shared by Node and the browser
src/main.js                 main loop, movement, dual-camera render, metrics, __lab test hooks
src/weapon-fsm.js           state machine: idle / ads / sprint / reload (pure logic)
src/ballistics.js           spread model, cone sampling, ray-AABB, hit zones
src/recoil.js               recoil pattern + spring recovery + real crosshair offset
src/targets.js              five targets, strafing, knockdown/stand-up state machine
src/feedback.js             hit markers, hitstop, muzzle flash, casings, tracers
src/audio.js                procedural WebAudio sound
src/weapon-model.js         glb loading, measuring, muzzle alignment, AnimationMixer
src/arms-pose.js            arm skinning visibility and pivot transforms
src/panel.js                descriptor-driven live tuning panel
tools/                      sim, smoke test, CDP acceptance, baseline shots, glb inspection
config/                     all parameters
metrics/                    benchmark and baseline output
vendor/                     three.js (local, do not edit)
```

## Verification

| Command | What it does |
| --- | --- |
| `npm run sim` | Headless six-metric benchmark, writes `metrics/latest.json` |
| `node tools/smoke.mjs` | Boots a server plus headless Chromium, runs assertions against two save states |
| `node tools/baseline-shots.mjs --capture\|--check` | Same-viewport baseline screenshots and pixel diffs |
| `node tools/cdp-lab.mjs [port]` | Full acceptance run against a real Chrome/Edge over CDP |

Current logic baseline (rpm 720): ADS **241 ms**, first-shot σ **0.075°**, 10 m body target **3 rounds / 250 ms**, 25 m head target **2 rounds / 167 ms**, first-10-round drift **7%**, end-of-mag offset **0.89° vertical / 0.47° horizontal**.

Change `rpm`, `spread` or `recoil` and you must re-run sim, or those numbers are stale.

## Known limitations

- **No collision** — movement is clamped to `boundsX / boundsZ` only; you can walk through targets and scenery.
- **Hit detection is AABB** — rays test bounding boxes, so edge hits on the paper are slightly off.
- **No shadows, no post-processing, no bullet drop** — every target is inside 30 m, so ballistics are effectively straight lines.
- **The arms are low-poly** — no IK on the rig; pinning palms to the grip anchors straightens the upper arm and looks worse, so it is not built in.
- **The cloud box only validates logic** — headless SwiftShader runs at about 1 fps, so visuals and frame rate have to be checked on a machine with a real GPU.

## Model

`assets/weapon.glb` comes from the open-source Godot project [`skyelynwaddell/vector0-godot`](https://github.com/skyelynwaddell/vector0-godot) (`blender/arms_m4a1.glb`): 8.9k triangles, 42 bones, with `Idle / Shoot / Reload / Run / Switch` first-person clips.

**It carries no explicit license** — it is a fan-made reconstruction of a COD/EFT-style M4A1. The model is therefore not committed, only fetched by `tools/fetch-model.sh`, and is meant for local, non-commercial use only.

Swapping guns: drop any `glb` at `assets/weapon.glb`. `weapon-model.js` measures it, detects the muzzle direction and scales it to `viewmodel.gunLength`; if the clip names differ, remap them in the `anim` section of the config.

## License

Code is released under the [MIT License](LICENSE).

**Third-party assets are excluded.** The weapon model has no explicit license, is not distributed in this repository, and is not covered by the MIT grant.

## Docs

- [`AGENTS.md`](AGENTS.md) — minimal context for an incoming AI or developer: file map, architectural invariants, known traps, open issues, working rules
- The full historical archive (design decisions, issue ledger, evidence) lives in git history: `git show 7d7bb61:README.md`