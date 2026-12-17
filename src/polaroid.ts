// Cosmetic Polaroid styles: a frame around the photo and a lighting filter over it.
// One canvas renderer is used for the on-screen Polaroid and for the shared image,
// so what you pick is exactly what you share. Pure drawing: no game state.
import { seededRng } from './config';

export type FrameId = 'classic' | 'washi' | 'kraft' | 'gold';
export type FilterId = 'natural' | 'warm' | 'rainy' | 'midnight';

export const FRAMES: { id: FrameId; label: string; swatch: string }[] = [
  { id: 'classic', label: 'Classic Cream', swatch: '#FFFDF7' },
  { id: 'washi', label: 'Washi Tape', swatch: 'linear-gradient(135deg,#E2A3A0 50%,#A9C49A 50%)' },
  { id: 'kraft', label: 'Kraft Paper', swatch: '#C9A57B' },
  { id: 'gold', label: 'Minimal Gold', swatch: 'linear-gradient(135deg,#F1D38A,#C9A24A)' },
];
export const FILTERS: { id: FilterId; label: string; swatch: string }[] = [
  { id: 'natural', label: 'Natural', swatch: 'linear-gradient(135deg,#A9D2EC,#F3E6D4)' },
  { id: 'warm', label: 'Warm Film', swatch: 'linear-gradient(135deg,#F6B77A,#E08A4A)' },
  { id: 'rainy', label: 'Rainy Glass', swatch: 'linear-gradient(135deg,#B7C6D9,#7F93AE)' },
  { id: 'midnight', label: 'Midnight Blue', swatch: 'linear-gradient(135deg,#4A5675,#1C2236)' },
];

const isFrame = (v: unknown): v is FrameId => FRAMES.some((f) => f.id === v);
const isFilter = (v: unknown): v is FilterId => FILTERS.some((f) => f.id === v);
export const frameOf = (v: unknown): FrameId => (isFrame(v) ? v : 'classic');
export const filterOf = (v: unknown): FilterId => (isFilter(v) ? v : 'natural');

export interface PolaroidLook {
  /** The plain photo (JPEG data URL from the snapshot). */
  img: string;
  caption: string;
  frame?: FrameId;
  filter?: FilterId;
  /** Seeds droplets, grain and tape so a Polaroid always looks the same. */
  seed: string;
}

// Photo is 300 x 220 (see snapshot() in main.ts); the card adds the border and caption strip.
const PW = 300;
const PH = 220;
const SIDE = 18;
const BOTTOM = 62;
export const CARD_W = PW + SIDE * 2;
export const CARD_H = PH + SIDE + BOTTOM;

const images = new Map<string, Promise<HTMLImageElement>>();
function loadImage(src: string): Promise<HTMLImageElement> {
  let p = images.get(src);
  if (!p) {
    p = new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => rej(new Error('image failed to load'));
      im.src = src;
    });
    images.set(src, p);
    if (images.size > 40) images.delete(images.keys().next().value!);
  }
  return p;
}

let fontsReady: Promise<unknown> | null = null;
function fonts() {
  fontsReady ??= Promise.all([
    document.fonts?.load('600 22px Fraunces').catch(() => null),
    document.fonts?.load('800 14px Nunito').catch(() => null),
  ]);
  return fontsReady;
}

/** Draw the styled Polaroid card onto a new canvas (scale 2 for crisp share images). */
export async function renderPolaroid(look: PolaroidLook, scale = 2): Promise<HTMLCanvasElement> {
  const [im] = await Promise.all([loadImage(look.img), fonts()]);
  const cv = document.createElement('canvas');
  cv.width = CARD_W * scale;
  cv.height = CARD_H * scale;
  const c = cv.getContext('2d')!;
  c.scale(scale, scale);
  const frame = frameOf(look.frame);
  const filter = filterOf(look.filter);
  const rng = seededRng('polaroid-' + look.seed);
  drawCard(c, frame, rng);
  c.save();
  c.beginPath();
  c.rect(SIDE, SIDE, PW, PH);
  c.clip();
  c.drawImage(im, SIDE, SIDE, PW, PH);
  drawFilter(c, filter, SIDE, SIDE, PW, PH, rng);
  c.restore();
  drawFrameDetails(c, frame, rng);
  drawCaption(c, frame, look.caption);
  return cv;
}

/** Styled card as a data URL (cached per look), for <img> tags. */
const urls = new Map<string, Promise<string>>();
export function polaroidUrl(look: PolaroidLook, scale = 2): Promise<string> {
  const key = [look.seed, frameOf(look.frame), filterOf(look.filter), scale, look.caption].join(
    '|',
  );
  let p = urls.get(key);
  if (!p) {
    p = renderPolaroid(look, scale).then((cv) => cv.toDataURL('image/jpeg', 0.86));
    p.catch(() => urls.delete(key));
    urls.set(key, p);
    if (urls.size > 80) urls.delete(urls.keys().next().value!);
  }
  return p;
}

/** Styled card as a JPEG Blob for sharing. */
export async function polaroidBlob(look: PolaroidLook): Promise<Blob | null> {
  const cv = await renderPolaroid(look, 2);
  return new Promise((res) => cv.toBlob((b) => res(b), 'image/jpeg', 0.9));
}

// ---------------------------------------------------------------- frames
function drawCard(c: CanvasRenderingContext2D, frame: FrameId, rng: () => number) {
  const bg: Record<FrameId, string> = {
    classic: '#FFFDF7',
    washi: '#FFFBF2',
    kraft: '#C9A57B',
    gold: '#FFFFFF',
  };
  c.fillStyle = bg[frame];
  c.fillRect(0, 0, CARD_W, CARD_H);
  if (frame === 'kraft') {
    // Paper fibres
    for (let i = 0; i < 260; i++) {
      const x = rng() * CARD_W;
      const y = rng() * CARD_H;
      const a = rng() * Math.PI;
      const l = 2 + rng() * 6;
      c.strokeStyle = rng() < 0.5 ? 'rgba(120,85,50,0.22)' : 'rgba(240,215,175,0.3)';
      c.lineWidth = 0.7;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      c.stroke();
    }
  } else {
    // Faint paper tooth
    for (let i = 0; i < 120; i++) {
      c.fillStyle = 'rgba(120,100,80,0.05)';
      c.fillRect(rng() * CARD_W, rng() * CARD_H, 1, 1);
    }
  }
  c.strokeStyle = 'rgba(0,0,0,0.08)';
  c.lineWidth = 1;
  c.strokeRect(0.5, 0.5, CARD_W - 1, CARD_H - 1);
}

function drawFrameDetails(c: CanvasRenderingContext2D, frame: FrameId, rng: () => number) {
  // Photo edge
  c.strokeStyle =
    frame === 'kraft' ? 'rgba(90,60,35,0.55)' : frame === 'gold' ? '#C9A24A' : 'rgba(0,0,0,0.12)';
  c.lineWidth = frame === 'gold' ? 1.5 : 1;
  c.strokeRect(SIDE - 0.5, SIDE - 0.5, PW + 1, PH + 1);
  if (frame === 'gold') {
    const g = c.createLinearGradient(0, 0, CARD_W, CARD_H);
    g.addColorStop(0, '#F1D38A');
    g.addColorStop(0.5, '#C9A24A');
    g.addColorStop(1, '#E8C778');
    c.strokeStyle = g;
    c.lineWidth = 2;
    c.strokeRect(6, 6, CARD_W - 12, CARD_H - 12);
  }
  if (frame === 'washi') {
    tape(c, 34, 14, -0.32, '226,163,160', rng);
    tape(c, CARD_W - 34, 14, 0.28, '169,196,154', rng);
  }
}

function tape(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  a: number,
  rgb: string,
  rng: () => number,
) {
  const w = 92;
  const h = 26;
  c.save();
  c.translate(x, y);
  c.rotate(a);
  // Torn, zig-zag ends
  c.beginPath();
  c.moveTo(-w / 2, -h / 2);
  c.lineTo(w / 2, -h / 2);
  for (let i = 0; i <= 6; i++) c.lineTo(w / 2 + (i % 2 ? 3 : 0), -h / 2 + (h * i) / 6);
  c.lineTo(-w / 2, h / 2);
  for (let i = 6; i >= 0; i--) c.lineTo(-w / 2 - (i % 2 ? 3 : 0), -h / 2 + (h * i) / 6);
  c.closePath();
  c.fillStyle = `rgba(${rgb},0.78)`;
  c.fill();
  c.clip();
  // Little pattern: diagonal stripes or dots
  c.fillStyle = 'rgba(255,255,255,0.35)';
  if (rng() < 0.5) {
    for (let i = -w; i < w; i += 9) {
      c.beginPath();
      c.moveTo(i, -h);
      c.lineTo(i + 4, -h);
      c.lineTo(i + 4 + h * 2, h);
      c.lineTo(i + h * 2, h);
      c.closePath();
      c.fill();
    }
  } else {
    for (let ix = -w / 2 + 5; ix < w / 2; ix += 10)
      for (let iy = -h / 2 + 5; iy < h / 2; iy += 8) {
        c.beginPath();
        c.arc(ix + ((iy / 8) % 2) * 5, iy, 1.6, 0, Math.PI * 2);
        c.fill();
      }
  }
  c.restore();
}

function drawCaption(c: CanvasRenderingContext2D, frame: FrameId, text: string) {
  const y = SIDE + PH + BOTTOM / 2 + 2;
  c.save();
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  if (frame === 'gold') {
    c.font = '800 13px Nunito, sans-serif';
    c.fillStyle = '#9A7A3A';
    const s = text.toUpperCase();
    // Letter-spaced small caps
    const chars = [...s];
    const widths = chars.map((ch) => c.measureText(ch).width + 2);
    let x = CARD_W / 2 - widths.reduce((a, b) => a + b, 0) / 2;
    c.textAlign = 'left';
    chars.forEach((ch, i) => {
      c.fillText(ch, x, y);
      x += widths[i]!;
    });
  } else {
    c.font = '600 21px Fraunces, Georgia, serif';
    c.fillStyle = frame === 'kraft' ? '#4E3826' : frame === 'washi' ? '#7A5A52' : '#5A4636';
    let s = text;
    while (c.measureText(s).width > CARD_W - 40 && s.length > 4) s = s.slice(0, -2) + '…';
    c.fillText(s, CARD_W / 2, y);
  }
  c.restore();
}

// ---------------------------------------------------------------- filters
// Built from blend modes rather than ctx.filter so they look the same in every browser.
function drawFilter(
  c: CanvasRenderingContext2D,
  filter: FilterId,
  x: number,
  y: number,
  w: number,
  h: number,
  rng: () => number,
) {
  if (filter === 'natural') return;
  const fill = (op: GlobalCompositeOperation, col: string) => {
    c.globalCompositeOperation = op;
    c.fillStyle = col;
    c.fillRect(x, y, w, h);
  };
  const vignette = (rgb: string, k: number) => {
    const g = c.createRadialGradient(
      x + w / 2,
      y + h / 2,
      h * 0.35,
      x + w / 2,
      y + h / 2,
      w * 0.72,
    );
    g.addColorStop(0, `rgba(${rgb},0)`);
    g.addColorStop(1, `rgba(${rgb},${k})`);
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = g;
    c.fillRect(x, y, w, h);
  };
  c.save();
  if (filter === 'warm') {
    fill('multiply', 'rgba(255,222,184,0.45)');
    fill('screen', 'rgba(255,170,100,0.14)');
    vignette('90,50,25', 0.28);
    c.globalCompositeOperation = 'source-over';
    for (let i = 0; i < 700; i++) {
      c.fillStyle = rng() < 0.5 ? 'rgba(60,40,20,0.07)' : 'rgba(255,240,220,0.08)';
      c.fillRect(x + rng() * w, y + rng() * h, 1, 1);
    }
  } else if (filter === 'midnight') {
    fill('multiply', 'rgba(96,110,176,0.62)');
    fill('screen', 'rgba(34,44,100,0.28)');
    vignette('16,20,48', 0.42);
    c.globalCompositeOperation = 'source-over';
    for (let i = 0; i < 9; i++) {
      const sx = x + rng() * w;
      const sy = y + rng() * h * 0.35;
      c.fillStyle = `rgba(255,250,225,${0.35 + rng() * 0.45})`;
      c.fillRect(sx, sy, 1.4, 1.4);
    }
  } else if (filter === 'rainy') {
    fill('multiply', 'rgba(178,196,220,0.5)');
    fill('screen', 'rgba(205,218,236,0.18)');
    vignette('40,55,80', 0.22);
    c.globalCompositeOperation = 'source-over';
    // A few soft trails, then droplets with a bright rim and highlight.
    for (let i = 0; i < 5; i++) {
      const dx = x + rng() * w;
      const top = y + rng() * h * 0.5;
      const len = 30 + rng() * 60;
      const g = c.createLinearGradient(dx, top, dx, top + len);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(1, 'rgba(255,255,255,0.28)');
      c.strokeStyle = g;
      c.lineWidth = 2.2;
      c.beginPath();
      c.moveTo(dx, top);
      c.quadraticCurveTo(dx + (rng() - 0.5) * 6, top + len / 2, dx + (rng() - 0.5) * 4, top + len);
      c.stroke();
    }
    for (let i = 0; i < 26; i++) {
      const dx = x + rng() * w;
      const dy = y + rng() * h;
      const r = 1.6 + rng() * rng() * 6;
      const g = c.createRadialGradient(dx - r * 0.3, dy - r * 0.3, r * 0.1, dx, dy, r);
      g.addColorStop(0, 'rgba(255,255,255,0.55)');
      g.addColorStop(0.6, 'rgba(225,235,250,0.18)');
      g.addColorStop(1, 'rgba(60,75,100,0.3)');
      c.fillStyle = g;
      c.beginPath();
      c.ellipse(dx, dy, r, r * 1.12, 0, 0, Math.PI * 2);
      c.fill();
    }
  }
  c.restore();
}
