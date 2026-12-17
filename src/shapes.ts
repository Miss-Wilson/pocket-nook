// Procedural furniture: each shape is a list of simple parts in the item's local,
// unrotated footprint (W x D tiles, front faces +y). Wall shapes use wall-local
// coords: u along the wall, v up from the floor, n out from the wall.

export type Col = string; // 'main' | 'accent' | 'light' | 'dark' | '#hex'

export type Part =
  | { t: 'box'; x: number; y: number; z: number; w: number; d: number; h: number; c: Col }
  | { t: 'cyl'; x: number; y: number; z: number; r: number; h: number; c: Col }
  | { t: 'cone'; x: number; y: number; z: number; r1: number; r2: number; h: number; c: Col }
  | { t: 'ball'; x: number; y: number; z: number; r: number; c: Col; sq?: number }
  | { t: 'disc'; x: number; y: number; z: number; r: number; c: Col }
  | { t: 'leaves'; x: number; y: number; z: number; r: number; c: Col; n: number; up?: number }
  | { t: 'steam'; x: number; y: number; z: number }
  | { t: 'glow'; x: number; y: number; z: number; r: number; c: string }
  | { t: 'sparkle'; x: number; y: number; z: number; r: number; n: number; c: string }
  | { t: 'flame'; x: number; y: number; z: number }
  | { t: 'cat'; x: number; y: number; z: number }
  | { t: 'tabby'; x: number; y: number; z: number }
  | { t: 'bird'; x: number; y: number; z: number }
  | { t: 'rug'; kind: string }
  | { t: 'handle'; x: number; y: number; z: number }
  | { t: 'disk'; x: number; y: number; z: number; r: number; c: Col; face: 'x' | 'y' };

export type WallPart =
  | { t: 'wbox'; u: number; v: number; n: number; w: number; h: number; th: number; c: Col }
  | {
      t: 'glass';
      u: number;
      v: number;
      w: number;
      h: number;
      kind: 'sky' | 'rain' | 'meadow' | 'stars';
    }
  | { t: 'wdisc'; u: number; v: number; r: number; n: number; c: Col }
  | { t: 'whands'; u: number; v: number; r: number; n: number }
  | { t: 'wleaves'; u: number; v: number; n: number; r: number; c: Col; count: number; up?: number }
  | { t: 'wball'; u: number; v: number; n: number; r: number; c: Col }
  | { t: 'wglow'; u: number; v: number; n: number; r: number; c: string };

const BOOK_COLS = ['#D47A5E', '#8FA98B', '#2C354D', '#E0B354', '#E2A3A0', '#6E4A35', '#4A5675'];

function legs(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  h: number,
  s = 0.07,
  c: Col = 'accent',
): Part[] {
  return [
    { t: 'box', x: x0, y: y0, z: 0, w: s, d: s, h, c },
    { t: 'box', x: x1 - s, y: y0, z: 0, w: s, d: s, h, c },
    { t: 'box', x: x0, y: y1 - s, z: 0, w: s, d: s, h, c },
    { t: 'box', x: x1 - s, y: y1 - s, z: 0, w: s, d: s, h, c },
  ];
}

export function floorParts(shape: string): Part[] {
  switch (shape) {
    case 'rug':
      return [{ t: 'rug', kind: 'stripe' }];
    case 'round_rug':
      return [{ t: 'rug', kind: 'round' }];
    case 'quilt_rug':
      return [{ t: 'rug', kind: 'quilt' }];
    case 'armchair':
      return [
        { t: 'box', x: 0.08, y: 0.05, z: 0, w: 0.84, d: 0.2, h: 1.0, c: 'main' },
        { t: 'box', x: 0.06, y: 0.25, z: 0, w: 0.2, d: 0.68, h: 0.6, c: 'accent' },
        { t: 'box', x: 0.26, y: 0.25, z: 0, w: 0.48, d: 0.68, h: 0.38, c: 'main' },
        { t: 'box', x: 0.28, y: 0.3, z: 0.38, w: 0.44, d: 0.6, h: 0.1, c: 'light' },
        { t: 'box', x: 0.74, y: 0.25, z: 0, w: 0.2, d: 0.68, h: 0.6, c: 'accent' },
      ];
    case 'sofa':
      return [
        { t: 'box', x: 0.02, y: 0.05, z: 0, w: 1.96, d: 0.19, h: 0.92, c: 'main' },
        { t: 'box', x: 0.02, y: 0.24, z: 0, w: 0.2, d: 0.68, h: 0.55, c: 'accent' },
        { t: 'box', x: 0.22, y: 0.24, z: 0, w: 1.56, d: 0.68, h: 0.34, c: 'main' },
        { t: 'box', x: 0.25, y: 0.3, z: 0.34, w: 0.74, d: 0.6, h: 0.12, c: 'light' },
        { t: 'box', x: 1.01, y: 0.3, z: 0.34, w: 0.74, d: 0.6, h: 0.12, c: 'light' },
        { t: 'box', x: 1.78, y: 0.24, z: 0, w: 0.2, d: 0.68, h: 0.55, c: 'accent' },
      ];
    case 'bookshelf': {
      const p: Part[] = [{ t: 'box', x: 0.05, y: 0.08, z: 0, w: 1.9, d: 0.78, h: 2.0, c: 'main' }];
      let k = 0;
      for (const z of [0.12, 0.75, 1.38]) {
        let x = 0.15;
        while (x < 1.75) {
          const w = 0.1 + ((k * 37) % 5) * 0.02;
          const h = 0.38 + ((k * 13) % 4) * 0.05;
          p.push({ t: 'box', x, y: 0.86, z, w, d: 0.08, h, c: BOOK_COLS[k % BOOK_COLS.length]! });
          x += w + 0.03;
          k++;
          if (k % 7 === 3) x += 0.18;
        }
      }
      return p;
    }
    case 'side_table':
      return [
        ...legs(0.18, 0.18, 0.82, 0.82, 0.82),
        { t: 'box', x: 0.1, y: 0.1, z: 0.8, w: 0.8, d: 0.8, h: 0.1, c: 'main' },
      ];
    case 'low_table':
      return [
        ...legs(0.15, 0.15, 1.85, 0.85, 0.45),
        { t: 'box', x: 0.08, y: 0.1, z: 0.45, w: 1.84, d: 0.8, h: 0.1, c: 'main' },
      ];
    case 'desk':
      return [
        ...legs(0.1, 0.12, 0.9, 0.88, 0.95),
        { t: 'box', x: 1.25, y: 0.14, z: 0, w: 0.65, d: 0.72, h: 0.95, c: 'accent' },
        { t: 'box', x: 1.33, y: 0.86, z: 0.55, w: 0.5, d: 0.04, h: 0.25, c: 'main' },
        { t: 'box', x: 0.05, y: 0.1, z: 0.95, w: 1.9, d: 0.8, h: 0.1, c: 'main' },
      ];
    case 'dresser':
      return [
        { t: 'box', x: 0.05, y: 0.1, z: 0, w: 1.9, d: 0.8, h: 1.2, c: 'main' },
        { t: 'box', x: 0.15, y: 0.9, z: 0.12, w: 0.8, d: 0.04, h: 0.45, c: 'light' },
        { t: 'box', x: 1.05, y: 0.9, z: 0.12, w: 0.8, d: 0.04, h: 0.45, c: 'light' },
        { t: 'box', x: 0.15, y: 0.9, z: 0.65, w: 1.7, d: 0.04, h: 0.42, c: 'light' },
        { t: 'box', x: 0.5, y: 0.94, z: 0.3, w: 0.08, d: 0.04, h: 0.08, c: '#E0B354' },
        { t: 'box', x: 1.42, y: 0.94, z: 0.3, w: 0.08, d: 0.04, h: 0.08, c: '#E0B354' },
        { t: 'box', x: 0.96, y: 0.94, z: 0.82, w: 0.08, d: 0.04, h: 0.08, c: '#E0B354' },
      ];
    case 'bed':
      return [
        { t: 'box', x: 0.05, y: 0.02, z: 0, w: 1.9, d: 0.14, h: 1.05, c: 'accent' },
        { t: 'box', x: 0.05, y: 0.16, z: 0, w: 1.9, d: 1.79, h: 0.32, c: 'accent' },
        { t: 'box', x: 0.1, y: 0.18, z: 0.32, w: 1.8, d: 1.72, h: 0.18, c: '#FBF7F0' },
        { t: 'box', x: 0.3, y: 0.25, z: 0.5, w: 1.4, d: 0.38, h: 0.14, c: '#FFFFFF' },
        { t: 'box', x: 0.08, y: 0.75, z: 0.34, w: 1.84, d: 1.18, h: 0.22, c: 'main' },
      ];
    case 'tall_plant':
      return [
        { t: 'cyl', x: 0.5, y: 0.5, z: 0, r: 0.24, h: 0.42, c: 'main' },
        { t: 'box', x: 0.47, y: 0.47, z: 0.4, w: 0.06, d: 0.06, h: 0.7, c: '#6E4A35' },
        { t: 'leaves', x: 0.5, y: 0.5, z: 0.75, r: 0.42, c: '#8FA98B', n: 9, up: 0.9 },
      ];
    case 'fern':
      return [
        { t: 'cyl', x: 0.5, y: 0.5, z: 0, r: 0.22, h: 0.3, c: 'main' },
        { t: 'leaves', x: 0.5, y: 0.5, z: 0.3, r: 0.5, c: '#6F8C6B', n: 12, up: 0.5 },
      ];
    case 'cushion':
      return [
        { t: 'box', x: 0.12, y: 0.12, z: 0, w: 0.76, d: 0.76, h: 0.2, c: 'main' },
        { t: 'box', x: 0.18, y: 0.18, z: 0.2, w: 0.64, d: 0.64, h: 0.05, c: 'light' },
      ];
    case 'stool':
      return [
        { t: 'box', x: 0.3, y: 0.3, z: 0, w: 0.07, d: 0.07, h: 0.6, c: 'accent' },
        { t: 'box', x: 0.63, y: 0.3, z: 0, w: 0.07, d: 0.07, h: 0.6, c: 'accent' },
        { t: 'box', x: 0.46, y: 0.63, z: 0, w: 0.07, d: 0.07, h: 0.6, c: 'accent' },
        { t: 'cyl', x: 0.5, y: 0.5, z: 0.6, r: 0.36, h: 0.1, c: 'main' },
      ];
    case 'floor_lamp':
      return [
        { t: 'cyl', x: 0.5, y: 0.5, z: 0, r: 0.2, h: 0.05, c: '#41464F' },
        { t: 'box', x: 0.47, y: 0.47, z: 0.05, w: 0.06, d: 0.06, h: 1.45, c: '#41464F' },
        { t: 'cone', x: 0.5, y: 0.5, z: 1.4, r1: 0.3, r2: 0.17, h: 0.4, c: 'main' },
        { t: 'glow', x: 0.5, y: 0.5, z: 1.45, r: 1.9, c: '255,214,140' },
      ];
    case 'cat':
      return [{ t: 'cat', x: 0.5, y: 0.5, z: 0 }];
    case 'tabby':
      return [{ t: 'tabby', x: 0.5, y: 0.5, z: 0 }];
    case 'bird':
      return [{ t: 'bird', x: 0.5, y: 0.5, z: 0 }];
    case 'grandfather_clock':
      return [
        { t: 'box', x: 0.18, y: 0.2, z: 0, w: 0.64, d: 0.6, h: 2.3, c: 'main' },
        { t: 'box', x: 0.14, y: 0.16, z: 2.3, w: 0.72, d: 0.68, h: 0.14, c: 'accent' },
        { t: 'disk', x: 0.5, y: 0.8, z: 1.85, r: 0.22, c: '#FBF7F0', face: 'y' },
        { t: 'box', x: 0.3, y: 0.8, z: 0.35, w: 0.4, d: 0.03, h: 1.1, c: '#E0B354' },
      ];
    case 'counter':
      return [
        { t: 'box', x: 0.05, y: 0.12, z: 0, w: 1.9, d: 0.78, h: 1.15, c: 'main' },
        { t: 'box', x: 0.1, y: 0.9, z: 0.15, w: 1.8, d: 0.03, h: 0.85, c: 'accent' },
        { t: 'box', x: 0.0, y: 0.06, z: 1.15, w: 2.0, d: 0.9, h: 0.1, c: '#E8D5BE' },
      ];
    case 'stove':
      return [
        { t: 'box', x: 0.15, y: 0.15, z: 0, w: 0.7, d: 0.7, h: 0.8, c: 'main' },
        { t: 'box', x: 0.3, y: 0.85, z: 0.18, w: 0.4, d: 0.03, h: 0.35, c: '#F2A65A' },
        { t: 'cyl', x: 0.5, y: 0.4, z: 0.8, r: 0.1, h: 1.6, c: 'accent' },
        { t: 'glow', x: 0.5, y: 0.9, z: 0.35, r: 1.4, c: '255,160,90' },
      ];
    case 'log_basket':
      return [
        { t: 'cyl', x: 0.5, y: 0.5, z: 0, r: 0.34, h: 0.35, c: 'main' },
        { t: 'box', x: 0.25, y: 0.3, z: 0.3, w: 0.5, d: 0.16, h: 0.16, c: '#8A5F45' },
        { t: 'box', x: 0.3, y: 0.5, z: 0.32, w: 0.45, d: 0.16, h: 0.16, c: '#A87C5C' },
      ];
    // ---- Starlight Observatory / Sunlit Greenhouse heroes ----
    // Every part is flush and non-overlapping (or separated on one axis) so the
    // separating-axis depth sort orders it correctly on all four rotations.
    case 'telescope':
      return [
        { t: 'cyl', x: 0.5, y: 0.5, z: 0, r: 0.24, h: 0.06, c: '#41464F' },
        { t: 'box', x: 0.46, y: 0.46, z: 0.06, w: 0.08, d: 0.08, h: 0.9, c: '#41464F' },
        { t: 'box', x: 0.42, y: 0.4, z: 0.96, w: 0.16, d: 0.18, h: 0.1, c: 'accent' },
        { t: 'box', x: 0.46, y: 0.04, z: 1.1, w: 0.08, d: 0.08, h: 0.08, c: '#2C354D' },
        { t: 'box', x: 0.42, y: 0.12, z: 1.06, w: 0.16, d: 0.36, h: 0.16, c: 'accent' },
        { t: 'box', x: 0.4, y: 0.48, z: 1.14, w: 0.2, d: 0.4, h: 0.2, c: 'main' },
        { t: 'disk', x: 0.5, y: 0.88, z: 1.24, r: 0.09, c: '#BFD6F0', face: 'y' },
      ];
    case 'potting_bench':
      return [
        ...legs(0.1, 0.12, 1.9, 0.88, 0.95),
        { t: 'box', x: 0.17, y: 0.19, z: 0.25, w: 1.66, d: 0.62, h: 0.06, c: 'accent' },
        { t: 'cyl', x: 0.55, y: 0.5, z: 0.31, r: 0.13, h: 0.2, c: '#C9714F' },
        { t: 'cyl', x: 1.35, y: 0.5, z: 0.31, r: 0.15, h: 0.18, c: '#D47A5E' },
        { t: 'leaves', x: 0.55, y: 0.5, z: 0.51, r: 0.15, c: '#6F8C6B', n: 6, up: 0.15 },
        { t: 'leaves', x: 1.35, y: 0.5, z: 0.49, r: 0.17, c: '#8FA98B', n: 7, up: 0.15 },
        { t: 'box', x: 0.05, y: 0.1, z: 0.95, w: 1.9, d: 0.8, h: 0.08, c: 'main' },
      ];
    case 'terracotta_cluster':
      return [
        { t: 'cyl', x: 0.3, y: 0.32, z: 0, r: 0.17, h: 0.3, c: 'main' },
        { t: 'cyl', x: 0.7, y: 0.38, z: 0, r: 0.14, h: 0.22, c: '#D47A5E' },
        { t: 'cyl', x: 0.5, y: 0.74, z: 0, r: 0.15, h: 0.25, c: 'accent' },
        { t: 'leaves', x: 0.3, y: 0.32, z: 0.3, r: 0.2, c: '#6F8C6B', n: 8, up: 0.5 },
        { t: 'leaves', x: 0.7, y: 0.38, z: 0.22, r: 0.16, c: '#8FA98B', n: 6, up: 0.25 },
        { t: 'leaves', x: 0.5, y: 0.74, z: 0.25, r: 0.18, c: '#A9C49A', n: 7, up: 0.3 },
      ];
    // ---- surface items (drawn on top of a parent) ----
    case 'star_globe':
      return [
        { t: 'cyl', x: 0.5, y: 0.5, z: 0, r: 0.14, h: 0.05, c: '#C9A45C' },
        { t: 'box', x: 0.47, y: 0.47, z: 0.05, w: 0.06, d: 0.06, h: 0.07, c: '#8E7446' },
        { t: 'ball', x: 0.5, y: 0.5, z: 0.12, r: 0.19, c: 'main' },
        { t: 'sparkle', x: 0.5, y: 0.5, z: 0.31, r: 0.15, n: 7, c: '255,236,180' },
      ];
    case 'moon_lamp':
      return [
        { t: 'cyl', x: 0.5, y: 0.5, z: 0, r: 0.15, h: 0.05, c: '#8A5F45' },
        { t: 'box', x: 0.47, y: 0.47, z: 0.05, w: 0.06, d: 0.06, h: 0.08, c: '#41464F' },
        { t: 'ball', x: 0.5, y: 0.5, z: 0.13, r: 0.21, c: 'main' },
        { t: 'glow', x: 0.5, y: 0.5, z: 0.34, r: 1.5, c: '225,225,255' },
        { t: 'sparkle', x: 0.5, y: 0.5, z: 0.34, r: 0.3, n: 4, c: '235,240,255' },
      ];
    case 'watering_can':
      return [
        { t: 'cyl', x: 0.45, y: 0.5, z: 0, r: 0.15, h: 0.2, c: 'main' },
        { t: 'box', x: 0.6, y: 0.47, z: 0.06, w: 0.12, d: 0.06, h: 0.06, c: 'accent' },
        { t: 'box', x: 0.72, y: 0.47, z: 0.12, w: 0.1, d: 0.06, h: 0.06, c: 'accent' },
        { t: 'box', x: 0.82, y: 0.46, z: 0.18, w: 0.07, d: 0.08, h: 0.08, c: '#C9A45C' },
        { t: 'box', x: 0.36, y: 0.48, z: 0.2, w: 0.04, d: 0.04, h: 0.12, c: 'accent' },
        { t: 'box', x: 0.5, y: 0.48, z: 0.2, w: 0.04, d: 0.04, h: 0.12, c: 'accent' },
        { t: 'box', x: 0.36, y: 0.48, z: 0.32, w: 0.18, d: 0.04, h: 0.04, c: 'accent' },
      ];
    case 'teacup':
      return [
        { t: 'disc', x: 0.5, y: 0.5, z: 0, r: 0.24, c: '#FFFFFF' },
        { t: 'cyl', x: 0.5, y: 0.5, z: 0.02, r: 0.13, h: 0.16, c: 'main' },
        { t: 'disc', x: 0.5, y: 0.5, z: 0.17, r: 0.11, c: '#9C6B45' },
        { t: 'handle', x: 0.5, y: 0.5, z: 0.1 },
        { t: 'steam', x: 0.5, y: 0.5, z: 0.2 },
      ];
    case 'matcha':
      return [
        { t: 'disc', x: 0.5, y: 0.5, z: 0, r: 0.3, c: '#E8D5BE' },
        { t: 'cyl', x: 0.42, y: 0.5, z: 0.02, r: 0.15, h: 0.12, c: 'main' },
        { t: 'disc', x: 0.42, y: 0.5, z: 0.14, r: 0.12, c: '#9BC47A' },
        { t: 'cyl', x: 0.72, y: 0.55, z: 0.02, r: 0.05, h: 0.18, c: '#E0B354' },
        { t: 'steam', x: 0.42, y: 0.5, z: 0.16 },
      ];
    case 'succulent':
      return [
        { t: 'cyl', x: 0.5, y: 0.5, z: 0, r: 0.15, h: 0.16, c: 'main' },
        { t: 'leaves', x: 0.5, y: 0.5, z: 0.16, r: 0.2, c: '#8FA98B', n: 7, up: 0.2 },
      ];
    case 'bonsai':
      return [
        { t: 'box', x: 0.25, y: 0.3, z: 0, w: 0.5, d: 0.4, h: 0.12, c: 'main' },
        { t: 'box', x: 0.47, y: 0.47, z: 0.12, w: 0.06, d: 0.06, h: 0.25, c: '#6E4A35' },
        { t: 'leaves', x: 0.5, y: 0.5, z: 0.3, r: 0.28, c: '#6F8C6B', n: 7, up: 0.15 },
      ];
    case 'books':
      return [
        { t: 'box', x: 0.2, y: 0.25, z: 0, w: 0.6, d: 0.45, h: 0.1, c: '#D47A5E' },
        { t: 'box', x: 0.24, y: 0.22, z: 0.1, w: 0.55, d: 0.48, h: 0.09, c: 'main' },
        { t: 'box', x: 0.18, y: 0.28, z: 0.19, w: 0.58, d: 0.42, h: 0.1, c: '#8FA98B' },
      ];
    case 'candle':
      return [
        { t: 'disc', x: 0.5, y: 0.5, z: 0, r: 0.18, c: '#E0B354' },
        { t: 'cyl', x: 0.5, y: 0.5, z: 0.02, r: 0.1, h: 0.28, c: 'main' },
        { t: 'flame', x: 0.5, y: 0.5, z: 0.3 },
        { t: 'glow', x: 0.5, y: 0.5, z: 0.35, r: 1.1, c: '255,200,120' },
      ];
    case 'record_player':
      return [
        { t: 'box', x: 0.12, y: 0.15, z: 0, w: 0.76, d: 0.7, h: 0.16, c: 'main' },
        { t: 'disc', x: 0.45, y: 0.5, z: 0.17, r: 0.26, c: '#222222' },
        { t: 'disc', x: 0.45, y: 0.5, z: 0.18, r: 0.08, c: '#D47A5E' },
        { t: 'box', x: 0.75, y: 0.25, z: 0.16, w: 0.04, d: 0.4, h: 0.05, c: '#C9C9C9' },
      ];
    case 'gramophone':
      return [
        { t: 'box', x: 0.2, y: 0.2, z: 0, w: 0.6, d: 0.6, h: 0.22, c: '#8A5F45' },
        { t: 'box', x: 0.47, y: 0.47, z: 0.22, w: 0.06, d: 0.06, h: 0.25, c: 'accent' },
        { t: 'cone', x: 0.5, y: 0.55, z: 0.45, r1: 0.08, r2: 0.34, h: 0.35, c: 'main' },
      ];
    case 'vase':
      return [
        { t: 'cyl', x: 0.5, y: 0.5, z: 0, r: 0.12, h: 0.3, c: 'main' },
        { t: 'ball', x: 0.42, y: 0.5, z: 0.38, r: 0.07, c: '#E2A3A0' },
        { t: 'ball', x: 0.56, y: 0.45, z: 0.45, r: 0.07, c: '#E0B354' },
        { t: 'ball', x: 0.52, y: 0.58, z: 0.34, r: 0.07, c: '#FFFFFF' },
        { t: 'ball', x: 0.6, y: 0.6, z: 0.42, r: 0.06, c: '#D47A5E' },
      ];
    case 'mushroom_lamp':
      return [
        { t: 'cyl', x: 0.5, y: 0.5, z: 0, r: 0.08, h: 0.25, c: '#F3E9DA' },
        { t: 'ball', x: 0.5, y: 0.5, z: 0.18, r: 0.22, c: 'main', sq: 0.55 },
        { t: 'glow', x: 0.5, y: 0.5, z: 0.3, r: 1.2, c: '255,190,150' },
      ];
  }
  return [{ t: 'box', x: 0.15, y: 0.15, z: 0, w: 0.7, d: 0.7, h: 0.6, c: 'main' }];
}

export function wallParts(shape: string): WallPart[] {
  switch (shape) {
    case 'window':
    case 'rain_window':
      return [
        { t: 'glass', u: 0.15, v: 0.15, w: 1.7, h: 1.7, kind: shape === 'window' ? 'sky' : 'rain' },
        { t: 'wbox', u: 0.05, v: 0.05, n: 0, w: 1.9, h: 0.12, th: 0.1, c: 'main' },
        { t: 'wbox', u: 0.05, v: 1.83, n: 0, w: 1.9, h: 0.12, th: 0.1, c: 'main' },
        { t: 'wbox', u: 0.05, v: 0.05, n: 0, w: 0.12, h: 1.9, th: 0.1, c: 'main' },
        { t: 'wbox', u: 1.83, v: 0.05, n: 0, w: 0.12, h: 1.9, th: 0.1, c: 'main' },
        { t: 'wbox', u: 0.96, v: 0.1, n: 0, w: 0.08, h: 1.8, th: 0.06, c: 'main' },
        { t: 'wbox', u: 0.1, v: 0.96, n: 0, w: 1.8, h: 0.08, th: 0.06, c: 'main' },
        { t: 'wbox', u: -0.05, v: -0.05, n: 0, w: 2.1, h: 0.1, th: 0.3, c: 'accent' },
      ];
    case 'painting':
      return [
        { t: 'wbox', u: 0.1, v: 0.12, n: 0, w: 1.8, h: 0.8, th: 0.06, c: 'main' },
        { t: 'glass', u: 0.2, v: 0.2, w: 1.6, h: 0.64, kind: 'meadow' },
      ];
    case 'clock':
      return [
        { t: 'wdisc', u: 0.5, v: 0.5, r: 0.36, n: 0.04, c: 'main' },
        { t: 'wdisc', u: 0.5, v: 0.5, r: 0.28, n: 0.07, c: '#FBF7F0' },
        { t: 'whands', u: 0.5, v: 0.5, r: 0.24, n: 0.08 },
      ];
    case 'hanging_plant':
      return [
        { t: 'wbox', u: 0.48, v: 0.75, n: 0.05, w: 0.04, h: 0.25, th: 0.04, c: '#8A5F45' },
        { t: 'wball', u: 0.5, v: 0.5, n: 0.3, r: 0.18, c: '#D47A5E' },
        { t: 'wleaves', u: 0.5, v: 0.5, n: 0.3, r: 0.32, c: 'main', count: 9, up: -0.35 },
      ];
    case 'wall_shelf':
      return [
        { t: 'wbox', u: 0.05, v: 0.3, n: 0, w: 1.9, h: 0.08, th: 0.32, c: 'main' },
        { t: 'wbox', u: 0.2, v: 0.38, n: 0.05, w: 0.1, h: 0.42, th: 0.22, c: '#D47A5E' },
        { t: 'wbox', u: 0.32, v: 0.38, n: 0.05, w: 0.1, h: 0.36, th: 0.22, c: '#2C354D' },
        { t: 'wbox', u: 0.44, v: 0.38, n: 0.05, w: 0.08, h: 0.4, th: 0.22, c: '#E0B354' },
        { t: 'wball', u: 1.4, v: 0.38, n: 0.16, r: 0.12, c: '#C89D7C' },
        { t: 'wleaves', u: 1.4, v: 0.55, n: 0.16, r: 0.2, c: '#8FA98B', count: 6, up: 0.1 },
      ];
    case 'noren':
      return [
        { t: 'wbox', u: 0.05, v: 0.88, n: 0.02, w: 1.9, h: 0.06, th: 0.08, c: '#8A5F45' },
        { t: 'wbox', u: 0.12, v: 0.05, n: 0.06, w: 0.86, h: 0.83, th: 0.03, c: 'main' },
        { t: 'wbox', u: 1.02, v: 0.05, n: 0.06, w: 0.86, h: 0.83, th: 0.03, c: 'main' },
        { t: 'wdisc', u: 1.0, v: 0.5, r: 0.2, n: 0.1, c: '#F3E9DA' },
      ];
    case 'constellation':
      return [
        { t: 'wbox', u: 0.1, v: 0.1, n: 0, w: 1.8, h: 0.84, th: 0.06, c: 'main' },
        { t: 'glass', u: 0.18, v: 0.18, w: 1.64, h: 0.68, kind: 'stars' },
      ];
    case 'hanging_vine':
      return [
        { t: 'wbox', u: 0.08, v: 1.84, n: 0.02, w: 0.84, h: 0.06, th: 0.1, c: '#8A5F45' },
        { t: 'wleaves', u: 0.5, v: 1.62, n: 0.12, r: 0.32, c: 'main', count: 9, up: -0.3 },
        { t: 'wleaves', u: 0.34, v: 1.12, n: 0.12, r: 0.25, c: 'accent', count: 7, up: -0.3 },
        { t: 'wleaves', u: 0.64, v: 0.62, n: 0.12, r: 0.21, c: 'main', count: 6, up: -0.2 },
        { t: 'wball', u: 0.42, v: 1.4, n: 0.16, r: 0.05, c: '#D47A5E' },
        { t: 'wball', u: 0.6, v: 0.92, n: 0.16, r: 0.045, c: '#E0B354' },
        { t: 'wball', u: 0.52, v: 0.42, n: 0.16, r: 0.04, c: '#D47A5E' },
      ];
    case 'lantern':
      return [
        { t: 'wbox', u: 0.47, v: 0.85, n: 0.25, w: 0.06, h: 0.15, th: 0.06, c: '#2C354D' },
        { t: 'wball', u: 0.5, v: 0.5, n: 0.3, r: 0.28, c: 'main' },
        { t: 'wglow', u: 0.5, v: 0.5, n: 0.3, r: 1.6, c: '255,205,150' },
      ];
  }
  return [{ t: 'wbox', u: 0.1, v: 0.1, n: 0, w: 0.8, h: 0.8, th: 0.1, c: 'main' }];
}
