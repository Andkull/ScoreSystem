# Design references

Inspiration only. Do not copy assets, logos, illustrations, copy text or branding.
Take the *qualities* listed here and make them ScoreSystem's own.

## 1. Apechain (primary direction)

- Live site: open it from the "Visit Site" button on the award page
- Award page: https://www.awwwards.com/sites/apechain
- Awwwards Site of the Day, Jun 6 2026 (7.25/10) + Developer Award, by makemepulse.
- Tags: colorful, 3D, interaction design, WebGL, experimental. Built with Next.js.
- Screenshots in this folder (captured from the live site at 1440x900):
  - `apechain-1-loader.jpg`: intro loader. Full-screen electric blue, the logo shape drawn as
    concentric glowing contour lines that ripple outward (topographic effect), then zooms in.
  - `apechain-2-hero.jpg`: hero. Tilted, perspective-warped 3D card carousel of featured apps over
    animated contour-line background that shifts color per slide; huge condensed uppercase title,
    small "HOT / category" badges, pill CTA, thumbnail strip + round arrow controls.
  - `apechain-3-spotlight.jpg`: "Spotlight" section. Light pale-blue canvas, giant condensed
    headline, boxed two-part label, floating tilted cards (one with neon glow) drifting on scroll.
    Copy is about rounds, rankings and prizes, very close to ScoreSystem's game loop.
  - `apechain-4-app-cards.jpg`: app grid. Dark media cards with category chips, big condensed
    titles, mixed card sizes (bento), "See all" link.
  - `apechain-5-footer.jpg`: footer. Back to electric blue, enormous full-width wordmark with app
    imagery peeking up behind it, simple mono-style link columns.
- Visual system observed: condensed heavy uppercase display font + monospace small caps for
  labels; electric blue + pale blue + black; tilted/skewed panels; everything moves on scroll.

Why it fits: it turns blockchain into a playful "cultural playground" with gamification,
which is what ScoreSystem is: a daily on-chain guessing game with points, streaks and a reward.

What to take:
- **One bold signature color** carrying the whole brand (Apechain uses a single saturated
  electric blue). Pick ScoreSystem's own single hero color; everything else neutral.
- **Playful, confident tone**: Web3 that feels like a game, not a finance dashboard.
- **Big hero header** with motion: the daily guess should be the hero, not a form.
- **Spotlight / "all apps" style cards**: use for points, streak, leaderboard, reward.
- **Playful footer**: small delight at the bottom instead of a dead link list.
- Motion and interaction carry the whole experience (see "Motion bar" below).

What NOT to take:
- Their ape/brand imagery, mascots, wordmark, exact blue, or layouts one-to-one.
- Anything that makes the core flow wait: connect wallet -> guess -> result must still feel instant.
  The 3D/motion runs around the flow, never in front of it.

## Motion bar (required, not optional)

The owner explicitly wants this to be **advanced, alive and full of moving parts. Not boring, not static.**
A plain card layout with fades is a fail. Aim for Awwwards Site-of-the-Day level.

Expected ingredients (pick and combine, React + Vite friendly):
- **A real-time 3D / WebGL hero** (e.g. react-three-fiber + drei, or custom shaders):
  an interactive scene that reacts to the mouse/scroll and to game state
  (idle, guessing, won, lost, streak level).
- **Choreographed animation** with GSAP (+ ScrollTrigger) and/or Motion (framer-motion):
  staggered entrances, scroll-driven sections, smooth scrolling (e.g. Lenis).
- **The guess itself is an event**: picking 1-3 has anticipation (build-up, suspense while the
  transaction confirms) and a big payoff (burst/particles/confetti on a win, a different,
  clear reaction on a loss).
- **Living numbers**: points and streak count up/roll like an odometer; leaderboard rows animate
  when positions change.
- **Micro-interactions everywhere**: magnetic/hover-reactive buttons, cursor effects,
  animated wallet-connect "boot up", page/section transitions.
- **Reward claim at 50 points** feels like unlocking a prize (reveal animation).
- Optional: subtle sound design with a mute toggle.

Guardrails (keep it pro, not sloppy):
- 60 fps on a normal laptop; lazy-load the 3D, show a designed loader, keep the bundle split.
- Respect `prefers-reduced-motion` with a still-beautiful reduced version.
- Keyboard usable, good contrast, works on mobile (lighter scene there).

## Moments that matter most in ScoreSystem
1. Connecting the wallet (should feel like "starting the game").
2. Making today's guess (1-3) and seeing the result.
3. Streak / points going up.
4. Claiming the reward at 50 points.
5. Transfers and admin: calmer, trustworthy styling.
