// Typed access to the JSON configs. The render loop never hard-codes items or rooms.
import itemsJson from './data/items.json';
import roomsJson from './data/rooms.json';

export type Category = 'floor' | 'wall' | 'surface';
export type SoundKind = 'wood' | 'ceramic' | 'leaf' | 'soft';

export interface ItemDef {
  id: string;
  name: string;
  category: Category;
  /** Footprint along x (floor) / along the wall (wall items). */
  width: number;
  /** Footprint along y (floor) / height in wall cells (wall items). */
  depth: number;
  canHoldSurfaceItems: boolean;
  surfaceHeight?: number;
  harmonyTag: string;
  isPremium: boolean;
  colorVariant: string;
  sound: SoundKind;
  shape: string;
  flat?: boolean;
  heirloom?: boolean;
}

export interface Anchor {
  itemId: string;
  x?: number;
  y?: number;
  rot?: number;
  wall?: 'L' | 'R';
  u?: number;
  v?: number;
  parentIndex?: number;
  cx?: number;
  cy?: number;
}

export interface HarmonyRule {
  type: 'near' | 'on' | 'onRug' | 'wallAbove';
  a: string;
  b?: string;
  dist?: number;
  text: string;
}

export interface RoomItem {
  itemId: string;
  hintText?: string;
  spawnRot?: number;
  revealHint?: number;
}

/** Optional per-room colours for the shell and the Golden Hour tint. */
export interface RoomPalette {
  wallL: string;
  wallR: string;
  wainscot: string;
  trim: string;
  floor: string;
  /** "r,g,b" tint used during Golden Hour (default warm orange). */
  golden?: string;
  /** Golden Hour tint strength (default 0.22). */
  goldenK?: number;
}

/** Gentle ambient accent for a room: background particles plus an effect on its window glass. */
export type SeasonalEffect = 'none' | 'autumn_leaves' | 'fairy_lights' | 'rainy_window';
export const SEASONAL_EFFECTS: SeasonalEffect[] = [
  'none',
  'autumn_leaves',
  'fairy_lights',
  'rainy_window',
];

export interface RoomConfig {
  id: string;
  name: string;
  size: number;
  wallHeight: number;
  theme: 'day' | 'night';
  /** Optional ambient accent (default 'none'). */
  seasonalEffect?: SeasonalEffect;
  scripted?: boolean;
  blurb?: string;
  palette?: RoomPalette;
  anchors: Anchor[];
  items: RoomItem[];
  harmony: HarmonyRule[];
  /** A finished-looking layout for shelf/shop previews. */
  preview?: Anchor[];
}

export interface Bundle {
  id: string;
  label: string;
  name: string;
  blurb: string;
  price: number;
  theme: 'day' | 'night';
  items: string[];
  /** The new procedural pieces (the rest are recolors). */
  heroes?: string[];
  preview: Anchor[];
  /** The themed room this bundle opens with "Play Room". */
  room: RoomConfig;
}

export const ITEMS: Record<string, ItemDef> = {};
for (const it of itemsJson.items as ItemDef[]) ITEMS[it.id] = it;

export const item = (id: string): ItemDef => {
  const d = ITEMS[id];
  if (!d) throw new Error('Unknown item ' + id);
  return d;
};

export const WELCOME = roomsJson.welcome as RoomConfig;
export const DAILY_POOL = roomsJson.daily;
/** One floor of My Loft. Each floor keeps its own saved layout and day/night setting. */
export interface LoftFloor {
  id: string;
  name: string;
  icon: string;
  /** Starting day/night setting for a fresh floor. */
  theme?: 'day' | 'night';
  /** Shell colours for day and night (the Main Loft uses the default shell). */
  palettes?: { day: RoomPalette; night: RoomPalette };
  seasonalEffect?: SeasonalEffect;
}
export const LOFT = roomsJson.loft as unknown as {
  id: string;
  name: string;
  size: number;
  wallHeight: number;
  theme: 'day' | 'night';
  floors: LoftFloor[];
};
export const LOFT_FLOORS = LOFT.floors;
export const STAMP_REWARDS = roomsJson.stampRewards as { at: number; itemId: string }[];
export const BUNDLES = roomsJson.bundles as unknown as Bundle[];
/** Free extra rooms on the Bonus Nooks shelf. */
export const BONUS_ROOMS = roomsJson.bonus as unknown as RoomConfig[];

export const PALETTE: Record<string, { main: string; accent: string }> = {
  oak: { main: '#C89D7C', accent: '#A87C5C' },
  walnut: { main: '#8A5F45', accent: '#6E4A35' },
  sage: { main: '#8FA98B', accent: '#6F8C6B' },
  terracotta: { main: '#D47A5E', accent: '#B8614A' },
  indigo: { main: '#2C354D', accent: '#4A5675' },
  cream: { main: '#F3E9DA', accent: '#D9C7AE' },
  mustard: { main: '#E0B354', accent: '#C29233' },
  ginger: { main: '#E39A5C', accent: '#C27A42' },
  rose: { main: '#E2A3A0', accent: '#C9807D' },
  slate: { main: '#5B6170', accent: '#41464F' },
  linen: { main: '#EFE6D2', accent: '#CDBB98' },
  clay: { main: '#C9714F', accent: '#A4573B' },
  honey: { main: '#D9A35B', accent: '#A9773A' },
  brass: { main: '#C9A45C', accent: '#8E7446' },
  twilight: { main: '#4A5675', accent: '#2C354D' },
  dusk: { main: '#7C6A9E', accent: '#5D4E7E' },
  moon: { main: '#F4EED6', accent: '#D6CDAA' },
  leaf: { main: '#A9C49A', accent: '#7E9B70' },
};

/** Tiny seeded PRNG (mulberry32) so everyone gets the same Daily Shared Nook. */
export function seededRng(seedStr: string): () => number {
  let h = 1779033703 ^ seedStr.length;
  for (let i = 0; i < seedStr.length; i++) {
    h = Math.imul(h ^ seedStr.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function todayKey(d = new Date()): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/** Whole days since 1970-01-01 for a "YYYY-MM-DD" key (time-zone free). */
function dayNumber(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Math.round(Date.UTC(y!, m! - 1, d!) / 86400000);
}
function shuffled<T>(arr: T[], seed: string): T[] {
  const rng = seededRng(seed);
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
/**
 * Deterministic rotation: one fixed shuffle of `arr` (salted per pool), stepped through
 * one entry per day. Every player gets the same entry on the same date, an entry only
 * comes back after `arr.length` days, and two consecutive days never share one.
 */
function rotate<T>(arr: T[], date: string, salt: string): T {
  const n = arr.length;
  const order = shuffled(arr, 'pocket-nook-rotation-' + salt);
  return order[((dayNumber(date) % n) + n) % n]!;
}

/** The Daily Nook's name: 30 names on a fixed rotation, so a name never repeats within 30 days. */
export function dailyName(date: string): string {
  return rotate(DAILY_POOL.names, date, 'names');
}

/** The Daily Nook's wall and floor colours: a different palette from yesterday's, every day. */
export function dailyPalette(date: string, theme: 'day' | 'night'): RoomPalette {
  return rotate(DAILY_POOL.palettes, date, 'palettes')[theme] as RoomPalette;
}

/** The Daily Nook's rug: never the same rug two days running. */
export function dailyRug(date: string): string {
  return rotate(DAILY_POOL.rugs, date, 'rugs');
}

/** Build today's Daily Shared Nook from the date seed (8x8, 8-12 items). */
export function buildDailyRoom(date: string): RoomConfig {
  const P = DAILY_POOL;
  const rng = seededRng('pocket-nook-' + date);
  const take = (arr: string[], n: number, used: Set<string>): string[] => {
    const out: string[] = [];
    const pool = arr.filter((a) => !used.has(a));
    while (out.length < n && pool.length) {
      const i = Math.floor(rng() * pool.length);
      const v = pool.splice(i, 1)[0]!;
      out.push(v);
      used.add(v);
    }
    return out;
  };
  const used = new Set<string>();
  const total = 8 + Math.floor(rng() * 5); // 8..12
  const chosen: string[] = [];
  chosen.push(...take(P.seats, 2, used));
  chosen.push(...take(P.holders, 2, used));
  const holderCells = chosen.reduce(
    (n, id) => (item(id).canHoldSurfaceItems ? n + item(id).width * item(id).depth : n),
    0,
  );
  chosen.push(...take(P.surface, Math.min(holderCells, 2 + Math.floor(rng() * 2)), used));
  chosen.push(...take(P.wall, 1 + Math.floor(rng() * 2), used));
  if (rng() < 0.6) chosen.push('sleeping_cat');
  while (chosen.length < total) {
    const extra = take(P.extras, 1, used);
    if (!extra.length) break;
    chosen.push(extra[0]!);
  }
  const ids = new Set(chosen.concat(['window']));
  const tags = new Set([...ids].map((i) => item(i).harmonyTag).concat('rug'));
  const has = (ref: string) => (ref.startsWith('tag:') ? tags.has(ref.slice(4)) : ids.has(ref));
  const applicable = (P.ruleTemplates as HarmonyRule[]).filter(
    (r) => has(r.a) && (!r.b || has(r.b)),
  );
  const rules: HarmonyRule[] = [];
  while (rules.length < 3 && applicable.length)
    rules.push(applicable.splice(Math.floor(rng() * applicable.length), 1)[0]!);

  const theme: 'day' | 'night' = rng() < 0.35 ? 'night' : 'day';
  return {
    id: 'daily-' + date,
    // Name, rug and wall colours rotate by date, so consecutive days always differ.
    name: dailyName(date),
    size: P.size,
    wallHeight: P.wallHeight,
    theme,
    palette: dailyPalette(date, theme),
    anchors: [
      {
        itemId: dailyRug(date),
        x: 2 + Math.floor(rng() * 2),
        y: 3 + Math.floor(rng() * 2),
        rot: 0,
      },
      { itemId: 'window', wall: rng() < 0.5 ? 'L' : 'R', u: 2 + Math.floor(rng() * 3), v: 1 },
    ],
    items: chosen.map((itemId) => ({ itemId })),
    harmony: rules,
  };
}
