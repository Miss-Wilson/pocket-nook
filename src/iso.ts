// Isometric projection: isoX = (x - y) * tileW / 2, isoY = (x + y) * tileH / 2.
export class View {
  ox = 0;
  oy = 0;
  tw = 64;
  th = 32;
  zs = 36;

  set(tw: number, ox: number, oy: number) {
    this.tw = tw;
    this.th = tw / 2;
    this.zs = tw * 0.56;
    this.ox = ox;
    this.oy = oy;
  }

  /** World (x, y, z) to screen. */
  p(x: number, y: number, z = 0): [number, number] {
    return [this.ox + ((x - y) * this.tw) / 2, this.oy + ((x + y) * this.th) / 2 - z * this.zs];
  }

  /** Screen to world on the horizontal plane at height z. */
  toPlane(sx: number, sy: number, z = 0) {
    const a = (2 * (sx - this.ox)) / this.tw;
    const b = (2 * (sy - this.oy + z * this.zs)) / this.th;
    return { x: (a + b) / 2, y: (b - a) / 2 };
  }

  /** Screen to wall coords (u along the wall, v up). L = plane x=0, R = plane y=0. */
  toWall(side: 'L' | 'R', sx: number, sy: number) {
    const dx = sx - this.ox;
    const dy = sy - this.oy;
    if (side === 'L') {
      const y = (-2 * dx) / this.tw;
      return { u: y, v: ((y * this.th) / 2 - dy) / this.zs };
    }
    const x = (2 * dx) / this.tw;
    return { u: x, v: ((x * this.th) / 2 - dy) / this.zs };
  }

  /** Fit an N x N room with walls of height H into a screen rectangle. */
  fit(left: number, top: number, w: number, h: number, n: number, wallH: number) {
    const slab = 0.35;
    const tw = Math.max(16, Math.min((w * 0.88) / n, (h * 0.82) / (n / 2 + (wallH + slab) * 0.56)));
    this.set(tw, 0, 0);
    const total = n * this.th + (wallH + slab) * this.zs;
    this.ox = left + w / 2;
    this.oy = top + (h - total) / 2 + wallH * this.zs;
  }
}
