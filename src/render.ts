// Canvas drawing for the diorama. Reads room state, never mutates it.
import { ItemDef, PALETTE, SeasonalEffect } from './config';
import { View } from './iso';
import { Room, Placed, fw, fd, WallSide } from './room';
import { floorParts, wallParts, Part, WallPart } from './shapes';

type RGB = [number, number, number];
const hexCache = new Map<string, RGB>();
function rgbOf(c: string): RGB {
  let v = hexCache.get(c);
  if (!v) {
    const h = c.replace('#', '');
    v = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    hexCache.set(c, v);
  }
  return v;
}
export function shade(c: string, f: number, a = 1): string {
  const [r, g, b] = rgbOf(c);
  const k = (x: number) => Math.round(f <= 1 ? x * f : x + (255 - x) * (f - 1));
  return `rgba(${k(r)},${k(g)},${k(b)},${a})`;
}

function darkHex(c: string, f: number): string {
  return (
    '#' +
    rgbOf(c)
      .map((x) =>
        Math.round(x * f)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

function lightHex(c: string, k: number): string {
  return (
    '#' +
    rgbOf(c)
      .map((x) =>
        Math.round(x + (255 - x) * k)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

/** Depth-sort box (radius, height) for the procedural pets, which have no box parts. */
const PET_BOX: Partial<Record<string, { r: number; h: number }>> = {
  cat: { r: 0.38, h: 0.4 },
  tabby: { r: 0.36, h: 0.62 },
  bird: { r: 0.16, h: 0.3 },
};

export const LEAF_COLS = ['#D9824B', '#E0B354', '#B85C38', '#C9773F', '#A9773A'];
const BULB_COLS = ['255,214,140', '255,170,150', '200,230,160', '190,210,255'];

/** A small autumn leaf (used on window glass and in the background). */
export function drawLeaf(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  angle: number,
  color: string,
  alpha = 1,
) {
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  c.globalAlpha *= alpha;
  c.beginPath();
  c.moveTo(-size, 0);
  c.quadraticCurveTo(0, -size * 0.7, size, 0);
  c.quadraticCurveTo(0, size * 0.7, -size, 0);
  c.fillStyle = color;
  c.fill();
  c.strokeStyle = 'rgba(110,60,30,0.45)';
  c.lineWidth = Math.max(0.5, size * 0.12);
  c.beginPath();
  c.moveTo(-size * 0.9, 0);
  c.lineTo(size * 0.8, 0);
  c.stroke();
  c.restore();
}

export interface Box3 {
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
}

/** True if box q must be painted before box p (q is behind/below p). */
function behind(q: Box3, p: Box3): boolean {
  const e = 1e-4;
  if (q.x1 <= p.x0 + e) return true;
  if (p.x1 <= q.x0 + e) return false;
  if (q.y1 <= p.y0 + e) return true;
  if (p.y1 <= q.y0 + e) return false;
  return q.z1 <= p.z0 + e;
}

/**
 * Painter's order: anything behind is drawn first. Ties and cycles fall back to
 * the iso depth key (gridX + gridY ascending).
 */
export function depthSort<T>(list: T[], box: (t: T) => Box3, key: (t: T) => number): T[] {
  const rest = list.map((t) => ({ t, b: box(t), k: key(t) }));
  rest.sort((a, b) => a.k - b.k);
  const out: T[] = [];
  while (rest.length) {
    let pick = rest.findIndex((p) => !rest.some((q) => q !== p && behind(q.b, p.b)));
    if (pick < 0) pick = 0;
    out.push(rest.splice(pick, 1)[0]!.t);
  }
  return out;
}

export interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface LightState {
  golden: number; // 0..1
  night: boolean;
  time: number; // seconds
  lampsOn: number; // 0..1 lamp glow intensity
  /** Golden Hour tint "r,g,b" and strength for themed rooms. */
  tint?: string;
  tintK?: number;
}

export class Renderer {
  view = new View();
  glows: { x: number; y: number; r: number; c: string }[] = [];
  bounds = new Map<number, Bounds>();
  light: LightState = { golden: 0, night: false, time: 0, lampsOn: 0 };
  /** The open room's ambient accent: drawn on window glass and as a fairy-light garland. */
  season: SeasonalEffect = 'none';

  constructor(public ctx: CanvasRenderingContext2D) {}

  // ---------------- primitives ----------------
  private poly(pts: [number, number][], fill: string, stroke?: string) {
    const c = this.ctx;
    c.beginPath();
    c.moveTo(pts[0]![0], pts[0]![1]);
    for (let i = 1; i < pts.length; i++) c.lineTo(pts[i]![0], pts[i]![1]);
    c.closePath();
    c.fillStyle = fill;
    c.fill();
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = Math.max(0.5, this.view.tw / 90);
      c.stroke();
    }
  }

  box(x: number, y: number, z: number, w: number, d: number, h: number, col: string, alpha = 1) {
    const v = this.view;
    const edge = shade(col, 0.62, 0.35 * alpha);
    // Left visible face (plane y + d), right visible face (plane x + w), then top.
    this.poly(
      [v.p(x, y + d, z), v.p(x + w, y + d, z), v.p(x + w, y + d, z + h), v.p(x, y + d, z + h)],
      shade(col, 0.88, alpha),
      edge,
    );
    this.poly(
      [v.p(x + w, y, z), v.p(x + w, y + d, z), v.p(x + w, y + d, z + h), v.p(x + w, y, z + h)],
      shade(col, 0.74, alpha),
      edge,
    );
    this.poly(
      [v.p(x, y, z + h), v.p(x + w, y, z + h), v.p(x + w, y + d, z + h), v.p(x, y + d, z + h)],
      shade(col, 1.06, alpha),
      edge,
    );
  }

  private ell(x: number, y: number, z: number, r: number): [number, number, number, number] {
    const [sx, sy] = this.view.p(x, y, z);
    return [sx, sy, r * this.view.tw * 0.7071, r * this.view.th * 0.7071];
  }

  cyl(x: number, y: number, z: number, r: number, h: number, col: string, r2 = r) {
    const c = this.ctx;
    const [bx, by, brx, bry] = this.ell(x, y, z, r);
    const [tx, ty, trx, try_] = this.ell(x, y, z + h, r2);
    const g = c.createLinearGradient(bx - brx, 0, bx + brx, 0);
    g.addColorStop(0, shade(col, 0.95));
    g.addColorStop(0.6, shade(col, 0.82));
    g.addColorStop(1, shade(col, 0.66));
    c.beginPath();
    c.ellipse(bx, by, brx, bry, 0, 0, Math.PI);
    c.lineTo(tx - trx, ty);
    c.ellipse(tx, ty, trx, try_, 0, Math.PI, 0, true);
    c.closePath();
    c.fillStyle = g;
    c.fill();
    c.beginPath();
    c.ellipse(tx, ty, trx, try_, 0, 0, Math.PI * 2);
    c.fillStyle = shade(col, 1.08);
    c.fill();
    c.strokeStyle = shade(col, 0.6, 0.3);
    c.lineWidth = Math.max(0.5, this.view.tw / 100);
    c.stroke();
  }

  disc(x: number, y: number, z: number, r: number, col: string) {
    const [sx, sy, rx, ry] = this.ell(x, y, z, r);
    const c = this.ctx;
    c.beginPath();
    c.ellipse(sx, sy, rx, ry, 0, 0, Math.PI * 2);
    c.fillStyle = shade(col, 1);
    c.fill();
    c.strokeStyle = shade(col, 0.7, 0.5);
    c.lineWidth = Math.max(0.5, this.view.tw / 110);
    c.stroke();
  }

  ball(x: number, y: number, z: number, r: number, col: string, sq = 1) {
    const [sx, sy] = this.view.p(x, y, z + r * sq);
    const R = r * this.view.tw * 0.72;
    const c = this.ctx;
    const g = c.createRadialGradient(sx - R * 0.35, sy - R * 0.4 * sq, R * 0.1, sx, sy, R);
    g.addColorStop(0, shade(col, 1.25));
    g.addColorStop(1, shade(col, 0.8));
    c.beginPath();
    c.ellipse(sx, sy, R, R * sq, 0, 0, Math.PI * 2);
    c.fillStyle = g;
    c.fill();
  }

  leaves(x: number, y: number, z: number, r: number, col: string, n: number, up = 0.5) {
    const c = this.ctx;
    const [sx, sy] = this.view.p(x, y, z);
    const R = r * this.view.tw * 0.7;
    const sway = Math.sin(this.light.time * 1.3 + x * 3) * 0.04;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + sway + i * 0.4;
      const lift = (i % 3) * 0.3 + 0.2;
      const lx = sx + Math.cos(a) * R * 0.55;
      const ly = sy - up * this.view.zs * lift + Math.sin(a) * R * 0.25;
      c.save();
      c.translate(lx, ly);
      c.rotate(a + Math.PI / 2 + Math.sin(a) * 0.3);
      c.beginPath();
      c.ellipse(0, 0, R * 0.2, R * 0.48, 0, 0, Math.PI * 2);
      c.fillStyle = shade(col, 0.8 + (i % 4) * 0.1);
      c.fill();
      c.restore();
    }
  }

  // ---------------- room shell ----------------
  wallColors() {
    if (this.light.night) return { l: '#3A4462', r: '#323B56', wain: '#2C354D', base: '#232A3D' };
    return { l: '#F3E6D4', r: '#EADAC4', wain: '#C9D3C2', base: '#A87C5C' };
  }

  drawShell(room: Room, showWallGrid: WallSide | null) {
    const N = room.size;
    const H = room.wallH;
    const v = this.view;
    const c = this.ctx;
    const t = 0.16;
    const slab = 0.35;
    // Soft floating shadow below the diorama.
    const [shx, shy] = v.p(N / 2 + 0.6, N / 2 + 0.6, -slab - 0.9);
    const sh = c.createRadialGradient(shx, shy, 0, shx, shy, N * v.tw * 0.55);
    sh.addColorStop(0, 'rgba(120,90,60,0.22)');
    sh.addColorStop(1, 'rgba(120,90,60,0)');
    c.fillStyle = sh;
    c.beginPath();
    c.ellipse(shx, shy, N * v.tw * 0.55, N * v.th * 0.45, 0, 0, Math.PI * 2);
    c.fill();

    const pal = room.palette;
    const wc = pal
      ? { l: pal.wallL, r: pal.wallR, wain: pal.wainscot, base: pal.trim }
      : this.wallColors();
    // Walls as thick boxes: their inner faces are the visible wall surfaces.
    this.box(-t, -t, -slab, t, N + t, H + slab, wc.l);
    this.box(0, -t, -slab, N, t, H + slab, wc.r);
    // Wainscot + baseboard on both walls.
    const wh = 1.0;
    this.poly(
      [v.p(0, 0, 0), v.p(0, N, 0), v.p(0, N, wh), v.p(0, 0, wh)],
      shade(wc.wain, 0.92, 0.8),
    );
    this.poly(
      [v.p(0, 0, 0), v.p(N, 0, 0), v.p(N, 0, wh), v.p(0, 0, wh)],
      shade(wc.wain, 0.85, 0.8),
    );
    this.poly(
      [v.p(0, 0, wh), v.p(0, N, wh), v.p(0, N, wh + 0.06), v.p(0, 0, wh + 0.06)],
      shade(wc.base, 1.1, 0.9),
    );
    this.poly(
      [v.p(0, 0, wh), v.p(N, 0, wh), v.p(N, 0, wh + 0.06), v.p(0, 0, wh + 0.06)],
      shade(wc.base, 1.0, 0.9),
    );

    if (showWallGrid) {
      c.strokeStyle = 'rgba(143,169,139,0.55)';
      c.lineWidth = 1;
      for (let i = 0; i <= N; i++) {
        const a = showWallGrid === 'L' ? v.p(0, i, 0) : v.p(i, 0, 0);
        const b = showWallGrid === 'L' ? v.p(0, i, H) : v.p(i, 0, H);
        c.beginPath();
        c.moveTo(a[0], a[1]);
        c.lineTo(b[0], b[1]);
        c.stroke();
      }
      for (let j = 0; j <= H; j++) {
        const a = v.p(0, 0, j);
        const b = showWallGrid === 'L' ? v.p(0, N, j) : v.p(N, 0, j);
        c.beginPath();
        c.moveTo(a[0], a[1]);
        c.lineTo(b[0], b[1]);
        c.stroke();
      }
    }

    // Floor slab and planks.
    this.box(0, 0, -slab, N, N, slab, pal ? darkHex(pal.floor, 0.82) : '#B88B69');
    const floorCol = pal ? pal.floor : this.light.night ? '#9C7A62' : '#D9B394';
    this.poly([v.p(0, 0, 0), v.p(N, 0, 0), v.p(N, N, 0), v.p(0, N, 0)], floorCol);
    c.strokeStyle = shade('#A87C5C', 1, 0.35);
    c.lineWidth = Math.max(0.5, v.tw / 80);
    for (let i = 1; i < N * 2; i++) {
      const a = v.p(i / 2, 0, 0);
      const b = v.p(i / 2, N, 0);
      c.beginPath();
      c.moveTo(a[0], a[1]);
      c.lineTo(b[0], b[1]);
      c.stroke();
    }
    c.strokeStyle = shade('#A87C5C', 1, 0.18);
    for (let j = 1; j < N; j++) {
      for (let i = 0; i < N * 2; i++) {
        const off = ((i * 7 + j * 3) % 4) / 4;
        const a = v.p(i / 2, j + off - 0.5, 0);
        const b = v.p((i + 1) / 2, j + off - 0.5, 0);
        if (j + off - 0.5 <= 0) continue;
        c.beginPath();
        c.moveTo(a[0], a[1]);
        c.lineTo(b[0], b[1]);
        c.stroke();
      }
    }
  }

  /** Light from windows falling across the floor. */
  drawSunbeams(room: Room) {
    const v = this.view;
    const c = this.ctx;
    const N = room.size;
    c.save();
    c.beginPath();
    const f = [v.p(0, 0, 0), v.p(N, 0, 0), v.p(N, N, 0), v.p(0, N, 0)];
    c.moveTo(f[0]![0], f[0]![1]);
    for (const q of f) c.lineTo(q[0], q[1]);
    c.clip();
    const k = 1.1 + this.light.golden * 0.9;
    for (const w of room.wallItems()) {
      if (w.def.harmonyTag !== 'window') continue;
      const pts: [number, number][] = [];
      const corners: [number, number][] = [
        [w.u + 0.15, w.v + 0.15],
        [w.u + w.def.width - 0.15, w.v + 0.15],
        [w.u + w.def.width - 0.15, w.v + w.def.depth - 0.15],
        [w.u + 0.15, w.v + w.def.depth - 0.15],
      ];
      for (const [u, h] of corners) {
        if (w.wall === 'L') pts.push(v.p(h * k, u + h * 0.35, 0));
        else pts.push(v.p(u + h * 0.35, h * k, 0));
      }
      const col = this.light.night
        ? 'rgba(170,190,255,0.10)'
        : this.light.golden > 0
          ? `rgba(255,190,110,${0.28 + 0.12 * this.light.golden})`
          : 'rgba(255,240,200,0.32)';
      this.poly(pts, col);
    }
    c.restore();
  }

  footprint(x: number, y: number, w: number, d: number, ok: boolean, z = 0, alpha = 0.55) {
    const v = this.view;
    const fill = ok ? `rgba(143,200,120,${alpha})` : `rgba(226,96,80,${alpha})`;
    const stroke = ok ? 'rgba(80,140,70,0.9)' : 'rgba(180,60,50,0.9)';
    for (let i = 0; i < w; i++)
      for (let j = 0; j < d; j++) {
        const q = [
          v.p(x + i + 0.04, y + j + 0.04, z),
          v.p(x + i + 0.96, y + j + 0.04, z),
          v.p(x + i + 0.96, y + j + 0.96, z),
          v.p(x + i + 0.04, y + j + 0.96, z),
        ];
        this.poly(q, fill, stroke);
      }
  }

  softTile(x: number, y: number, w: number, d: number, pulse: number) {
    const v = this.view;
    const q = [v.p(x, y, 0.01), v.p(x + w, y, 0.01), v.p(x + w, y + d, 0.01), v.p(x, y + d, 0.01)];
    const c = this.ctx;
    c.save();
    c.setLineDash([v.tw / 10, v.tw / 14]);
    c.lineDashOffset = -this.light.time * 20;
    this.poly(
      q,
      `rgba(255,250,235,${0.25 + 0.25 * pulse})`,
      `rgba(143,169,139,${0.6 + 0.4 * pulse})`,
    );
    c.restore();
  }

  holderGlow(p: Placed, pulse: number) {
    const v = this.view;
    const z = p.def.surfaceHeight ?? 1;
    const w = fw(p.def, p.rot);
    const d = fd(p.def, p.rot);
    const q = [
      v.p(p.x + 0.08, p.y + 0.08, z + 0.01),
      v.p(p.x + w - 0.08, p.y + 0.08, z + 0.01),
      v.p(p.x + w - 0.08, p.y + d - 0.08, z + 0.01),
      v.p(p.x + 0.08, p.y + d - 0.08, z + 0.01),
    ];
    this.ctx.save();
    this.ctx.shadowColor = 'rgba(255,220,140,0.95)';
    this.ctx.shadowBlur = 12 + pulse * 10;
    this.poly(q, `rgba(255,236,170,${0.35 + 0.3 * pulse})`, 'rgba(240,190,90,0.9)');
    this.ctx.restore();
  }

  // ---------------- items ----------------
  private colorFor(def: ItemDef, c: string): string {
    if (c.startsWith('#')) return c;
    const pal = PALETTE[def.colorVariant] ?? PALETTE['oak']!;
    if (c === 'main') return pal.main;
    if (c === 'accent') return pal.accent;
    if (c === 'light') return lightHex(pal.main, 0.18);
    return pal.accent;
  }

  /** Draw a floor or surface item whose rotated footprint origin is (ox, oy, oz). */
  drawItem(
    def: ItemDef,
    rot: number,
    ox: number,
    oy: number,
    oz: number,
    uid = 0,
    extra?: { scale?: number; alpha?: number; lift?: number },
  ) {
    const c = this.ctx;
    const v = this.view;
    const W = def.width;
    const D = def.depth;
    const rw = fw(def, rot);
    const rd = fd(def, rot);
    const scale = extra?.scale ?? 1;
    const lift = extra?.lift ?? 0;
    const [ax, ay] = v.p(ox + rw / 2, oy + rd / 2, oz);
    c.save();
    c.globalAlpha = extra?.alpha ?? 1;
    if (scale !== 1 || lift) {
      c.translate(ax, ay - lift);
      c.scale(scale, scale);
      c.translate(-ax, -ay);
    }
    const parts = floorParts(def.shape);
    type Rp = { key: number; b: Box3; draw: () => void };
    const list: Rp[] = [];
    let maxZ = 0.3;
    const tp = (px: number, py: number): [number, number] => {
      let x = px,
        y = py,
        w = W,
        d = D;
      for (let i = 0; i < rot; i++) {
        const nx = y;
        const ny = w - x;
        x = nx;
        y = ny;
        const t = w;
        w = d;
        d = t;
      }
      return [ox + x, oy + y];
    };
    const dirV = (): [number, number] =>
      [
        [0, 1],
        [1, 0],
        [0, -1],
        [-1, 0],
      ][rot % 4] as [number, number];
    for (const pt of parts) {
      switch (pt.t) {
        case 'rug':
          this.drawRug(pt.kind, def, ox, oy, rw, rd);
          break;
        case 'box': {
          let x = pt.x,
            y = pt.y,
            w = pt.w,
            d = pt.d,
            WW = W,
            DD = D;
          for (let i = 0; i < rot; i++) {
            const nx = y;
            const ny = WW - (x + w);
            x = nx;
            y = ny;
            [w, d] = [d, w];
            [WW, DD] = [DD, WW];
          }
          maxZ = Math.max(maxZ, pt.z + pt.h);
          const col = this.colorFor(def, pt.c);
          list.push({
            key: ox + x + w / 2 + oy + y + d / 2 + pt.z * 0.01,
            b: {
              x0: ox + x,
              y0: oy + y,
              z0: pt.z,
              x1: ox + x + w,
              y1: oy + y + d,
              z1: pt.z + pt.h,
            },
            draw: () => this.box(ox + x, oy + y, oz + pt.z, w, d, pt.h, col),
          });
          break;
        }
        default: {
          const p2 = pt as Exclude<Part, { t: 'box' } | { t: 'rug' }>;
          const [wx, wy] = tp(p2.x, p2.y);
          const z = oz + p2.z;
          const pet = PET_BOX[p2.t];
          maxZ = Math.max(maxZ, p2.z + ('h' in p2 ? p2.h : 'r' in p2 ? p2.r : pet ? pet.h : 0.3));
          const rr = 'r' in p2 ? p2.r : 'r1' in p2 ? Math.max(p2.r1, p2.r2) : pet ? pet.r : 0.1;
          const hh = 'h' in p2 ? p2.h : 'r' in p2 ? p2.r * 2 : pet ? pet.h : 0.4;
          const b3: Box3 =
            p2.t === 'disk'
              ? { x0: wx - rr, y0: wy, z0: p2.z, x1: wx + rr, y1: wy + 0.01, z1: p2.z + hh }
              : p2.t === 'glow' || p2.t === 'steam' || p2.t === 'sparkle'
                ? { x0: wx, y0: wy, z0: p2.z + 5, x1: wx, y1: wy, z1: p2.z + 5 }
                : { x0: wx - rr, y0: wy - rr, z0: p2.z, x1: wx + rr, y1: wy + rr, z1: p2.z + hh };
          list.push({
            key: wx + wy + p2.z * 0.01 + 0.001,
            b: b3,
            draw: () => this.drawSpecial(def, p2, wx, wy, z, dirV(), uid),
          });
        }
      }
    }
    for (const r of depthSort(
      list,
      (r) => r.b,
      (r) => r.key,
    ))
      r.draw();
    c.restore();
    // Screen bounds for hit-testing.
    const pts = [
      v.p(ox, oy, oz),
      v.p(ox + rw, oy, oz),
      v.p(ox, oy + rd, oz),
      v.p(ox + rw, oy + rd, oz),
      v.p(ox, oy, oz + maxZ),
      v.p(ox + rw, oy + rd, oz + maxZ),
    ];
    const b: Bounds = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const [x, y] of pts) {
      b.x0 = Math.min(b.x0, x);
      b.x1 = Math.max(b.x1, x);
      b.y0 = Math.min(b.y0, y);
      b.y1 = Math.max(b.y1, y);
    }
    if (uid) this.bounds.set(uid, b);
    return b;
  }

  private drawSpecial(
    def: ItemDef,
    pt: Exclude<Part, { t: 'box' } | { t: 'rug' }>,
    x: number,
    y: number,
    z: number,
    dir: [number, number],
    _uid: number,
  ) {
    const c = this.ctx;
    const v = this.view;
    const t = this.light.time;
    switch (pt.t) {
      case 'cyl':
        this.cyl(x, y, z, pt.r, pt.h, this.colorFor(def, pt.c));
        break;
      case 'cone':
        this.cyl(x, y, z, pt.r1, pt.h, this.colorFor(def, pt.c), pt.r2);
        break;
      case 'ball':
        this.ball(x, y, z, pt.r, this.colorFor(def, pt.c), pt.sq ?? 1);
        break;
      case 'disc':
        this.disc(x, y, z, pt.r, this.colorFor(def, pt.c));
        break;
      case 'leaves':
        this.leaves(x, y, z, pt.r, this.colorFor(def, pt.c), pt.n, pt.up);
        break;
      case 'handle': {
        const [sx, sy] = v.p(x + dir[1] * 0.16, y - dir[0] * 0.16, z);
        c.beginPath();
        c.ellipse(sx, sy, v.tw * 0.04, v.tw * 0.05, 0, 0, Math.PI * 2);
        c.strokeStyle = shade(this.colorFor(def, 'main'), 0.8);
        c.lineWidth = Math.max(1, v.tw * 0.025);
        c.stroke();
        break;
      }
      case 'disk': {
        const [sx, sy] = v.p(x, y, z);
        c.beginPath();
        c.ellipse(sx, sy, v.tw * pt.r * 0.5, v.zs * pt.r * 0.9, 0, 0, Math.PI * 2);
        c.fillStyle = pt.c;
        c.fill();
        c.strokeStyle = '#6E4A35';
        c.lineWidth = Math.max(1, v.tw * 0.02);
        c.stroke();
        break;
      }
      case 'steam': {
        const g = this.light.golden;
        const [sx, sy] = v.p(x, y, z);
        c.save();
        c.lineCap = 'round';
        c.lineWidth = Math.max(1, v.tw * 0.025);
        for (let i = 0; i < 3; i++) {
          const ph = (t * (0.6 + g * 0.6) + i / 3) % 1;
          const a = (0.25 + 0.45 * g) * Math.sin(ph * Math.PI);
          c.strokeStyle = `rgba(255,255,255,${a})`;
          c.beginPath();
          const bx = sx + (i - 1) * v.tw * 0.05;
          const by = sy - ph * v.zs * (0.5 + g * 0.4);
          for (let k = 0; k <= 6; k++) {
            const yy = by - k * v.zs * 0.06;
            const xx = bx + Math.sin(k * 0.9 + t * 3 + i) * v.tw * 0.025;
            if (k === 0) c.moveTo(xx, yy);
            else c.lineTo(xx, yy);
          }
          c.stroke();
        }
        c.restore();
        break;
      }
      case 'flame': {
        const [sx, sy] = v.p(x, y, z);
        const f = 1 + Math.sin(t * 12) * 0.08;
        c.beginPath();
        c.ellipse(sx, sy - v.tw * 0.04 * f, v.tw * 0.025, v.tw * 0.055 * f, 0, 0, Math.PI * 2);
        c.fillStyle = '#FFC861';
        c.fill();
        break;
      }
      case 'glow': {
        const [sx, sy] = v.p(x, y, z);
        this.glows.push({ x: sx, y: sy, r: pt.r * v.tw * 0.7, c: pt.c });
        break;
      }
      case 'cat':
        this.drawCat(def, x, y, z, dir);
        break;
      case 'tabby':
        this.drawTabby(def, x, y, z, dir);
        break;
      case 'bird':
        this.drawBird(def, x, y, z, dir);
        break;
      case 'sparkle': {
        // Little twinkling four-point stars (star globe, moon lamp).
        const [sx, sy] = v.p(x, y, z);
        const R = pt.r * v.tw * 0.7;
        c.save();
        for (let i = 0; i < pt.n; i++) {
          const a = i * 2.39996;
          const rr = R * Math.sqrt((i + 0.5) / pt.n);
          const px = sx + Math.cos(a) * rr;
          const py = sy + Math.sin(a) * rr * 0.8;
          const tw = 0.55 + 0.45 * Math.sin(t * 2.4 + i * 1.7);
          const s = Math.max(1, v.tw * 0.03) * tw;
          c.fillStyle = `rgba(${pt.c},${0.5 + 0.5 * tw})`;
          c.beginPath();
          c.moveTo(px, py - s * 2);
          c.lineTo(px + s * 0.45, py - s * 0.45);
          c.lineTo(px + s * 2, py);
          c.lineTo(px + s * 0.45, py + s * 0.45);
          c.lineTo(px, py + s * 2);
          c.lineTo(px - s * 0.45, py + s * 0.45);
          c.lineTo(px - s * 2, py);
          c.lineTo(px - s * 0.45, py - s * 0.45);
          c.closePath();
          c.fill();
        }
        c.restore();
        break;
      }
    }
  }

  private drawCat(def: ItemDef, x: number, y: number, z: number, dir: [number, number]) {
    const c = this.ctx;
    const v = this.view;
    const t = this.light.time;
    const curl = this.light.golden;
    const col = PALETTE[def.colorVariant]?.main ?? '#E39A5C';
    const side: [number, number] = [dir[1], -dir[0]];
    const breathe = 1 + Math.sin(t * 2.2) * 0.03;
    const [bx, by] = v.p(x, y, z + 0.16);
    // Body
    c.save();
    const R = v.tw * 0.28;
    const g = c.createRadialGradient(bx - R * 0.3, by - R * 0.3, R * 0.1, bx, by, R);
    g.addColorStop(0, shade(col, 1.25));
    g.addColorStop(1, shade(col, 0.82));
    c.beginPath();
    c.ellipse(bx, by, R * breathe, R * 0.62 * breathe, 0, 0, Math.PI * 2);
    c.fillStyle = g;
    c.fill();
    // Stripes
    c.strokeStyle = shade(col, 0.75, 0.6);
    c.lineWidth = Math.max(1, v.tw * 0.02);
    for (let i = -1; i <= 1; i++) {
      c.beginPath();
      c.arc(bx + i * R * 0.3, by - R * 0.15, R * 0.3, Math.PI * 1.15, Math.PI * 1.85);
      c.stroke();
    }
    // Tail wraps further around the body during golden hour.
    const [hx0, hy0] = v.p(x + side[0] * 0.24, y + side[1] * 0.24, z + 0.14);
    const [tx0, ty0] = v.p(x - side[0] * 0.22, y - side[1] * 0.22, z + 0.06);
    c.beginPath();
    c.lineCap = 'round';
    c.lineWidth = v.tw * 0.07;
    c.strokeStyle = shade(col, 0.9);
    const wrap = 0.6 + curl * 0.9 + Math.sin(t * 1.5) * 0.08;
    c.moveTo(tx0, ty0);
    c.quadraticCurveTo(
      bx - (hx0 - bx) * 0.2,
      by + R * 0.9,
      bx + (hx0 - bx) * wrap * 0.8,
      by + R * 0.45 * wrap,
    );
    c.stroke();
    // Head
    const hr = R * 0.5;
    c.beginPath();
    c.ellipse(hx0, hy0, hr, hr * 0.85, 0, 0, Math.PI * 2);
    c.fillStyle = shade(col, 1.05);
    c.fill();
    for (const s of [-1, 1]) {
      c.beginPath();
      c.moveTo(hx0 + s * hr * 0.75, hy0 - hr * 0.3);
      c.lineTo(hx0 + s * hr * 0.55, hy0 - hr * 1.15);
      c.lineTo(hx0 + s * hr * 0.1, hy0 - hr * 0.7);
      c.closePath();
      c.fillStyle = shade(col, 0.95);
      c.fill();
    }
    // Closed sleepy eyes
    c.strokeStyle = '#4A3428';
    c.lineWidth = Math.max(1, v.tw * 0.015);
    for (const s of [-1, 1]) {
      c.beginPath();
      c.arc(hx0 + s * hr * 0.35, hy0, hr * 0.18, 0.15 * Math.PI, 0.85 * Math.PI);
      c.stroke();
    }
    // Zzz
    if (curl > 0.2) {
      c.fillStyle = `rgba(80,70,90,${curl * (0.5 + 0.5 * Math.sin(t * 2))})`;
      c.font = `600 ${Math.round(v.tw * 0.16)}px Nunito, sans-serif`;
      c.fillText('z', hx0 + hr, hy0 - hr * 1.4 - ((t * 8) % 8));
    }
    c.restore();
  }

  /** Soft contact shadow so pets sit flush on the floor or a table top. */
  private petShadow(x: number, y: number, z: number, r: number) {
    const v = this.view;
    const c = this.ctx;
    const [sx, sy] = v.p(x, y, z);
    c.beginPath();
    c.ellipse(sx, sy, v.tw * r, v.th * r, 0, 0, Math.PI * 2);
    c.fillStyle = 'rgba(70,45,30,0.18)';
    c.fill();
  }

  /**
   * Ginger tabby: sits up as a tidy loaf with a slow blink, then curls into a ring
   * and breathes gently as Golden Hour arrives. Faces the item's rotation.
   */
  private drawTabby(def: ItemDef, x: number, y: number, z: number, dir: [number, number]) {
    const c = this.ctx;
    const v = this.view;
    const t = this.light.time;
    const g = this.light.golden;
    const curl = g * g * (3 - 2 * g);
    const pal = PALETTE[def.colorVariant] ?? PALETTE['ginger']!;
    const col = pal.main;
    const side: [number, number] = [dir[1], -dir[0]];
    const breathe = 1 + Math.sin(t * 1.7) * (0.012 + 0.045 * curl);
    this.petShadow(x, y, z, 0.3 + 0.05 * curl);
    const R = v.tw * (0.2 + 0.08 * curl);
    const [bx, by] = v.p(
      x - side[0] * 0.05 * (1 - curl),
      y - side[1] * 0.05 * (1 - curl),
      z + 0.2 - 0.05 * curl,
    );
    const ry = R * (1.0 - 0.38 * curl);
    // Head position: upright above the chest, then tucked beside the body.
    const hx = x + side[0] * (0.1 + 0.13 * curl);
    const hy = y + side[1] * (0.1 + 0.13 * curl);
    const [hx0, hy0] = v.p(hx, hy, z + 0.5 - 0.34 * curl);
    const hr = v.tw * (0.12 - 0.01 * curl);
    const away = side[0] + side[1] < 0; // facing the back walls: head is drawn behind the body
    c.save();
    // Tail: around the front paws when sitting, around the whole body when curled.
    const [tx0, ty0] = v.p(x - side[0] * 0.24, y - side[1] * 0.24, z + 0.06);
    c.lineCap = 'round';
    c.lineWidth = v.tw * 0.06;
    c.strokeStyle = shade(col, 0.88);
    const wrap = 0.5 + curl * 0.95 + Math.sin(t * (1.2 - 0.6 * curl)) * 0.08;
    c.beginPath();
    c.moveTo(tx0, ty0);
    c.quadraticCurveTo(
      bx - (hx0 - bx) * 0.3,
      by + ry * 1.05,
      bx + (hx0 - bx) * wrap * 0.7,
      by + ry * 0.5,
    );
    c.stroke();
    const head = () => {
      c.beginPath();
      c.ellipse(hx0, hy0, hr, hr * 0.86, 0, 0, Math.PI * 2);
      c.fillStyle = shade(col, 1.06);
      c.fill();
      for (const s of [-1, 1]) {
        c.beginPath();
        c.moveTo(hx0 + s * hr * 0.78, hy0 - hr * 0.25);
        c.lineTo(hx0 + s * hr * 0.6, hy0 - hr * 1.2);
        c.lineTo(hx0 + s * hr * 0.12, hy0 - hr * 0.72);
        c.closePath();
        c.fillStyle = shade(col, 0.95);
        c.fill();
      }
      // Forehead stripes
      c.strokeStyle = shade(col, 0.7, 0.7);
      c.lineWidth = Math.max(1, v.tw * 0.012);
      for (const s of [-0.25, 0, 0.25]) {
        c.beginPath();
        c.moveTo(hx0 + s * hr, hy0 - hr * 0.78);
        c.lineTo(hx0 + s * hr * 0.8, hy0 - hr * 0.45);
        c.stroke();
      }
      if (away) return;
      // Muzzle and face
      c.beginPath();
      c.ellipse(hx0, hy0 + hr * 0.32, hr * 0.42, hr * 0.28, 0, 0, Math.PI * 2);
      c.fillStyle = '#FBEFE0';
      c.fill();
      c.fillStyle = '#C9807D';
      c.fillRect(hx0 - 1, hy0 + hr * 0.18, 2, 2);
      c.strokeStyle = '#4A3428';
      c.lineWidth = Math.max(1, v.tw * 0.014);
      const blink = t % 4.3 < 0.14;
      for (const s of [-1, 1]) {
        const ex = hx0 + s * hr * 0.36;
        const ey = hy0 - hr * 0.05;
        c.beginPath();
        if (curl > 0.5 || blink) c.arc(ex, ey, hr * 0.17, 0.15 * Math.PI, 0.85 * Math.PI);
        else {
          c.ellipse(ex, ey, hr * 0.1, hr * 0.15, 0, 0, Math.PI * 2);
          c.fillStyle = '#4A3428';
          c.fill();
        }
        c.stroke();
      }
    };
    if (away) head();
    // Body with a warm gradient and tabby stripes along the back.
    const gr = c.createRadialGradient(bx - R * 0.3, by - ry * 0.4, R * 0.1, bx, by, R * 1.1);
    gr.addColorStop(0, shade(col, 1.22));
    gr.addColorStop(1, shade(col, 0.8));
    c.beginPath();
    c.ellipse(bx, by, R * breathe, ry * breathe, 0, 0, Math.PI * 2);
    c.fillStyle = gr;
    c.fill();
    c.strokeStyle = shade(col, 0.68, 0.7);
    c.lineWidth = Math.max(1, v.tw * 0.022);
    for (let i = -1; i <= 1; i++) {
      c.beginPath();
      c.arc(bx + i * R * 0.34, by - ry * 0.05, R * 0.34, Math.PI * 1.2, Math.PI * 1.8);
      c.stroke();
    }
    // Cream chest and paws while sitting up.
    if (curl < 0.85 && !away) {
      const a = 1 - curl;
      const [cx, cy] = v.p(x + side[0] * 0.13, y + side[1] * 0.13, z + 0.22);
      c.globalAlpha = a;
      c.beginPath();
      c.ellipse(cx, cy, R * 0.38, ry * 0.55, 0, 0, Math.PI * 2);
      c.fillStyle = '#FBEFE0';
      c.fill();
      for (const s of [-1, 1]) {
        const [px, py] = v.p(
          x + side[0] * 0.2 + side[1] * s * 0.07,
          y + side[1] * 0.2 - side[0] * s * 0.07,
          z + 0.02,
        );
        c.beginPath();
        c.ellipse(px, py, v.tw * 0.04, v.tw * 0.026, 0, 0, Math.PI * 2);
        c.fill();
      }
      c.globalAlpha = 1;
    }
    if (!away) head();
    // Sleepy "z" once curled up.
    if (curl > 0.6) {
      c.fillStyle = `rgba(80,70,90,${(curl - 0.6) * 2.5 * (0.5 + 0.5 * Math.sin(t * 1.7))})`;
      c.font = `600 ${Math.round(v.tw * 0.15)}px Nunito, sans-serif`;
      c.fillText('z', hx0 + hr, hy0 - hr * 1.4 - ((t * 6) % 8));
    }
    c.restore();
  }

  /** Little songbird: rests on a table or the floor, bobs and blinks more during Golden Hour. */
  private drawBird(def: ItemDef, x: number, y: number, z: number, dir: [number, number]) {
    const c = this.ctx;
    const v = this.view;
    const t = this.light.time;
    const g = this.light.golden;
    const pal = PALETTE[def.colorVariant] ?? PALETTE['mustard']!;
    const fwd: [number, number] = [dir[1], -dir[0]];
    const away = fwd[0] + fwd[1] < 0;
    const hop = Math.max(0, Math.sin(t * (1.6 + 1.6 * g)));
    const bob = hop * hop * (0.012 + 0.05 * g);
    this.petShadow(x, y, z, 0.11);
    c.save();
    // Legs
    c.strokeStyle = '#8A5F45';
    c.lineWidth = Math.max(1, v.tw * 0.012);
    for (const s of [-1, 1]) {
      const [lx, ly] = v.p(x + fwd[1] * s * 0.03, y - fwd[0] * s * 0.03, z);
      c.beginPath();
      c.moveTo(lx, ly);
      c.lineTo(lx, ly - v.zs * 0.06);
      c.stroke();
    }
    const [bx, by] = v.p(x, y, z + 0.12);
    const [hx, hy] = v.p(x + fwd[0] * 0.07, y + fwd[1] * 0.07, z + 0.23 - bob);
    const [nx, ny] = v.p(x + fwd[0] * 0.2, y + fwd[1] * 0.2, z + 0.22 - bob);
    const [tx, ty] = v.p(x - fwd[0] * 0.17, y - fwd[1] * 0.17, z + 0.18);
    const hr = v.tw * 0.06;
    const head = () => {
      c.beginPath();
      c.arc(hx, hy, hr, 0, Math.PI * 2);
      c.fillStyle = shade(pal.main, 1.06);
      c.fill();
      // Beak points along the facing direction on screen.
      const dx = nx - hx;
      const dy = ny - hy;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;
      c.beginPath();
      c.moveTo(hx + ux * hr * 0.8 - uy * hr * 0.3, hy + uy * hr * 0.8 + ux * hr * 0.3);
      c.lineTo(hx + ux * hr * 1.7, hy + uy * hr * 1.7);
      c.lineTo(hx + ux * hr * 0.8 + uy * hr * 0.3, hy + uy * hr * 0.8 - ux * hr * 0.3);
      c.closePath();
      c.fillStyle = '#E08A4A';
      c.fill();
      if (away) return;
      const period = 3.6 - 1.6 * g;
      const ex = hx + ux * hr * 0.35;
      const ey = hy - hr * 0.2;
      if (t % period < 0.13) {
        c.strokeStyle = '#3A2A22';
        c.lineWidth = Math.max(1, v.tw * 0.01);
        c.beginPath();
        c.moveTo(ex - hr * 0.2, ey);
        c.lineTo(ex + hr * 0.2, ey);
        c.stroke();
      } else {
        c.beginPath();
        c.arc(ex, ey, Math.max(1, hr * 0.17), 0, Math.PI * 2);
        c.fillStyle = '#3A2A22';
        c.fill();
      }
    };
    if (away) head();
    // Tail feathers
    c.beginPath();
    c.moveTo(bx, by - v.tw * 0.02);
    c.lineTo(tx, ty - v.tw * 0.04);
    c.lineTo(tx, ty + v.tw * 0.01);
    c.closePath();
    c.fillStyle = pal.accent;
    c.fill();
    // Round body, cream chest and a folded wing.
    const gr = c.createRadialGradient(bx - v.tw * 0.03, by - v.tw * 0.04, 1, bx, by, v.tw * 0.11);
    gr.addColorStop(0, shade(pal.main, 1.2));
    gr.addColorStop(1, shade(pal.main, 0.85));
    c.beginPath();
    c.ellipse(bx, by, v.tw * 0.1, v.tw * 0.08, 0, 0, Math.PI * 2);
    c.fillStyle = gr;
    c.fill();
    if (!away) {
      const [cx, cy] = v.p(x + fwd[0] * 0.06, y + fwd[1] * 0.06, z + 0.1);
      c.beginPath();
      c.ellipse(cx, cy, v.tw * 0.05, v.tw * 0.05, 0, 0, Math.PI * 2);
      c.fillStyle = '#FBEFE0';
      c.fill();
    }
    const [wx, wy] = v.p(x - fwd[0] * 0.04, y - fwd[1] * 0.04, z + 0.13);
    c.beginPath();
    c.ellipse(wx, wy, v.tw * 0.06, v.tw * 0.04, fwd[0] > fwd[1] ? -0.4 : 0.4, 0, Math.PI * 2);
    c.fillStyle = shade(pal.accent, 0.95);
    c.fill();
    if (!away) head();
    c.restore();
  }

  /** Seasonal accents on a window's glass (inside its clip). */
  private seasonGlass(
    pt: { u: number; v: number; w: number; h: number; kind: string },
    P: (u: number, vv: number, n: number) => [number, number],
  ) {
    const s = this.season;
    if (s === 'none') return;
    const c = this.ctx;
    const v = this.view;
    const t = this.light.time;
    if (s === 'autumn_leaves') {
      for (let i = 0; i < 6; i++) {
        const fu = (((i * 0.31 + t * 0.05 + Math.sin(t * 0.6 + i) * 0.06) % 1) + 1) % 1;
        const fv = 1 - ((t * 0.11 + i * 0.19) % 1);
        const [sx, sy] = P(pt.u + fu * pt.w, pt.v + fv * pt.h, 0.01);
        drawLeaf(c, sx, sy, v.tw * 0.085, t * 1.4 + i * 2, LEAF_COLS[i % LEAF_COLS.length]!, 0.95);
      }
    } else if (s === 'rainy_window') {
      if (pt.kind !== 'rain') {
        c.strokeStyle = 'rgba(120,145,190,0.45)';
        c.lineWidth = 1;
        for (let i = 0; i < 16; i++) {
          const fu = (i * 0.37) % 1;
          const fv = 1 - ((t * 0.8 + i * 0.173) % 1);
          const [sx, sy] = P(pt.u + fu * pt.w, pt.v + fv * pt.h, 0.01);
          c.beginPath();
          c.moveTo(sx, sy);
          c.lineTo(sx - 2, sy + v.tw * 0.1);
          c.stroke();
        }
      }
      // Droplets resting on the glass, sliding down now and then.
      for (let i = 0; i < 7; i++) {
        const slide = Math.max(0, ((t * 0.07 + i * 0.29) % 1) - 0.7) * 1.6;
        const [sx, sy] = P(
          pt.u + ((i * 0.43 + 0.1) % 0.9) * pt.w,
          pt.v + (((i * 0.61 + 0.3) % 0.8) + 0.1 - slide) * pt.h,
          0.01,
        );
        const r = Math.max(1.2, v.tw * (0.018 + (i % 3) * 0.006));
        c.beginPath();
        c.arc(sx, sy, r, 0, Math.PI * 2);
        c.fillStyle = 'rgba(200,215,240,0.45)';
        c.fill();
        c.strokeStyle = 'rgba(90,110,150,0.45)';
        c.lineWidth = Math.max(0.6, r * 0.25);
        c.stroke();
        c.beginPath();
        c.arc(sx - r * 0.35, sy - r * 0.35, r * 0.35, 0, Math.PI * 2);
        c.fillStyle = 'rgba(255,255,255,0.8)';
        c.fill();
      }
    } else if (s === 'fairy_lights') {
      const n = 6;
      c.strokeStyle = 'rgba(90,70,60,0.6)';
      c.lineWidth = Math.max(0.6, v.tw * 0.008);
      c.beginPath();
      for (let i = 0; i <= 24; i++) {
        const f = i / 24;
        const [sx, sy] = P(
          pt.u + f * pt.w,
          pt.v + pt.h * (0.9 - 0.08 * Math.sin(f * Math.PI * 2) ** 2),
          0.01,
        );
        if (i) c.lineTo(sx, sy);
        else c.moveTo(sx, sy);
      }
      c.stroke();
      for (let i = 0; i < n; i++) {
        const f = (i + 0.5) / n;
        const [sx, sy] = P(
          pt.u + f * pt.w,
          pt.v + pt.h * (0.9 - 0.08 * Math.sin(f * Math.PI * 2) ** 2) - 0.03,
          0.01,
        );
        const tw = 0.55 + 0.45 * Math.sin(t * 2.3 + i * 1.9);
        c.beginPath();
        c.arc(sx, sy, Math.max(1.2, v.tw * 0.024), 0, Math.PI * 2);
        c.fillStyle = `rgba(${BULB_COLS[i % BULB_COLS.length]},${0.55 + 0.45 * tw})`;
        c.fill();
      }
    }
  }

  /** Fairy-light garland strung along the top of both walls, gently twinkling. */
  private drawGarland(room: Room) {
    const v = this.view;
    const c = this.ctx;
    const N = room.size;
    const z = room.wallH - 0.2;
    const t = this.light.time;
    // Pegs every tile along the left wall (back to corner), then along the right wall.
    const at = (s: number): [number, number, number] =>
      s <= N ? [0.03, N - s, z] : [s - N, 0.03, z];
    const sag = (s: number) => 0.14 * Math.sin((s % 1) * Math.PI);
    c.save();
    c.strokeStyle = 'rgba(90,70,60,0.55)';
    c.lineWidth = Math.max(0.6, v.tw * 0.01);
    c.beginPath();
    for (let i = 0; i <= N * 2 * 8; i++) {
      const s = i / 8;
      const [x, y, zz] = at(s);
      const [sx, sy] = v.p(x, y, zz - sag(s));
      if (i) c.lineTo(sx, sy);
      else c.moveTo(sx, sy);
    }
    c.stroke();
    for (let i = 0; i < N * 4; i++) {
      const s = (i + 0.5) / 2;
      const [x, y, zz] = at(s);
      const [sx, sy] = v.p(x, y, zz - sag(s) - 0.04);
      const col = BULB_COLS[i % BULB_COLS.length]!;
      const tw = 0.55 + 0.45 * Math.sin(t * 2.2 + i * 1.9);
      c.beginPath();
      c.arc(sx, sy, Math.max(1.4, v.tw * 0.03), 0, Math.PI * 2);
      c.fillStyle = `rgba(${col},${0.55 + 0.45 * tw})`;
      c.fill();
      this.glows.push({ x: sx, y: sy, r: v.tw * 0.32 * (0.8 + 0.2 * tw), c: col });
    }
    c.restore();
  }

  private drawRug(kind: string, def: ItemDef, x: number, y: number, w: number, d: number) {
    const v = this.view;
    const c = this.ctx;
    const pal = PALETTE[def.colorVariant] ?? PALETTE['oak']!;
    const z = 0.015;
    if (kind === 'round') {
      const [sx, sy] = v.p(x + w / 2, y + d / 2, z);
      for (let i = 0; i < 4; i++) {
        const k = 1 - i * 0.22;
        c.beginPath();
        c.ellipse(
          sx,
          sy,
          (w / 2) * v.tw * 0.7071 * k * 0.98,
          (d / 2) * v.th * 0.7071 * k * 0.98,
          0,
          0,
          Math.PI * 2,
        );
        c.fillStyle = i % 2 ? '#F3E9DA' : shade(pal.main, 1 - i * 0.05);
        c.fill();
      }
      return;
    }
    const ins = 0.12;
    const q = (a: number, b: number, a2: number, b2: number, col: string) =>
      this.poly([v.p(a, b, z), v.p(a2, b, z), v.p(a2, b2, z), v.p(a, b2, z)], col);
    q(x + ins, y + ins, x + w - ins, y + d - ins, pal.main);
    if (kind === 'quilt') {
      const cols = ['#E2A3A0', '#F3E9DA', '#8FA98B', '#E0B354', '#C9807D', '#C89D7C'];
      const n = 3;
      const sw = (w - ins * 2) / (w * n);
      const sd = (d - ins * 2) / (d * n);
      for (let i = 0; i < w * n; i++)
        for (let j = 0; j < d * n; j++)
          q(
            x + ins + i * sw,
            y + ins + j * sd,
            x + ins + (i + 1) * sw,
            y + ins + (j + 1) * sd,
            cols[(i * 5 + j * 3) % cols.length]!,
          );
      return;
    }
    // Woven stripes
    const stripes = 7;
    for (let i = 1; i < stripes; i += 2) {
      const a = y + ins + ((d - ins * 2) * i) / stripes;
      const b = y + ins + ((d - ins * 2) * (i + 1)) / stripes;
      q(x + ins, a, x + w - ins, b, i % 4 === 1 ? '#F3E9DA' : '#E0B354');
    }
    q(x + ins + 0.15, y + ins + 0.15, x + w - ins - 0.15, y + ins + 0.22, pal.accent);
    q(x + ins + 0.15, y + d - ins - 0.22, x + w - ins - 0.15, y + d - ins - 0.15, pal.accent);
    // Fringe
    c.strokeStyle = '#F3E9DA';
    c.lineWidth = Math.max(1, v.tw / 60);
    for (let i = 0; i <= 12; i++) {
      const xx = x + ins + ((w - ins * 2) * i) / 12;
      for (const [a, b] of [
        [y + ins, y + ins - 0.08],
        [y + d - ins, y + d - ins + 0.08],
      ] as [number, number][]) {
        const p1 = v.p(xx, a, z);
        const p2 = v.p(xx, b, z);
        c.beginPath();
        c.moveTo(p1[0], p1[1]);
        c.lineTo(p2[0], p2[1]);
        c.stroke();
      }
    }
  }

  // ---------------- wall items ----------------
  drawWallItem(def: ItemDef, side: WallSide, u0: number, v0: number, uid = 0, alpha = 1, lift = 0) {
    const v = this.view;
    const c = this.ctx;
    const map = (u: number, vv: number, n: number): [number, number, number] =>
      side === 'L' ? [n, u0 + u, v0 + vv] : [u0 + u, n, v0 + vv];
    c.save();
    c.globalAlpha = alpha;
    if (lift) c.translate(0, -lift);
    for (const pt of wallParts(def.shape)) this.drawWallPart(def, pt, side, map);
    c.restore();
    const a = v.p(...map(0, 0, 0));
    const b = v.p(...map(def.width, def.depth, 0));
    const bnd: Bounds = {
      x0: Math.min(a[0], b[0]),
      x1: Math.max(a[0], b[0]),
      y0: Math.min(a[1], b[1]) - 6,
      y1: Math.max(a[1], b[1]) + 6,
    };
    if (uid) this.bounds.set(uid, bnd);
    return bnd;
  }

  private drawWallPart(
    def: ItemDef,
    pt: WallPart,
    side: WallSide,
    map: (u: number, v: number, n: number) => [number, number, number],
  ) {
    const v = this.view;
    const c = this.ctx;
    const P = (u: number, vv: number, n: number) => v.p(...map(u, vv, n));
    switch (pt.t) {
      case 'wbox': {
        const [x, y, z] = map(pt.u, pt.v, pt.n);
        const col = this.colorFor(def, pt.c);
        if (side === 'L') this.box(x, y, z, pt.th, pt.w, pt.h, col);
        else this.box(x, y, z, pt.w, pt.th, pt.h, col);
        break;
      }
      case 'glass': {
        const q = [
          P(pt.u, pt.v, 0.01),
          P(pt.u + pt.w, pt.v, 0.01),
          P(pt.u + pt.w, pt.v + pt.h, 0.01),
          P(pt.u, pt.v + pt.h, 0.01),
        ];
        const top = P(pt.u, pt.v + pt.h, 0);
        const bot = P(pt.u, pt.v, 0);
        const g = c.createLinearGradient(0, top[1], 0, bot[1]);
        const night = this.light.night;
        const gold = this.light.golden;
        if (pt.kind === 'stars') {
          g.addColorStop(0, '#1C2236');
          g.addColorStop(1, '#3B4670');
        } else if (pt.kind === 'meadow') {
          g.addColorStop(0, '#BFD8E8');
          g.addColorStop(0.55, '#E8E1C9');
          g.addColorStop(0.56, '#9DB98F');
          g.addColorStop(1, '#6F8C6B');
        } else if (night || pt.kind === 'rain') {
          g.addColorStop(0, '#1C2236');
          g.addColorStop(1, gold > 0 ? '#7A4E5C' : '#3D4A6E');
        } else if (gold > 0) {
          g.addColorStop(0, '#F6B77A');
          g.addColorStop(1, '#FBE3B0');
        } else {
          g.addColorStop(0, '#A9D2EC');
          g.addColorStop(1, '#E9F4F7');
        }
        this.poly(q, g as unknown as string);
        c.save();
        c.beginPath();
        c.moveTo(q[0]![0], q[0]![1]);
        for (const p of q) c.lineTo(p[0], p[1]);
        c.clip();
        const t = this.light.time;
        if (pt.kind === 'stars') {
          // A little constellation in gold, joined by fine lines, over a faint star dust.
          const pts: [number, number][] = [
            [0.12, 0.3],
            [0.28, 0.62],
            [0.45, 0.48],
            [0.6, 0.78],
            [0.78, 0.55],
            [0.9, 0.25],
          ];
          const sp = pts.map(([fu, fv]) => P(pt.u + fu * pt.w, pt.v + fv * pt.h, 0.01));
          c.fillStyle = 'rgba(255,255,255,0.45)';
          for (let i = 0; i < 16; i++) {
            const [sx, sy] = P(
              pt.u + ((i * 0.377) % 1) * pt.w,
              pt.v + ((i * 0.611 + 0.13) % 1) * pt.h,
              0.01,
            );
            c.fillRect(sx, sy, 1, 1);
          }
          c.strokeStyle = 'rgba(232,206,140,0.75)';
          c.lineWidth = Math.max(0.6, v.tw * 0.012);
          c.beginPath();
          sp.forEach(([sx, sy], i) => (i ? c.lineTo(sx, sy) : c.moveTo(sx, sy)));
          c.stroke();
          sp.forEach(([sx, sy], i) => {
            const tw = 0.7 + 0.3 * Math.sin(t * 2 + i * 1.3);
            c.beginPath();
            c.arc(sx, sy, Math.max(1.2, v.tw * 0.028) * tw, 0, Math.PI * 2);
            c.fillStyle = '#F6E2A8';
            c.fill();
          });
        } else if (pt.kind === 'rain') {
          c.strokeStyle = 'rgba(200,215,255,0.55)';
          c.lineWidth = 1;
          for (let i = 0; i < 26; i++) {
            const fu = (i * 0.37) % 1;
            const fv = 1 - ((t * 0.9 + i * 0.173) % 1);
            const [sx, sy] = P(pt.u + fu * pt.w, pt.v + fv * pt.h, 0.01);
            c.beginPath();
            c.moveTo(sx, sy);
            c.lineTo(sx - 2, sy + v.tw * 0.12);
            c.stroke();
          }
        } else if (pt.kind === 'sky' && (night || gold === 0)) {
          if (night) {
            c.fillStyle = 'rgba(255,255,230,0.9)';
            for (let i = 0; i < 9; i++) {
              const [sx, sy] = P(
                pt.u + ((i * 0.41) % 1) * pt.w,
                pt.v + pt.h * (0.35 + ((i * 0.29) % 0.6)),
                0.01,
              );
              const tw = 0.6 + 0.4 * Math.sin(t * 2 + i);
              c.fillRect(sx, sy, 1.6 * tw + 0.5, 1.6 * tw + 0.5);
            }
            const [mx, my] = P(pt.u + pt.w * 0.7, pt.v + pt.h * 0.75, 0.01);
            c.beginPath();
            c.arc(mx, my, v.tw * 0.1, 0, Math.PI * 2);
            c.fillStyle = '#FFF4D6';
            c.fill();
          } else {
            c.fillStyle = 'rgba(255,255,255,0.85)';
            const drift = (t * 0.03) % 1;
            for (let i = 0; i < 2; i++) {
              const [sx, sy] = P(
                pt.u + (((i * 0.55 + drift) % 1.2) - 0.1) * pt.w,
                pt.v + pt.h * (0.6 + i * 0.15),
                0.01,
              );
              c.beginPath();
              c.ellipse(sx, sy, v.tw * 0.16, v.tw * 0.06, 0, 0, Math.PI * 2);
              c.fill();
            }
          }
        } else if (pt.kind === 'sky' && gold > 0) {
          const [sx, sy] = P(pt.u + pt.w * 0.4, pt.v + pt.h * 0.25, 0.01);
          c.beginPath();
          c.arc(sx, sy, v.tw * 0.18, 0, Math.PI * 2);
          c.fillStyle = 'rgba(255,214,140,0.95)';
          c.fill();
        }
        this.seasonGlass(pt, P);
        c.restore();
        break;
      }
      case 'wdisc':
      case 'wball': {
        const [sx, sy] = P(pt.u, pt.v, pt.n);
        const col = this.colorFor(def, pt.c);
        c.beginPath();
        if (pt.t === 'wdisc')
          c.ellipse(
            sx,
            sy,
            pt.r * v.tw * 0.36,
            pt.r * v.zs * 0.95,
            side === 'L' ? 0.45 : -0.45,
            0,
            Math.PI * 2,
          );
        else c.arc(sx, sy, pt.r * v.tw * 0.6, 0, Math.PI * 2);
        const g = c.createRadialGradient(sx - 3, sy - 3, 1, sx, sy, pt.r * v.tw * 0.6);
        g.addColorStop(0, shade(col, 1.2));
        g.addColorStop(1, shade(col, 0.85));
        c.fillStyle = g;
        c.fill();
        c.strokeStyle = shade(col, 0.6, 0.4);
        c.lineWidth = 1;
        c.stroke();
        break;
      }
      case 'whands': {
        const [sx, sy] = P(pt.u, pt.v, pt.n);
        const t = this.light.time;
        c.strokeStyle = '#2C354D';
        c.lineCap = 'round';
        const hand = (ang: number, len: number, wdt: number) => {
          const [ex, ey] = P(pt.u + Math.sin(ang) * len, pt.v + Math.cos(ang) * len, pt.n);
          c.lineWidth = wdt;
          c.beginPath();
          c.moveTo(sx, sy);
          c.lineTo(ex, ey);
          c.stroke();
        };
        hand(t * 0.05, pt.r * 0.55, Math.max(1.5, v.tw * 0.03));
        hand(t * 0.6, pt.r * 0.85, Math.max(1, v.tw * 0.018));
        break;
      }
      case 'wleaves': {
        const [x, y, z] = map(pt.u, pt.v, pt.n);
        this.leaves(x, y, z, pt.r, this.colorFor(def, pt.c), pt.count, pt.up);
        if ((pt.up ?? 0) < 0) {
          // Trailing vines
          c.strokeStyle = shade('#6F8C6B', 1, 0.9);
          c.lineWidth = Math.max(1, v.tw * 0.02);
          for (let i = 0; i < 3; i++) {
            const [ax, ay] = v.p(x, y, z);
            c.beginPath();
            c.moveTo(ax + (i - 1) * v.tw * 0.08, ay);
            c.quadraticCurveTo(
              ax + (i - 1) * v.tw * 0.14,
              ay + v.zs * 0.4,
              ax + (i - 1) * v.tw * 0.06 + Math.sin(this.light.time + i) * 2,
              ay + v.zs * (0.6 + i * 0.12),
            );
            c.stroke();
          }
        }
        break;
      }
      case 'wglow': {
        const [sx, sy] = P(pt.u, pt.v, pt.n);
        this.glows.push({ x: sx, y: sy, r: pt.r * v.tw * 0.7, c: pt.c });
        break;
      }
    }
  }

  /** Draw the whole room. Returns draw-ordered list of items for hit-testing (front-most last). */
  drawRoom(
    room: Room,
    opts: {
      hidden?: Set<Placed>;
      showWallGrid?: WallSide | null;
      beforeItems?: () => void;
      holderGlow?: boolean;
      pulse?: number;
      now: number;
      afterHolder?: (p: Placed) => void;
    },
  ): Placed[] {
    this.glows = [];
    this.bounds.clear();
    this.drawShell(room, opts.showWallGrid ?? null);
    this.drawSunbeams(room);
    if (this.season === 'fairy_lights') this.drawGarland(room);
    const order: Placed[] = [];
    const hidden = opts.hidden ?? new Set();
    const bounce = (p: Placed) => {
      if (!p.dropT) return 0;
      const k = (opts.now - p.dropT) / 450;
      if (k >= 1) return 0;
      return Math.abs(Math.sin(k * Math.PI * 2.2)) * (1 - k) * this.view.tw * 0.12;
    };

    // Wall items, sorted per wall side then along the wall.
    const walls = room.wallItems().filter((p) => !hidden.has(p));
    walls.sort((a, b) => (a.wall === b.wall ? a.u - b.u || a.v - b.v : a.wall === 'L' ? -1 : 1));
    for (const p of walls) {
      this.drawWallItem(p.def, p.wall!, p.u, p.v, p.uid, 1, bounce(p) * 0.5);
      order.push(p);
    }
    // Rugs first, then floor items by (gridX + gridY).
    const rugs = room.floorItems().filter((p) => p.def.flat && !hidden.has(p));
    rugs.sort((a, b) => a.x + a.y - (b.x + b.y));
    for (const p of rugs) {
      this.drawItem(p.def, p.rot, p.x, p.y, 0, p.uid);
      order.push(p);
    }
    opts.beforeItems?.();
    const floor = room.floorItems().filter((p) => !p.def.flat && !hidden.has(p));
    // Sort by grid sum of the footprint center so multi-tile items order correctly.
    // Sorted by (gridX + gridY) ascending; multi-tile footprints use a separating-axis
    // check so a 2x1 sofa never pokes through the item in front of it.
    const sorted = depthSort(
      floor,
      (p) => ({
        x0: p.x,
        y0: p.y,
        z0: 0,
        x1: p.x + fw(p.def, p.rot),
        y1: p.y + fd(p.def, p.rot),
        z1: 1,
      }),
      (p) => p.x + p.y,
    );
    for (const p of sorted) {
      const s = 1 + bounce(p) / this.view.tw;
      this.drawItem(p.def, p.rot, p.x, p.y, 0, p.uid, {
        lift: bounce(p),
        scale: s > 1 ? 1 + (s - 1) * 0.3 : 1,
      });
      order.push(p);
      if (opts.afterHolder && p.def.canHoldSurfaceItems) opts.afterHolder(p);
      // surfaceLayer 1 always renders after its parent (surfaceLayer 0).
      const kids = room.children(p).filter((k) => !hidden.has(k));
      kids.sort((a, b) => a.cx + a.cy - (b.cx + b.cy));
      for (const k of kids) {
        this.drawItem(k.def, k.rot, p.x + k.cx, p.y + k.cy, p.def.surfaceHeight ?? 1, k.uid, {
          lift: bounce(k),
        });
        order.push(k);
      }
    }
    return order;
  }

  /** Tint everything drawn so far (golden hour / night), then add lamp glows. */
  applyLighting(alphaScale = 1) {
    const c = this.ctx;
    const L = this.light;
    c.save();
    c.globalCompositeOperation = 'source-atop';
    if (L.night) {
      c.fillStyle = `rgba(30,38,80,${0.28 * alphaScale})`;
      c.fillRect(0, 0, c.canvas.width, c.canvas.height);
    }
    if (L.golden > 0) {
      c.fillStyle = `rgba(${L.tint ?? '255,150,60'},${(L.tintK ?? 0.22) * L.golden * alphaScale})`;
      c.fillRect(0, 0, c.canvas.width, c.canvas.height);
    }
    c.restore();
    const on = L.lampsOn;
    if (on <= 0) return;
    c.save();
    c.globalCompositeOperation = 'lighter';
    for (const g of this.glows) {
      const flick = 0.92 + Math.sin(L.time * 7 + g.x) * 0.04;
      const grad = c.createRadialGradient(g.x, g.y, 0, g.x, g.y, g.r);
      grad.addColorStop(0, `rgba(${g.c},${0.42 * on * flick})`);
      grad.addColorStop(0.4, `rgba(${g.c},${0.16 * on * flick})`);
      grad.addColorStop(1, `rgba(${g.c},0)`);
      c.fillStyle = grad;
      c.beginPath();
      c.arc(g.x, g.y, g.r, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();
  }
}

/** Small standalone thumbnail of one item (for the tray, stamp card and shop). */
export function renderThumb(def: ItemDef, rot: number, size: number, dpr = 1): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = size * dpr;
  cv.height = size * dpr;
  cv.style.width = size + 'px';
  cv.style.height = size + 'px';
  const ctx = cv.getContext('2d')!;
  ctx.scale(dpr, dpr);
  const r = new Renderer(ctx);
  r.light.time = 0;
  if (def.category === 'wall') {
    const span = Math.max(def.width, def.depth) + 0.4;
    r.view.set((size / span) * 1.15, 0, 0);
    const [ax, ay] = r.view.p(def.width / 2, 0, def.depth / 2);
    r.view.ox = size / 2 - ax;
    r.view.oy = size / 2 - ay;
    r.drawWallItem(def, 'R', 0, 0);
  } else {
    const w = fw(def, rot);
    const d = fd(def, rot);
    const span = def.category === 'surface' ? 0.75 : (w + d) / 2 + 0.4;
    const tall =
      def.shape === 'bookshelf' ||
      def.shape === 'grandfather_clock' ||
      def.shape === 'floor_lamp' ||
      def.shape === 'stove'
        ? 1.6
        : def.shape === 'telescope'
          ? 1.3
          : 1;
    r.view.set(size / span / tall, 0, 0);
    const [ax, ay] = r.view.p(w / 2, d / 2, (def.category === 'surface' ? 0.18 : 0.45) * tall);
    r.view.ox = size / 2 - ax;
    r.view.oy = size / 2 - ay;
    r.drawItem(def, rot, 0, 0, 0);
  }
  return cv;
}
