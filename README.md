# Serpent League

The keypad-phone snake game, rebuilt as a 3D league. Climb seven tiers from Bronze to Legend, earn stars, win qualifier races against rival snakes, and pick from eight difficulty levels. It runs in any modern browser on desktop or phone.

![Title screen](docs/title.jpg)

| Diamond League: score attack against two rivals | Master League qualifier: four-snake race through portals |
| --- | --- |
| ![Diamond League stage](docs/diamond.jpg) | ![Master League qualifier](docs/master-race.jpg) |

## Play it

```bash
npm install
npm run dev
```

Open the address Vite prints (usually http://localhost:5173).

To get a single file you can keep or share:

```bash
npm run build
```

This writes `dist/index.html`, one self-contained page (about 740 KB, 190 KB gzipped). Double-click it to play offline. The only outside request is for the Google Fonts; without a connection the game falls back to system fonts.

## How the league works

- **7 tiers:** Bronze, Silver, Gold, Platinum, Diamond, Master, Legend. Each tier is faster than the one before and has its own arena look, music key and tempo.
- **5 stages per tier:** four regular stages plus a **Qualifier**, 35 in total.
- **Stars:** every stage awards 0 to 3 stars from your score. Clearing a stage opens the next one.
- **Qualifying:** the Qualifier opens once all four stages are cleared and you have enough stars in the tier (6 of 12 in Bronze, rising to 9 of 12 in Legend). Win it to be promoted and unlock that tier's skin.
- **League points:** each stage keeps your best score multiplied by the difficulty you played it on. Harder settings climb the points table faster.

Stage types:

| Type | Goal | Stars |
| --- | --- | --- |
| Score Attack | Reach the target score before the clock runs out | 3 score thresholds |
| Growth | Reach a target length; time left becomes bonus points | Clear, then 2 score thresholds |
| Survival | Stay alive while debris falls and blocks the arena | Clear, then 2 score thresholds |
| Race | Be first to a food target against 1 to 3 AI rivals | Win, then 2 score thresholds |

Star thresholds were set from a simulation in which a bot, given a human-like pause after each meal, plays every stage many times (`npm run balance`). A test checks that every stage can be cleared on Normal.

## Difficulty levels

| Level | Start speed (cells/s) | Top speed | Clock | Rival skill | Points ×|
| --- | --- | --- | --- | --- | --- |
| Casual | 5.2 | 7.5 | ×1.30 | −0.30 | 0.5 |
| Easy | 6.2 | 9 | ×1.15 | −0.15 | 0.75 |
| Normal | 7.5 | 11 | ×1.00 | ±0 | 1 |
| Hard | 9 | 13 | ×0.90 | +0.10 | 1.4 |
| Expert | 10.5 | 15 | ×0.82 | +0.18 | 1.8 |
| Insane | 12.5 | 17 | ×0.75 | +0.26 | 2.4 |
| Nightmare | 14.5 | 19.5 | ×0.70 | +0.34 | 3.2 |
| Apex | 17 | 23 | ×0.65 | +0.42 | 4.5 |

Speeds are then multiplied by the tier (×1.00 in Bronze up to ×1.25 in Legend). Slower settings get a longer clock to make up for the lower speed; Survival clocks stay fixed.

## Other modes and extras

- **Arcade:** the classic endless game on any arena you have reached in the league, with 0 to 3 rivals. There is a top-10 table for each arena, difficulty and rival count. Points scale with difficulty.
- **Skins:** ten in all. Seven come from tier promotions and two from Arcade scores (600 and 1,500).
- **Combos:** reach the next food quickly to build a combo of up to ×5 points.
- **Bonus gems:** every fifth food drops a gem that is worth more the sooner you grab it.
- **Arenas:** 17 layouts, including wrap-around fields, walled boxes, mazes and paired portals.

## Controls

| Action | Keyboard | Touch | Gamepad |
| --- | --- | --- | --- |
| Steer | Arrows, WASD, or keypad-style 2 / 4 / 6 / 8 | Swipe anywhere, or the on-screen pad | D-pad or left stick |
| Pause | P, Space or Esc | Pause button | Start |
| Restart (paused or results) | R | Retry button | — |
| Mute | M | — | — |

Up to three turns are buffered, so quick double turns register.

## Graphics

Built with Three.js on WebGL 2:

- **Snakes:** physically based materials with procedural bump-mapped scales, clear-coat, and iridescence on some skins.
- **Floor:** a neon grid with shockwave pulses.
- **Post-processing:** vignette, subtle chromatic fringe and film grain.
- **Scenery:** a procedural nebula sky with twinkling stars, drifting dust and orbital rings.
- **Effects:** a GPU particle system for bursts, trails, explosions and portal streams.

Settings offer **Auto / Low / Medium / High / Ultra** quality:

| Level | Adds |
| --- | --- |
| Low | Base scene only: no shadows, bloom or post-processing |
| Medium | Shadows, bloom and the post-processing finish |
| High | Real-time floor reflections, light pools under snakes and food, 4× MSAA |
| Ultra | Full-resolution reflections, larger shadow maps, more particles, finer geometry |

Auto picks a level for the device and steps down if frame times stay high. There is also a choice of **Cinematic** or **Top-down** camera.

All sound is synthesised at runtime with Web Audio: effects plus a music sequencer that changes key and tempo per tier and adds layers during combos. The game ships no audio or image files.

## Development

```bash
npm test           # unit tests: rules, AI, arenas, progression, stage balance
npm run typecheck  # TypeScript strict mode
npm run balance    # bot simulation report for every stage (see scripts/)
```

```
src/
  core/      game rules, AI, arenas, levels and tiers, save data (no DOM; fully tested)
  render/    Three.js scene: floor, sky, snakes, items, particles, camera, post
  audio/     procedural Web Audio effects and music
  input/     keyboard, swipe, on-screen pad, gamepad
  ui/        menus, HUD and results (HTML/CSS over the canvas)
  main.ts    app flow: menus, countdown, play, pause, results
tests/       Vitest suites
scripts/     balance simulation and arena printer (dev only)
```

The simulation is deterministic for a given seed and runs on a fixed tick, separate from rendering. The renderer interpolates between ticks, so motion is smooth at any frame rate.

Progress is saved in the browser's `localStorage`. If a browser blocks storage, the game still runs and says that progress will not be kept.
