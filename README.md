# Pocket Nook

A cozy 2.5D isometric room decorator and spatial puzzle for RUN.world.
Vite + TypeScript, no framework, no image assets: every item, room and sound is drawn or synthesized in code.

## Run, build, deploy

    npm install
    npm run dev          # http://localhost:5173
    npm run build        # type-check (tsc) + production build into dist/
    rundot deploy        # upload dist/ to RUN.world (after `rundot login`)

URL flags:

- `?reset`: dev server only, wipes your save. Vite hot reloads keep it in the URL, so go back to `/` after using it.
- `?devshop`: shows the Shop from the very first session. This flag also works in the live build.

In dev only, `window.__nook` exposes game state and helpers for testing, including `applyPurchase(bundleId)` for a test purchase that doesn't spend RUN Bits.
None of it ships in `dist/`.

## Folder map

| Path                         | What it holds                                                                                                                                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `index.html`                 | Static DOM shell: canvases, dock, tray, modal and toast containers                                                                                                                                           |
| `src/main.ts`                | Game flow and UI: room modes (welcome, daily, bonus, theme, loft, remix), drag & drop, tray, modals (Shop, Scrapbook, Stamp Card, Bonus Nooks), Golden Hour, purchases (`iap.spendCurrency`), boot           |
| `src/config.ts`              | Types for the JSON data, `PALETTE` colours, `seededRng`, the seeded daily generator `buildDailyRoom`                                                                                                         |
| `src/room.ts`                | `Room` model: occupancy, placement checks, rotation, harmony-rule evaluation, save/load of layouts                                                                                                           |
| `src/iso.ts`                 | `View`: world ↔ screen projection and fitting the room to the canvas                                                                                                                                         |
| `src/render.ts`              | Canvas drawing: room shell, depth sorting, lighting, item thumbnails, room previews, animated pets, seasonal accents                                                                                         |
| `src/wakelock.ts`            | Screen Wake Lock while in a room (always with ambience on, otherwise until 2 min after the last touch); re-acquired when the tab is visible again                                                            |
| `src/polaroid.ts`            | Polaroid frames and filters: draws the styled card (and the JPEG used for sharing) from a snapshot                                                                                                           |
| `src/gallery.ts`             | Community Picks: 3 seeded layouts of today's daily room, built offline                                                                                                                                       |
| `src/shapes.ts`              | Procedural drawing for each `shape` named in `items.json`                                                                                                                                                    |
| `src/audio.ts`               | Web Audio: sound effects, completion chord, ambience modes                                                                                                                                                   |
| `src/retention.ts`           | Daily parcel reminders (`notifications`) and Polaroid sharing (styled image via `social.shareFileAsync`, then `shareLinkAsync`, then web share / clipboard)                                                  |
| `src/storage.ts`             | Save data via `RundotGameAPI.appStorage` (keys `progress`, `sandboxLayout` = Main Loft, `loftFloor_<id>` = other Loft floors, `scrapbookSnapshots`; max 30 Polaroids, each with optional `frame` / `filter`) |
| `src/style.css`              | All UI styling, including mobile-landscape compaction (`max-height: 500px / 430px`)                                                                                                                          |
| `src/data/items.json`        | Every item definition                                                                                                                                                                                        |
| `src/data/rooms.json`        | Every room, the daily pools, stamp rewards and Shop bundles                                                                                                                                                  |
| `public/thumbnail.jpg`       | Store thumbnail (copied to `dist/`)                                                                                                                                                                          |
| `public/cdn-assets/`         | Large assets uploaded to the CDN on deploy (currently none)                                                                                                                                                  |
| `game.config.prod.json`      | RUN.world game id, landscape orientation, `maxDpr`                                                                                                                                                           |
| `rundot/textGen.config.json` | AI text service policy: `{"disabled": true}`, because the game makes no AI calls                                                                                                                             |
| `rundot/cli_hooks.json`      | CLI pre-command hook (prints the SDK version)                                                                                                                                                                |

`react`, `react-dom` and `firebase` in `package.json` are not used by the game code, but the RUN.world SDK loads them internally. Keep them.

## `items.json` schema

`{ "items": ItemDef[] }`. Types are in `src/config.ts`.

| Field                             | Meaning                                                                                                                                                                                     |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                              | Unique, `snake_case`. Referenced by rooms, bundles and rules                                                                                                                                |
| `name`                            | Shown in the tray and shop                                                                                                                                                                  |
| `category`                        | `floor`, `wall` or `surface` (sits on a floor item that holds things)                                                                                                                       |
| `width`, `depth`                  | Floor: footprint along x and y at `rot` 0. Wall: cells along the wall and cells tall                                                                                                        |
| `canHoldSurfaceItems`             | Holders accept surface items, one per footprint cell                                                                                                                                        |
| `surfaceHeight`                   | Needed on holders: height (in z units) where surface items sit                                                                                                                              |
| `harmonyTag`                      | Group name used by `tag:` rules (`seat`, `table`, `plant`, `light`, `tea`, `art`, `rug`, `window`, …)                                                                                       |
| `isPremium`                       | `true` only for items sold in a Shop bundle                                                                                                                                                 |
| `colorVariant`                    | A key of `PALETTE` in `config.ts`. A recolour is a new item with the same `shape` and a different `colorVariant` (no new art)                                                               |
| `sound`                           | `wood`, `ceramic`, `leaf` or `soft` (placement sound)                                                                                                                                       |
| `shape`                           | Drawing function name in `shapes.ts`                                                                                                                                                        |
| `flat`                            | Rugs: drawn under everything and only collide with other rugs                                                                                                                               |
| `shape: "cat" / "tabby" / "bird"` | Animated pets, drawn in `render.ts` (`drawSpecial`) with a round `PET_BOX` depth box. `ginger_tabby` (floor) curls up and breathes in Golden Hour; `perched_bird` (surface) bobs and blinks |
| `heirloom`                        | Stamp-card reward items                                                                                                                                                                     |

## `rooms.json` schema

Top-level keys: `welcome`, `daily`, `loft`, `bonus`, `stampRewards`, `bundles`.

**RoomConfig** (`welcome`, each `bonus[]`, each `bundles[].room`):

- `id`, `name`, `size` (floor is `size × size`, normally 8), `wallHeight` (normally 4), `theme` (`day`/`night`).
- `palette?`: `{wallL, wallR, wainscot, trim, floor, golden?, goldenK?}`. Hex colours; `golden` is an `"r,g,b"` Golden Hour tint.
- `anchors`: pre-placed, locked items. Floor `{itemId, x, y, rot}`, wall `{itemId, wall: "L"|"R", u, v}`, surface `{itemId, parentIndex, cx, cy}` (`parentIndex` points at an earlier anchor).
- `items`: what the parcel unpacks into the tray: `{itemId, hintText?, spawnRot?, revealHint?}`.
- `harmony`: up to 3 rules. Each is `{type, a, b?, dist?, text}`, where `a` and `b` are an item id or `tag:<harmonyTag>`.
  - `near`: footprints of `a` and `b` within `dist` (1 = touching).
  - `on`: `a` sits on a holder matching `b`.
  - `onRug`: `a` stands on a rug.
  - `wallAbove`: wall item `a` hangs above floor item `b`.
- `preview?`: a finished layout used for shelf and shop cards.
- `seasonalEffect?`: `none` (default), `autumn_leaves`, `fairy_lights` or `rainy_window`. Ambient particles behind the room, details on the window glass, and for fairy lights a garland along the walls. Used by both Bonus Nooks and three theme rooms.
- `scripted` (welcome only), `blurb` (bonus rooms).

**Bundle** (`bundles[]`):

- Fields: `{id: "bundle_*", label, name, blurb, price, theme, items, heroes?, preview, room}`.
- `price` is in RUN Bits and is passed straight to `iap.spendCurrency(id, price)`. Every `items[]` entry must be `isPremium: true` and belong to exactly one bundle. `heroes` ⊆ `items`. `room.id` is `theme_*`.
- Current packs: Rainy Tokyo Café 150, Forest Cabin 120, Starlight Observatory 160, Sunlit Greenhouse 140.

**Other keys:**

- `stampRewards`: `[{at, itemId}]`, the heirloom earned after `at` completed rooms.
- `loft`: the free-play sandbox room (no items or rules; it uses every unlocked item).
  - `loft.floors`: `[{id, name, icon, theme?, palettes?: {day, night}, seasonalEffect?}]`. The first must be `main` (saved under `sandboxLayout`, unchanged from v1.1); others save to `loftFloor_<id>`. Every owned item can go on any floor.

> **Rule:** completing a room unlocks every item used in it. So never put a premium item in `welcome`, `bonus` or the `daily` pools, or players would get paid items for free.

## Seeded daily generator (`buildDailyRoom(date)` in `config.ts`)

Every player gets the same room on the same date (`todayKey()`, local `YYYY-MM-DD`).

- **Rotations by date** (`rotate()`): one fixed shuffle of a list, stepped one entry per day since the epoch. An entry only returns after the whole list has played, so two days in a row never match.
  - `daily.names` (30): a name repeats every 30 days exactly.
  - `daily.palettes` (7, each with `day` and `night`): wall and floor colours.
  - `daily.rugs` (6): the anchored rug.
- **Seeded picks** (`seededRng('pocket-nook-' + date)`, mulberry32):
  - 8–12 items: 2 `seats`, 2 `holders`, then 2–3 `surface` items (never more than the holders' cells), 1–2 `wall` items, the cat on 60% of days, and `extras` to fill.
  - Theme: night on 35% of days.
  - Anchors: the rug position and the window wall and spot.
  - 3 rules, chosen only from `ruleTemplates` whose `a`/`b` are present in the room.
- **Changing it:**
  - Appending to a list changes the rotation order for every date. Today's live room changes on the next deploy, but saves and Polaroids are kept.
  - Adding to the pick pools changes the seeded picks the same way.
  - Keep pools free (non-premium).
- **Uses:** the "Tomorrow's Parcel" teaser calls `buildDailyRoom(tomorrow).name`, so it always matches. Remixing an old daily Polaroid rebuilds that date's room but keeps the name printed on the photo.

## Audio engine (`audio.ts`)

- **One AudioContext:** created lazily. Every user gesture calls `resume()`, which phones require.
- **Sound effects:** short synthesized one-shots (pickup, place by `sound` kind, rotate, harmony chime, completion chord) going to the SFX bus.
- **Ambience:** one `AmbController` at a time, cycling `off → rain → lofi → musicbox` (`AMBIENCE_ORDER`), with levels in `AMB_LEVEL`.
  - Rain: filtered noise, band-limited to 800–3500 Hz.
  - Lo-fi and Music Box: notes come from a lookahead scheduler (`runScheduler`). It ticks every 50 ms, schedules 0.3 s ahead on `ctx.currentTime`, and skips missed steps after a stall instead of bursting.
  - Every source goes through `track()` and every effect node into `nodes`, so `stopAmbience` can fade out and disconnect everything. Envelopes (`env()`) ramp from and to near-zero to avoid clicks.
- **Screen off / tab hidden / host pause** (`pause()` / `resume()`, also wired to SDK `lifecycles.onPause` / `onResume`): fade out, then suspend the context. On return (visible, or the next tap), the ambience is rebuilt once from scratch while the output is still faded down (`needsRestart`), so loops never stack.
- **Media hints** (`mediaHints()`, feature-detected): `navigator.audioSession.type` is `playback` while an ambience plays and `ambient` when off (iOS 16.4+); `navigator.mediaSession` shows "Pocket Nook Ambience" with play/pause routed to the same `chooseAmbience` as the dock button.
  - To add a mode: extend `Ambience`, `AMBIENCE_ORDER`, `AMBIENCE_INFO`, `AMB_LEVEL`, and `AMBIENCE_TOAST` in `main.ts`, then use the same scheduler, `track()` and `nodes` pattern.

## Isometric invariants (read before editing `room.ts`, `render.ts`, `iso.ts`)

1. **Projection.** World `(x, y, z)` → screen `ox + (x − y)·tw/2`, `oy + (x + y)·th/2 − z·zs`, with `th = tw/2` and `zs = 0.56·tw`.
   - Left wall is the plane `x = 0`, right wall is `y = 0`.
   - `toPlane` and `toWall` are the exact inverses. Change all three together.
2. **Width/depth swap on rotate.** Always read footprints through `fw(def, rot)` and `fd(def, rot)`, never `def.width`/`def.depth` directly. Odd rotations swap them.
   - `Room.rotate` checks the new footprint first, then remaps surface children `(cx, cy) → (cy, oldW − 1 − cx)` so they stay on their holder.
   - Wall items do not rotate.
3. **Depth sorting: separating axis, not just `x + y`.** Floor items are drawn in painter's order by `depthSort`.
   - `behind(q, p)` is true when q's box ends before p's on the x axis, else on the y axis, else on z. That is a separating-axis test on the 3D boxes.
   - `x + y` is only the starting order and the tie/cycle fallback.
   - This is what stops a 2×1 sofa poking through the chair in front of it. Do not replace it with a plain `x + y` sort.
4. **Draw layers, in order:** shell and walls → wall items → rugs (`flat`, sorted by `x + y`) → depth-sorted floor items.
   - Each holder's surface items (surfaceLayer 1) are drawn right after the holder (surfaceLayer 0), at `z = surfaceHeight`, sorted by `cx + cy`.
   - Surface items are never sorted on their own.
5. **Collision.**
   - Floor: footprint rectangles inside `0..size`. Rugs only collide with rugs, and furniture only with furniture.
   - Wall: `u + width ≤ size`, `v + depth ≤ wallHeight`, no overlap on the same wall.
   - Surface: one item per holder cell.
6. **Touch drag offset.** On touch, the target cell is computed from `sy − TOUCH_LIFT` (64 px), so the item floats above the finger and stays visible.
   - Mouse uses the cursor point directly. Surface targets are tested on the plane at the holder's `surfaceHeight`.
   - Keep the lift when editing `updateDrag`/`computeTarget`, or items vanish under thumbs on phones.
7. **Data first.** The render loop never hard-codes items or rooms; everything comes from the JSON through `config.ts`.
   - New items need only an `items.json` entry, plus a `shapes.ts` function if the `shape` is new.

## v1.2 features (where to look)

- **Polaroid looks** (`polaroid.ts`): 4 frames × 4 filters, picked on the reveal card and in the Scrapbook viewer. Each choice is saved on its snapshot and baked into the shared image.
- **Loft floors**: the pill bar at the top-left of My Loft. Switching floors saves the open floor first (`saveOpenFloor`).
- **Community Picks** (`gallery.ts`): after today's daily nook is done, **See 3 Nooks** shows 3 seeded arrangements of the exact `buildDailyRoom` items.
  - The SDK's UGC API (beta) was not used: it needs a server-side config, shows author names, and can't be tested offline. The seeded picks always work, with no network.

## Pre-deploy checklist

- `npm run build` passes (tsc strict, no unused locals).
- Every id in `rooms.json` exists in `items.json`; bundle items are premium and in exactly one bundle; daily pools and bonus rooms use free items only.
- Every `seasonalEffect` is one of the four values; `loft.floors[0].id` is `main`.
- `npm run format:check` is clean.
