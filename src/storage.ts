// Persistence through RUN.world's per-game cloud storage (RundotGameAPI.appStorage).
// Falls back to in-memory state if the SDK is unavailable (e.g. plain vite preview).
import RundotGameAPI from '@series-inc/rundot-game-sdk/api';
import type { Anchor } from './config';
import type { Ambience } from './audio';
import type { FilterId, FrameId } from './polaroid';

export interface Snapshot {
  id: string;
  room: string;
  date: string;
  stars: number;
  img: string; // small JPEG data URL
  /** Which room this was (welcome, daily-YYYY-MM-DD, a bonus or theme room id, or loft): used by Remix. */
  roomId?: string;
  /** The finished layout, so Remix can reopen it exactly as it was. */
  layout?: Anchor[];
  /** Cosmetic look chosen on the reveal card or in the Scrapbook (default classic / natural). */
  frame?: FrameId;
  filter?: FilterId;
}

export type SandboxLayout = { theme: 'day' | 'night'; items: Anchor[] };

export interface Progress {
  welcomeDone: boolean;
  firstPlayDate: string;
  completedDays: string[];
  stampCount: number;
  unlockedItems: string[];
  purchasedBundles: string[];
  claimedRewards: number[];
  shopSeen: boolean;
  /** "roomId@date" for bonus/theme rooms that already gave today's stamp. */
  bonusStamps: string[];
  /** Best Cozy Stars per bonus/theme room. */
  bonusBest: Record<string, number>;
  dailyLayouts: Record<string, Anchor[]>;
  /** Opt-in daily parcel reminder. Never asked for on launch. */
  reminders: Reminders;
  /** The My Loft floor that opens next (id from rooms.json loft.floors). */
  loftFloor: string;
  settings: { muted: boolean; ambience: Ambience };
}

export interface Reminders {
  enabled: boolean;
  /** The opt-in card was answered ("Remind me" or "Maybe later"). */
  asked: boolean;
  /** Local notification id of the armed reminder, so it can be replaced or cancelled. */
  localId?: string;
}

export interface SaveData {
  progress: Progress;
  /** Floor 1, the Main Loft (its storage key predates the other floors and never changes). */
  sandboxLayout: SandboxLayout;
  /** Floors 2+ by floor id, each saved under its own key. */
  loftFloors: Record<string, SandboxLayout>;
  scrapbookSnapshots: Snapshot[];
}

const KEYS = { progress: 'progress', sandbox: 'sandboxLayout', scrapbook: 'scrapbookSnapshots' };
/** Storage key of an extra Loft floor. */
const floorKey = (id: string) => 'loftFloor_' + id;
const MAX_SNAPSHOTS = 30;

export function defaultSave(today: string): SaveData {
  return {
    progress: {
      welcomeDone: false,
      firstPlayDate: today,
      completedDays: [],
      stampCount: 0,
      unlockedItems: [],
      purchasedBundles: [],
      claimedRewards: [],
      shopSeen: false,
      bonusStamps: [],
      bonusBest: {},
      dailyLayouts: {},
      reminders: { enabled: false, asked: false },
      loftFloor: 'main',
      settings: { muted: false, ambience: 'off' },
    },
    sandboxLayout: { theme: 'day', items: [] },
    loftFloors: {},
    scrapbookSnapshots: [],
  };
}

const memory = new Map<string, string>();

async function getItem(key: string): Promise<string | null> {
  try {
    const v = await RundotGameAPI.appStorage.getItem(key);
    return v ?? memory.get(key) ?? null;
  } catch {
    return memory.get(key) ?? null;
  }
}

async function setItem(key: string, value: string) {
  memory.set(key, value);
  try {
    await RundotGameAPI.appStorage.setItem(key, value);
  } catch (e) {
    console.warn('[PocketNook] save failed, kept in memory', e);
  }
}

function parse<T>(s: string | null, fallback: T): T {
  if (!s) return fallback;
  try {
    return { ...fallback, ...JSON.parse(s) } as T;
  } catch {
    return fallback;
  }
}

export async function loadSave(today: string, floorIds: string[] = []): Promise<SaveData> {
  const d = defaultSave(today);
  const [p, s, sc, ...fl] = await Promise.all([
    getItem(KEYS.progress),
    getItem(KEYS.sandbox),
    getItem(KEYS.scrapbook),
    ...floorIds.map((id) => getItem(floorKey(id))),
  ]);
  const loftFloors: Record<string, SandboxLayout> = {};
  floorIds.forEach((id, i) => {
    const raw = fl[i];
    if (raw) loftFloors[id] = parse<SandboxLayout>(raw, { theme: 'day', items: [] });
  });
  const progress = parse(p, d.progress);
  progress.settings = { ...d.progress.settings, ...progress.settings };
  progress.reminders = { ...d.progress.reminders, ...progress.reminders };
  let scrap: Snapshot[] = [];
  try {
    scrap = sc ? (JSON.parse(sc) as Snapshot[]) : [];
  } catch {
    scrap = [];
  }
  return {
    progress,
    sandboxLayout: parse(s, d.sandboxLayout),
    loftFloors,
    scrapbookSnapshots: scrap,
  };
}

export const saveProgress = (p: Progress) => setItem(KEYS.progress, JSON.stringify(p));
export const saveSandbox = (s: SaveData['sandboxLayout']) =>
  setItem(KEYS.sandbox, JSON.stringify(s));
export const saveLoftFloor = (id: string, s: SandboxLayout) =>
  setItem(floorKey(id), JSON.stringify(s));
export const saveScrapbook = (s: Snapshot[]) =>
  setItem(KEYS.scrapbook, JSON.stringify(s.slice(-MAX_SNAPSHOTS)));

/** Dev helper: wipe all saved progress (used by ?reset in local dev only). */
export async function resetSave(floorIds: string[] = []) {
  memory.clear();
  try {
    await RundotGameAPI.appStorage.removeMultipleItems([
      ...Object.values(KEYS),
      ...floorIds.map(floorKey),
    ]);
  } catch (e) {
    console.warn('[PocketNook] reset failed', e);
  }
}
