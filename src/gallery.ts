// "Community Picks": three seeded ways to arrange a room, built from its exact items.
// Pure logic (no drawing, no network): every player sees the same three picks on the same
// date, and the gallery works offline. Placement uses the Room checks, so picks are always
// valid layouts (no overlaps, surface items only on holders).
import { Anchor, ItemDef, RoomConfig, item, seededRng } from './config';
import { Placed, Rect, Room, fd, fw, newPlaced } from './room';

export interface CommunityPick {
  id: string;
  name: string;
  blurb: string;
  layout: Anchor[];
  stars: number;
}

type StyleId = 'window' | 'rug' | 'corners';
const STYLES: { id: StyleId; name: string; blurb: string }[] = [
  { id: 'window', name: 'Window Reader', blurb: 'Seats gathered in the window light' },
  { id: 'rug', name: 'Rug Circle', blurb: 'Everything cosied up around the rug' },
  { id: 'corners', name: 'Corner Hideaway', blurb: 'Tucked along the walls, with room to stretch' },
];
const TRIALS = 4;

const centre = (r: Rect): [number, number] => [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2];
const dist = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function metCount(room: Room, cfg: RoomConfig) {
  return cfg.harmony.reduce((n, r) => n + (room.ruleMet(r).length ? 1 : 0), 0);
}

/** Try `p` in the room, return how many more rules it satisfies, then take it out again. */
function ruleGain(room: Room, cfg: RoomConfig, p: Placed, base: number) {
  room.add(p);
  const n = metCount(room, cfg);
  room.items = room.items.filter((o) => o !== p);
  return n - base;
}

function build(cfg: RoomConfig, style: StyleId, rng: () => number): Room {
  const room = new Room(cfg.size, cfg.wallHeight, cfg.theme);
  room.palette = cfg.palette;
  room.load(cfg.anchors);
  const N = room.size;
  const win = room.wallItems().find((p) => p.def.harmonyTag === 'window');
  const rug = room.floorItems().find((p) => p.def.flat);
  const target: [number, number] | null =
    style === 'window' && win
      ? centre(room.rectOf(win))
      : style === 'rug' && rug
        ? centre(room.rectOf(rug))
        : null;
  const order: Record<ItemDef['category'], number> = { floor: 0, wall: 1, surface: 2 };
  const defs = cfg.items
    .map((i) => item(i.itemId))
    .sort(
      (a, b) =>
        order[a.category] - order[b.category] ||
        b.width * b.depth - a.width * a.depth ||
        rng() - 0.5,
    );
  for (const def of defs) {
    const base = metCount(room, cfg);
    let best: Placed | null = null;
    let bestScore = -Infinity;
    const consider = (p: Placed, styleScore: number) => {
      const s = ruleGain(room, cfg, p, base) * 6 + styleScore + rng() * 1.5;
      if (s > bestScore) {
        bestScore = s;
        best = p;
      }
    };
    if (def.category === 'floor') {
      const rots = def.width === def.depth ? [0] : [0, 1];
      for (const rot of rots)
        for (let x = 0; x < N; x++)
          for (let y = 0; y < N; y++) {
            if (!room.canPlaceFloor(def, rot, x, y)) continue;
            const p = newPlaced(def, rot);
            p.x = x;
            p.y = y;
            const w = fw(def, rot);
            const d = fd(def, rot);
            const c: [number, number] = [x + w / 2, y + d / 2];
            let st: number;
            if (style === 'corners') st = -Math.min(x, y) * 1.6 - (x + y) * 0.12;
            else st = target ? -dist(c, target) * 0.9 : -Math.min(x, y);
            // Keep the front edge clear so the room reads well.
            if (x + w >= N || y + d >= N) st -= 1.2;
            consider(p, st);
          }
    } else if (def.category === 'wall') {
      for (const wall of ['L', 'R'] as const)
        for (let u = 0; u + def.width <= N; u++)
          for (let v = 1; v + def.depth <= room.wallH; v++) {
            if (!room.canPlaceWall(def, wall, u, v)) continue;
            const p = newPlaced(def);
            p.wall = wall;
            p.u = u;
            p.v = v;
            let st = -Math.abs(v - 1.5) * 0.4;
            if (style === 'window' && win)
              st -= (win.wall === wall ? 0 : 2) + Math.abs(u - win.u) * 0.3;
            else if (style === 'corners') st -= Math.min(u, N - u - def.width) * 0.25;
            consider(p, st);
          }
    } else {
      for (const h of room.holders())
        for (let cx = 0; cx < fw(h.def, h.rot); cx++)
          for (let cy = 0; cy < fd(h.def, h.rot); cy++) {
            if (!room.canPlaceSurface(h, cx, cy)) continue;
            const p = newPlaced(def);
            p.parent = h;
            p.cx = cx;
            p.cy = cy;
            consider(p, 0);
          }
    }
    if (best) room.add(best);
  }
  return room;
}

/** Three distinct, valid arrangements of a room's items, the same for everyone on `date`. */
export function communityPicks(cfg: RoomConfig, date: string): CommunityPick[] {
  const seen = new Set<string>();
  return STYLES.map((st) => {
    let pick: { room: Room; stars: number; sig: string } | null = null;
    for (let t = 0; t < TRIALS; t++) {
      const room = build(cfg, st.id, seededRng(`pocket-nook-picks-${date}-${st.id}-${t}`));
      const stars = metCount(room, cfg);
      const sig = JSON.stringify(room.serialize());
      if (seen.has(sig)) continue;
      if (!pick || stars > pick.stars) pick = { room, stars, sig };
      if (stars === cfg.harmony.length) break;
    }
    if (!pick) {
      const room = build(cfg, st.id, seededRng(`pocket-nook-picks-${date}-${st.id}-x`));
      pick = { room, stars: metCount(room, cfg), sig: JSON.stringify(room.serialize()) };
    }
    seen.add(pick.sig);
    return {
      id: st.id,
      name: st.name,
      blurb: st.blurb,
      layout: pick.room.serialize() as Anchor[],
      stars: pick.stars,
    };
  });
}
