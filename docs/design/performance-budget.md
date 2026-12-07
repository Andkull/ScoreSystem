# Performance budget (#38)

The redesign adds a real-time 3D scene and three animation libraries. This is what they are allowed to cost, and how it is checked.

## The numbers

| What | Budget | Measured (2026-12-07) | Checked |
|---|---|---|---|
| JavaScript a first visit downloads | 250 kB gzip | 183.1 kB | Every build |
| 3D code in that first download | none | none | Every build |
| The lazy 3D chunks | 280 kB gzip | 247.7 kB | Every build |
| Frame rate with the scene running | 60 fps on a normal laptop | about 52 fps averaged from page load in headless Chrome on the development laptop; not measured on other machines | By hand, in a browser |

Sizes are gzip, in kB of 1000 bytes. The check compresses with Node's default gzip level, so its figures run about 1% under the ones Vite prints.

- **First load: 250 kB.** Before the redesign it was 181 kB, most of it viem. The headroom is for GSAP, Motion and Lenis, which arrive in the first load with the motion system (#40). Re-measure then and tighten.
- **3D: 280 kB.** react-three-fiber uses the whole of three, so it does not tree-shake. The board scene (#39) measures 247.7 kB, nearly all of it three and react-three-fiber: the scene's own code is about 5 kB. It uses no drei (its glyphs are drawn on a 2D canvas instead of with drei's `Text`). drei is installed but not imported: add its helpers one at a time and watch this number.

The budgets live in [`frontend/perf-budget.json`](../../frontend/perf-budget.json).

## How it is enforced

`npm run build` and `npm run build:local` end with `node scripts/check-bundle.mjs`. CI runs `build:local`, so a pull request that breaks the budget fails the Frontend job.

The check fails when:
1. the first-load JavaScript is over its budget,
2. any module from `three` or `@react-three` is in a chunk the first load needs,
3. the lazy 3D chunks are over their budget,
4. there is no 3D chunk at all (so the other checks would prove nothing), or
5. the check can't trust its input: the chunk report is missing, malformed, or names different files from the ones in `dist/`.

"First load" means the entry chunk, every script or `modulepreload` link in the built `index.html`, and everything those import statically.

The check reads a chunk report that the build writes to `frontend/node_modules/.tmp/bundle-report.json` (a small plugin in `vite.config.ts`). The report stays out of `dist/`, and each build deletes the previous one before it starts. Vite's own chunk-size warning is raised to 1000 kB so it doesn't compete with this check.

## The rules the code follows

- **One door to the 3D.** Only files reached through `src/scene/loadScene.ts` may import `three` or `@react-three/*`. `SceneMount` loads them with `React.lazy`.
- **The DOM board is the still and the loader.** The board is complete in HTML and CSS (`components/board`). The scene is laid over its face and draws the same tiles (every element with `data-tile`); only once it has drawn does the board get the class `sceneLive`, which makes the DOM tiles unseen. They keep their layout, focus and clicks.
- **The scene pauses off screen.** Nothing is drawn while the slot is scrolled out of view.
- **The still never downloads the 3D.** With reduced motion on, with forced colours, or without WebGL, `SceneMount` renders nothing and the chunk is never requested.
- **Failure shows the still.** If the chunk fails to download, the scene throws, its shader doesn't compile, or the browser takes the WebGL context away, the scene is removed, `sceneLive` goes with it, and the game is unaffected. Each case is logged to the console once and remembered (`scene/sceneFailure.ts`), so a board mounted later doesn't try again. The still then stays until the page is reloaded.
- **One reduced-motion switch.** Every script-driven animation reads `useReducedMotion()` from `src/motion/`. CSS animations and transitions are stopped by `src/styles/reduced-motion.css`.
- **Quality tiers.** `useQualityTier()` returns `still`, `lite` or `full`:
  - `still`: reduced motion, forced colours, no WebGL, or WebGL only through a software renderer
  - `lite`: a touch screen, a viewport under 768 px, 4 GB of memory or less, or 4 cores or fewer
  - `full`: everything else

## Not covered yet

- The 60 fps target has only a rough figure from one machine (above). It has not been measured on a phone or a low-powered laptop.
- Each frame the scene reads the rectangle and computed style of every tile (13 elements). Cheap while the layout is clean; not profiled.
- The 3D path has no automated test in a real browser; unit tests replace the scene with a stand-in.
