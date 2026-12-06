# Design directions for the v2.3 redesign (#23)

Three directions were put to the owner. Each one is a different idea of what the daily guess *is*, not a colour swap. References are the five screenshots and `notes.md` in [`references/`](references/); nothing here reuses Apechain's assets, blue, wordmark or layouts.

**Status:** decided on 2026-12-06. The owner chose **C, The Board**, with the fonts committed to the repo as `woff2` files (no font packages). Directions A and B are kept below as the options considered.

## What every direction has to carry

### The real game states

The guess is two transactions (lock in, then reveal), so the scene and the layout need a look for each of these, not only "idle, won, lost":

| State | What the player sees today |
|---|---|
| Not connected | Config is readable, nothing personal |
| Connected, not registered | Register is the one action |
| Ready | Pick 1, 2 or 3 |
| Lock-in sending | First transaction pending |
| Locked in, reveal open | Guess saved in this browser; a countdown of blocks left |
| Reveal sending | Second transaction pending: the suspense |
| Won / lost | Result read from the receipt; a win adds points and 1 to the streak, a loss holds the streak |
| Reveal window expired | Counts as a loss |
| Secret missing or unreadable | Locked in from another browser, or site data blocked |
| Cooldown | Countdown to the next play |
| Streak level | Grows on wins, resets only after a gap of more than two cooldowns |
| Reward | Locked below 50 points, claimable at 50, claimed once |
| Wrong network / chain unreachable | Sending is paused |

### Rules that don't change with the direction

- **The flow never waits on motion.** The result text and the transaction status appear the moment the receipt is read. The payoff animation plays around them for under a second, never disables a control, and is cut short by any click or key press.
- **Transfers and admin are the calm zone.** No 3D behind them, no magnetic buttons, neutral surfaces, the signature colour only on the primary button. Addresses and amounts in the mono face.
- **Win and loss never rely on colour alone.** Each has its own word, icon and motion shape.
- **Reduced motion** gets a composed still of the same scene per state, with cross-fades of 150 ms or less. Numbers change without rolling.
- **Sound** is off until the player turns it on.
- **The 3D is procedural** (no downloaded models or textures), lives in its own lazy chunk, and the page is fully usable before it arrives.

### Libraries and fonts

- Motion stack: already approved on 2026-12-05 (three + react-three-fiber/drei, GSAP + ScrollTrigger, Motion, Lenis; 3D lazy-loaded). Setup is #38.
- Every typeface below is under the SIL Open Font License (checked in the `ofl/` folder of `google/fonts`). They would be self-hosted as `woff2` files in the repo, which adds no package. Using `@fontsource` packages instead would be a new dependency and needs approval.
- Contrast ratios below are computed (WCAG 2.x), not estimated.

---

## A. The Draw

**Idea:** the daily guess is a lottery draw. Three numbered balls tumble in a clear drum; you call one.

**Signature colour:** draw yellow `#FFD21F`, with black `#0A0A0A` and a cool paper grey `#F2F3F5`.
- Black on yellow: 13.66:1. Yellow is a surface colour only. It is never text or a thin line on a light background (1.31:1 on the paper grey).

**Type:** Archivo (one variable family with a width axis: extra-condensed black for display, normal width for body) with DM Mono for labels, addresses and numbers.

**3D scene:** a transparent drum with three large numbered balls and a cloud of small blank ones, lit flat like a product shot on a yellow sweep. Instanced spheres on scripted orbits with noise, so no physics engine.

| State | Scene |
|---|---|
| Not connected | Drum still, balls resting; the cursor nudges them |
| Ready | Drum turning slowly; the three numbered balls drift to the front |
| Lock-in sending | Your ball is drawn into a tube at the top |
| Locked in | Ball sits sealed in the tube; a ring around it drains with the blocks left |
| Reveal sending | Drum spins fast, balls blur |
| Won | The drum drops the winning ball beside yours; they match; small balls burst outward |
| Lost | A different ball drops; yours rolls back into the drum |
| Expired / secret missing | Tube opens empty; the ball returns without a draw |
| Cooldown | Drum covered by a dust sheet printed with the countdown |
| Streak | One more yellow ball in the drum per streak level |

**The five moments**
1. *Connect:* the drum lights up and starts turning: "the machine is on".
2. *Guess and result:* above. The result line prints under the drum like a ticket receipt as soon as it is known.
3. *Points and streak:* odometer digits on a ticket-stub card; the streak is a row of punched holes.
4. *Reward at 50:* a ticket prints out of the page edge with a perforated tear; tearing it claims the T-shirt.
5. *Transfers and admin:* plain "counter slip" forms on paper grey.

**Layout**
```
+--------------------------------------------------+
| SCORESYSTEM          anvil - 0x12..ab   [wallet] |
|                                                  |
|   TODAY'S        ( drum with balls )             |
|   DRAW                                           |
|   [ 1 ] [ 2 ] [ 3 ]        [ Lock in guess ]     |
+--------------------------------------------------+
| ticket: points | streak holes | reward ticket    |
| leaderboard (tall)  | activity | send points     |
+--------------------------------------------------+
```

**Mobile:** drum cropped to its top half, 12 balls instead of ~60, no refraction. **Reduced motion:** a still drum; the chosen ball simply appears in the tube, then beside the drawn ball.

**From the references:** single saturated colour carrying the brand (loader, footer), bento cards with chips (app cards), giant wordmark footer with objects peeking up behind it (footer; here the balls).

**Risk:** yellow limits where the colour can be used, and a believable glass drum is the most expensive of the three scenes.

---

## B. Three Peaks

**Idea:** the page is a living contour map with three summits, one per number. You plant your flag on one.

**Signature colour:** signal pink `#FF2E7E`, with black `#0A0A0A` and a pale pink canvas `#FBEEF3`.
- Black on pink: 5.60:1 (buttons use black text). White on pink is 3.53:1, so large display type only.
- For pink text on the canvas, a deeper `#C4004F` gives 5.38:1.

**Type:** Sofia Sans Extra Condensed (black, uppercase display) with Sofia Sans for body and Martian Mono for labels.

**3D scene:** one full-screen fragment shader drawing contour lines over a height field with three peaks. No geometry at all, which makes it the lightest scene and the easiest to scale down.

| State | Scene |
|---|---|
| Not connected | Flat, slow-drifting lines; the cursor raises a small hill |
| Ready | Three peaks rise, numbered at the summit |
| Lock-in sending | Lines tighten around your peak |
| Locked in | A flag on your peak; rings pulse outward once per block left |
| Reveal sending | The whole map shivers; lines speed up |
| Won | Your peak erupts in rippling rings that wash the page pink |
| Lost | The winning peak rises, yours sinks back to a plain |
| Expired / secret missing | Flag fades; the map flattens |
| Cooldown | Calm low terrain; a slow "tide" line marks the time left |
| Streak | Each level adds contour density and height to the whole range |

**The five moments**
1. *Connect:* lines ripple out from the wallet button and the peaks rise.
2. *Guess and result:* above; the result is set in huge condensed type across the map.
3. *Points and streak:* odometer numbers on floating tilted cards; streak drawn as an elevation profile.
4. *Reward at 50:* the rings converge into a T-shirt outline, then it fills solid.
5. *Transfers and admin:* white panels on the pale canvas, map hidden behind them.

**Layout**
```
+--------------------------------------------------+
| SCORESYSTEM                           [wallet]   |
|  ~ ~ ~ contour map, full bleed ~ ~ ~             |
|      /1\         /2\         /3\                 |
|  PICK YOUR PEAK            [ Lock in guess ]     |
+--------------------------------------------------+
| tilted cards drift on scroll: points, streak,    |
| leaderboard, reward                              |
+--------------------------------------------------+
```

**Mobile:** same shader at half resolution and fewer lines. **Reduced motion:** a static contour print per state.

**From the references:** contour ripple (loader, hero background), pale tinted canvas with floating tilted cards (spotlight).

**Risk:** this is the closest to Apechain's own look. Even with a different colour and subject, a jury that knows the reference will see the borrowing.

---

## C. The Board

**Idea:** ScoreSystem is a scoreboard, so the hero *is* one: a wall of mechanical split-flap tiles that shows your guess, the result, your points and the leaderboard.

**Signature colour:** flap orange `#FF5A00`, with black `#0A0A0A` and a neutral light grey `#ECECEA`. The page is light; only the board itself is dark.
- Black on orange: 6.33:1 (buttons and winning tiles use black text). White on orange is 3.13:1, so display type only.
- For orange text on the grey, a deeper `#B83E00` gives 4.76:1.

**Type:** Big Shoulders (one variable family with an optical-size axis, drawn from Chicago's railway and stadium signage: heavy display cuts for headlines and flap tiles, text cuts for body) with JetBrains Mono for labels, addresses and block counts.

**3D scene:** a grid of instanced flap tiles hanging in space, slightly tilted, with real hinges and shadows. Flaps near the cursor flutter; the board leans a few degrees with the pointer and with scroll. Cheap to draw (one instanced mesh, one glyph atlas).

| State | Scene |
|---|---|
| Not connected | Board idles on "PLAY TODAY", a few flaps ticking over |
| Ready | Three oversized tiles flip out: 1, 2, 3 |
| Lock-in sending | Your tile flips to its blank back and a shutter closes over it |
| Locked in | Tile stays shuttered; a row of small tiles counts down the blocks left |
| Reveal sending | Every flap on the board spins: the suspense |
| Won | Flaps settle in a wave from your tile outward; the board lands on the number and your tile turns solid orange |
| Lost | Flaps settle on the drawn number; your tile flips back to grey |
| Expired / secret missing | Shutter lifts on a blank tile; the board spells out what happened |
| Cooldown | The board becomes a departure clock counting down to the next play |
| Streak | One orange tile lit per streak level along the board's top edge |

**The five moments**
1. *Connect:* the board powers up in a wave from left to right and spells your short address.
2. *Guess and result:* above. The plain result line appears under the board at once; the flaps catch up within about 600 ms.
3. *Points and streak:* the same flap digits, so numbers roll for a physical reason, not as an effect.
4. *Reward at 50:* the board flips, tile by tile, into a pixel T-shirt; the claim button is the tile underneath it.
5. *Transfers and admin:* flat printed "form" cards on grey with one orange button; the board is out of view.

**Layout**
```
+--------------------------------------------------+
| SCORESYSTEM          anvil - 0x12..ab   [wallet] |
| +----------------------------------------------+ |
| |  [P][L][A][Y]  [T][O][D][A][Y]    streak ooo | |
| |      [ 1 ]      [ 2 ]      [ 3 ]             | |
| +----------------------------------------------+ |
|   Pick a number            [ Lock in guess ]     |
+--------------------------------------------------+
| leaderboard = board rows that re-sort by flipping|
| points | streak | reward | send points           |
+--------------------------------------------------+
```

**Mobile:** a smaller grid (about 8 by 5 tiles), no shadows, tilt from scroll only. **Reduced motion:** the board is a beautiful still object; tiles change with a quick cross-fade.

**From the references:** huge condensed uppercase type (hero, footer), dark media cards with chips on a light page (app cards), one saturated colour (loader), a giant wordmark footer (footer; here spelled in flap tiles that scramble as you scroll to it).

**Risk:** the least like the reference, so it uses the contour-ripple loader idea least. The loader would be flaps resolving into the wordmark.

---

## Side by side

| | A. The Draw | B. Three Peaks | C. The Board |
|---|---|---|---|
| Says "daily guessing game" | Strong | Weak | Strong |
| Says "ScoreSystem" by name | Medium | Weak | Strongest |
| Own identity vs the reference | Good | Weakest | Best |
| Suspense during the reveal | Spinning drum | Shivering map | Spinning flaps |
| Living numbers and leaderboard | Added on | Added on | Built into the concept |
| 3D cost | Highest | Lowest | Low |
| Reduced-motion version | Fine | Fine | Best |

## Recommendation

**C, The Board.** It is the only direction where the product's name, the guess, the points, the streak and the leaderboard are all the same object, so the motion has a reason to exist. It is also cheap to render and still looks designed when motion is off.

If the contour look matters more than standing apart from the reference, B is the fallback. A is the most playful but the hardest to build well.
