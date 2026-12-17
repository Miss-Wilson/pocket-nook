// Room state: occupancy, placement rules, rotation and harmony scoring.
// Pure logic, no drawing.
import { HarmonyRule, ItemDef, item, Anchor, RoomPalette } from './config';

export type WallSide = 'L' | 'R';

export interface Placed {
  uid: number;
  def: ItemDef;
  rot: number; // 0..3, 90 degree steps
  x: number;
  y: number;
  wall?: WallSide;
  u: number;
  v: number;
  parent?: Placed;
  cx: number;
  cy: number;
  dropT?: number; // time of last drop, for bounce animation
  rotateHint?: boolean;
  anchor?: boolean; // pre-placed, not movable in scripted rooms
}

let nextUid = 1;

export function newPlaced(def: ItemDef, rot = 0): Placed {
  return { uid: nextUid++, def, rot, x: 0, y: 0, u: 0, v: 0, cx: 0, cy: 0 };
}

/** Footprint width along x after rotation. */
export const fw = (def: ItemDef, rot: number) => (rot % 2 === 0 ? def.width : def.depth);
/** Footprint depth along y after rotation. */
export const fd = (def: ItemDef, rot: number) => (rot % 2 === 0 ? def.depth : def.width);

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export class Room {
  items: Placed[] = [];
  /** Optional themed shell colours (bonus and theme rooms). */
  palette?: RoomPalette;
  constructor(
    public size: number,
    public wallH: number,
    public theme: 'day' | 'night',
  ) {}

  floorItems() {
    return this.items.filter((p) => p.def.category === 'floor');
  }
  wallItems() {
    return this.items.filter((p) => p.def.category === 'wall');
  }
  children(p: Placed) {
    return this.items.filter((c) => c.parent === p);
  }
  holders() {
    return this.items.filter((p) => p.def.canHoldSurfaceItems && p.def.category === 'floor');
  }

  /** World-space rect of an item's floor footprint (surface items use their parent cell). */
  rectOf(p: Placed): Rect {
    if (p.def.category === 'surface' && p.parent) {
      const x = p.parent.x + p.cx;
      const y = p.parent.y + p.cy;
      return { x0: x, y0: y, x1: x + 1, y1: y + 1 };
    }
    if (p.def.category === 'wall') {
      // The floor strip directly in front of the wall item.
      if (p.wall === 'L') return { x0: 0, y0: p.u, x1: 1, y1: p.u + p.def.width };
      return { x0: p.u, y0: 0, x1: p.u + p.def.width, y1: 1 };
    }
    return { x0: p.x, y0: p.y, x1: p.x + fw(p.def, p.rot), y1: p.y + fd(p.def, p.rot) };
  }

  canPlaceFloor(def: ItemDef, rot: number, x: number, y: number, ignore?: Placed): boolean {
    const w = fw(def, rot);
    const d = fd(def, rot);
    if (x < 0 || y < 0 || x + w > this.size || y + d > this.size) return false;
    for (const o of this.floorItems()) {
      if (o === ignore || !!o.def.flat !== !!def.flat) continue; // rugs only collide with rugs
      const r = this.rectOf(o);
      if (x < r.x1 && x + w > r.x0 && y < r.y1 && y + d > r.y0) return false;
    }
    return true;
  }

  canPlaceWall(def: ItemDef, wall: WallSide, u: number, v: number, ignore?: Placed): boolean {
    if (u < 0 || v < 0 || u + def.width > this.size || v + def.depth > this.wallH) return false;
    for (const o of this.wallItems()) {
      if (o === ignore || o.wall !== wall) continue;
      if (
        u < o.u + o.def.width &&
        u + def.width > o.u &&
        v < o.v + o.def.depth &&
        v + def.depth > o.v
      )
        return false;
    }
    return true;
  }

  canPlaceSurface(parent: Placed, cx: number, cy: number, ignore?: Placed): boolean {
    if (!parent.def.canHoldSurfaceItems) return false;
    if (cx < 0 || cy < 0 || cx >= fw(parent.def, parent.rot) || cy >= fd(parent.def, parent.rot))
      return false;
    return !this.children(parent).some((c) => c !== ignore && c.cx === cx && c.cy === cy);
  }

  add(p: Placed) {
    if (!this.items.includes(p)) this.items.push(p);
  }

  remove(p: Placed) {
    this.items = this.items.filter((o) => o !== p && o.parent !== p);
  }

  /**
   * Rotate 90 degrees in place. Width/depth swap on the occupancy grid, and
   * surface children are carried to their rotated cell. Returns false if blocked.
   */
  rotate(p: Placed): boolean {
    if (p.def.category !== 'floor') return false;
    const nr = (p.rot + 1) % 4;
    if (!this.canPlaceFloor(p.def, nr, p.x, p.y, p)) return false;
    const oldW = fw(p.def, p.rot);
    for (const c of this.children(p)) {
      const ncx = c.cy;
      const ncy = oldW - 1 - c.cx;
      c.cx = ncx;
      c.cy = ncy;
    }
    p.rot = nr;
    return true;
  }

  /** Place a config anchor (also used by shop previews). */
  placeAnchor(a: Anchor, list: Placed[]): Placed {
    const def = item(a.itemId);
    const p = newPlaced(def, a.rot ?? 0);
    if (def.category === 'wall') {
      p.wall = a.wall ?? 'L';
      p.u = a.u ?? 0;
      p.v = a.v ?? 1;
    } else if (def.category === 'surface') {
      p.parent = list[a.parentIndex ?? 0];
      p.cx = a.cx ?? 0;
      p.cy = a.cy ?? 0;
    } else {
      p.x = a.x ?? 0;
      p.y = a.y ?? 0;
    }
    this.add(p);
    list.push(p);
    return p;
  }

  // ---------------- Harmony ----------------
  private matches(p: Placed, ref: string) {
    return ref.startsWith('tag:') ? p.def.harmonyTag === ref.slice(4) : p.def.id === ref;
  }

  private gap(a: Rect, b: Rect) {
    const gx = Math.max(0, a.x0 - b.x1, b.x0 - a.x1);
    const gy = Math.max(0, a.y0 - b.y1, b.y0 - a.y1);
    return Math.max(gx, gy);
  }

  private onRug(p: Placed) {
    const r = this.rectOf(p);
    const rugs = this.floorItems().filter((o) => o.def.flat);
    for (let x = r.x0; x < r.x1; x++)
      for (let y = r.y0; y < r.y1; y++) {
        if (
          !rugs.some((g) => {
            const q = this.rectOf(g);
            return x >= q.x0 && x < q.x1 && y >= q.y0 && y < q.y1;
          })
        )
          return false;
      }
    return rugs.length > 0;
  }

  /** Returns the items that satisfy a rule (empty array = unmet). */
  ruleMet(rule: HarmonyRule): Placed[] {
    const as = this.items.filter((p) => this.matches(p, rule.a));
    const bs = rule.b ? this.items.filter((p) => this.matches(p, rule.b!)) : [];
    for (const a of as) {
      switch (rule.type) {
        case 'near':
          for (const b of bs)
            if (a !== b && this.gap(this.rectOf(a), this.rectOf(b)) <= (rule.dist ?? 1) - 1)
              return [a, b];
          break;
        case 'on':
          if (a.parent && this.matches(a.parent, rule.b!)) return [a, a.parent];
          break;
        case 'onRug':
          if (!a.def.flat && a.def.category === 'floor' && this.onRug(a)) return [a];
          break;
        case 'wallAbove':
          if (a.def.category !== 'wall') break;
          for (const b of bs) {
            if (b.def.category !== 'floor') continue;
            const r = this.rectOf(b);
            if (a.wall === 'L' && r.x0 === 0 && r.y0 < a.u + a.def.width && r.y1 > a.u)
              return [a, b];
            if (a.wall === 'R' && r.y0 === 0 && r.x0 < a.u + a.def.width && r.x1 > a.u)
              return [a, b];
          }
          break;
      }
    }
    return [];
  }

  serialize() {
    return this.items.map((p) => ({
      itemId: p.def.id,
      x: p.x,
      y: p.y,
      rot: p.rot,
      wall: p.wall,
      u: p.u,
      v: p.v,
      parentIndex: p.parent ? this.items.indexOf(p.parent) : undefined,
      cx: p.cx,
      cy: p.cy,
    }));
  }

  load(list: Anchor[]) {
    this.items = [];
    const placed: Placed[] = [];
    // Parents are always earlier in the list; surface items reference by index.
    for (const a of list) {
      try {
        this.placeAnchor(a, placed);
      } catch {
        placed.push(undefined as unknown as Placed); // unknown item: keep indexes aligned
      }
    }
    this.items = this.items.filter((p) => p.def.category !== 'surface' || !!p.parent);
  }
}
