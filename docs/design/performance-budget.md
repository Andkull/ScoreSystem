# Performance budget (#38)

The redesign adds a real-time 3D scene and three animation libraries. This is what they are allowed to cost, and how it is checked.

## The numbers

| What | Budget | Measured (2026-12-06) | Checked |
|---|---|---|---|
| JavaScript a first visit downloads | 250 kB gzip | 180.3 kB | Every build |
| 3D code in that first download | none | none | Every build |
| The lazy 3D chunks | 280 kB gzip | 241.9 kB | Every build |
| Frame rate with the scene running | 60 fps on a normal laptop | not measured yet | In a browser, in #31 |

Sizes are gzip, in kB of 1000 bytes. The check compresses with Node's default gzip level, so its figures run about 1% under the ones Vite prints.

- **First load: 250 kB.** Before the redesign it was 181 kB, most of it viem. The headroom is for GSAP, Motion and Lenis, which arrive in the first load with the motion system (#40). Re-measure then and tighten.
- **3D: 280 kB.** react-three-fiber uses the whole of three, so it does not tree-shake. The placeholder scene measures 241.9 kB; the budget leaves about 15% for the real board (#39). drei is installed but not imported yet: add its helpers one at a time and watch this number.

The budgets live in [`frontend/perf-budget.json`](../../frontend/perf-budget.json).

## How it is enforced

`npm run build` and `npm run build:local` end with `node scripts/check-bundle.mjs`. CI runs `build:local`, so a pull request that breaks the budget fails the Frontend job.

The check fails when:
1. the first-load JavaScript is over its budget,
2. any module from `three` or `@react-three` is in a chunk the first load needs,
3. the lazy 3D chunks are over their budget, or
4. there is no 3D chunk at all (so the other checks would prove nothing).

It reads a chunk report that the build writes to `frontend/node_modules/.tmp/bundle-report.json` (a small plugin in `vite.config.ts`). The report stays out of `dist/`.

## The rules the code follows

- **One door to the 3D.** Only files reached through `src/scene/loadScene.ts` may import `three` or `@react-three/*`. `SceneMount` loads them with `React.lazy`.
- **The still never downloads the 3D.** With reduced motion on, or without WebGL, `SceneMount` shows the still and the chunk is never requested.
- **Failure shows the still.** If the chunk fails to download, the scene throws, or the browser takes the WebGL context away, the still takes its place and the game is unaffected.
- **One reduced-motion switch.** Every script-driven animation reads `useReducedMotion()` from `src/motion/`. CSS animations and transitions are stopped by the media rule at the end of `App.css`.
- **Quality tiers.** `useQualityTier()` returns `still`, `lite` or `full`:
  - `still`: reduced motion, or no WebGL
  - `lite`: a touch screen, a viewport under 768 px, 4 GB of memory or less, or 4 cores or fewer
  - `full`: everything else

## Not covered yet

- The 60 fps target has not been measured. It needs a browser and is part of #31.
- The 3D path has no automated test in a real browser; unit tests replace the scene with a stand-in.
