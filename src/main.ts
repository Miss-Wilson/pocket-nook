import './style.css';
import RundotGameAPI from '@series-inc/rundot-game-sdk/api';
import {
  Anchor,
  BONUS_ROOMS,
  BUNDLES,
  Bundle,
  ITEMS,
  ItemDef,
  LOFT,
  LOFT_FLOORS,
  LoftFloor,
  RoomConfig,
  RoomItem,
  RoomPalette,
  STAMP_REWARDS,
  SeasonalEffect,
  WELCOME,
  buildDailyRoom,
  item,
  todayKey,
} from './config';
import { Room, Placed, newPlaced, fw, fd, WallSide } from './room';
import { LEAF_COLS, Renderer, drawLeaf, renderThumb } from './render';
import {
  FILTERS,
  FRAMES,
  FilterId,
  FrameId,
  filterOf,
  frameOf,
  polaroidBlob,
  polaroidUrl,
} from './polaroid';
import { communityPicks, CommunityPick } from './gallery';
import { sfx, AMBIENCE_INFO, AMBIENCE_ORDER, Ambience } from './audio';
import { KeepAwake } from './wakelock';
import {
  cancelReminder,
  countdownText,
  nextParcelAt,
  scheduleReminder,
  sharePolaroid,
} from './retention';
import {
  SandboxLayout,
  SaveData,
  Snapshot,
  loadSave,
  resetSave,
  saveLoftFloor,
  saveProgress,
  saveSandbox,
  saveScrapbook,
} from './storage';

// ---------------------------------------------------------------- setup
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const bgCv = $<HTMLCanvasElement>('bg');
const roomCv = $<HTMLCanvasElement>('room');
const fxCv = $<HTMLCanvasElement>('fx');
const bgCtx = bgCv.getContext('2d')!;
const roomCtx = roomCv.getContext('2d')!;
const fxCtx = fxCv.getContext('2d')!;
const R = new Renderer(roomCtx);
const FX = new Renderer(fxCtx); // shares R.view each frame

const DEV_SHOP = new URLSearchParams(location.search).has('devshop');
const TODAY = todayKey();

/** 'bonus' covers every extra room: Bonus Nooks, themed bundle rooms and Scrapbook remixes. */
type Mode = 'welcome' | 'daily' | 'loft' | 'bonus';
type ExtraKind = 'bonus' | 'theme' | 'remix';
interface TrayEntry {
  key: number;
  def: ItemDef;
  rot: number;
  hint?: string;
  infinite?: boolean;
  rotateHint?: boolean;
}
type Target =
  | { kind: 'floor'; x: number; y: number; ok: boolean }
  | { kind: 'wall'; wall: WallSide; u: number; v: number; ok: boolean }
  | { kind: 'surface'; parent: Placed; cx: number; cy: number; ok: boolean }
  | { kind: 'none'; fx: number; fy: number; wall?: WallSide; u?: number; v?: number };

interface Drag {
  def: ItemDef;
  rot: number;
  from: 'tray' | 'room';
  entry?: TrayEntry;
  placed?: Placed;
  orig?: {
    x: number;
    y: number;
    rot: number;
    wall?: WallSide;
    u: number;
    v: number;
    parent?: Placed;
    cx: number;
    cy: number;
    kids: { k: Placed; cx: number; cy: number }[];
  };
  sx: number;
  sy: number;
  touch: boolean;
  target: Target;
  /** Pointer that owns this drag (-1 for synthetic tap-to-place drags). */
  id?: number;
  /** Tray drags start on pointerdown; if the pointer barely moves it was a tap, not a drag. */
  tap?: { x: number; y: number; t: number; far: boolean };
}

const S = {
  save: null as unknown as SaveData,
  mode: 'welcome' as Mode,
  cfg: null as RoomConfig | null,
  room: new Room(5, 4, 'day'),
  queue: [] as RoomItem[],
  tray: [] as TrayEntry[],
  revealed: new Set<number>(),
  met: new Set<number>(),
  drag: null as Drag | null,
  pending: null as { p: Placed; x: number; y: number; id: number; touch: boolean } | null,
  /** For mode 'bonus': which extra room is open and why. */
  extra: null as { kind: ExtraKind; roomId: string } | null,
  /** Tap-to-select fallback: the tray card waiting for a tap in the room. */
  selected: null as TrayEntry | null,
  /** Tap in the room while a card is selected (placed on release). */
  placeTap: null as { x: number; y: number; id: number } | null,
  /** Mouse position over the room, for the tap-to-place preview. */
  hoverPt: null as { x: number; y: number } | null,
  locked: false,
  completing: false,
  golden: 0,
  goldenTarget: 0,
  lamps: 0,
  lampsTarget: 0,
  order: [] as Placed[],
  stars: [] as { x: number; y: number; t0: number }[],
  w: 0,
  h: 0,
  dpr: 1,
  started: false,
  newHint: false,
};
let trayKey = 1;

// ---------------------------------------------------------------- layout
/** Free screen area for the diorama: left of the dock, or above it in the stacked (portrait) layout. */
function roomArea() {
  const r = $('dock').getBoundingClientRect();
  const stacked = r.left < 1 && r.top > 1;
  return stacked ? { x: 0, y: 0, w: S.w, h: r.top } : { x: 0, y: 0, w: r.left, h: S.h };
}

function resize() {
  S.dpr = Math.min(2, window.devicePixelRatio || 1);
  S.w = window.innerWidth;
  S.h = window.innerHeight;
  for (const cv of [bgCv, roomCv, fxCv]) {
    cv.width = Math.round(S.w * S.dpr);
    cv.height = Math.round(S.h * S.dpr);
  }
  fitView();
}

function fitView() {
  const a = roomArea();
  const top = 44;
  const bottom = a.h < 360 ? 10 : 30;
  R.view.fit(a.x, a.y + top, a.w, Math.max(80, a.h - top - bottom), S.room.size, S.room.wallH);
}

// ---------------------------------------------------------------- rooms
function setRoom(mode: Mode, cfg: RoomConfig | null) {
  if (saveTimer) saveOpenFloor(); // never lose (or misfile) the last Loft change
  S.mode = mode;
  S.cfg = cfg;
  S.queue = [];
  S.tray = [];
  S.revealed = new Set();
  S.met = new Set();
  S.locked = false;
  S.completing = false;
  S.golden = S.goldenTarget = 0;
  S.drag = null;
  S.selected = null;
  S.placeTap = null;
  S.extra = null;
  if (mode === 'loft') {
    const floor = loftFloor();
    const lay = floorLayout(floor);
    S.room = new Room(LOFT.size, LOFT.wallHeight, lay.theme);
    S.room.palette = floor.palettes?.[lay.theme];
    S.room.load(lay.items);
    S.tray = loftCatalogue();
  } else if (cfg) {
    S.room = new Room(cfg.size, cfg.wallHeight, cfg.theme);
    S.room.palette = cfg.palette;
    S.room.load(cfg.anchors);
    for (const p of S.room.items) p.anchor = true;
    S.queue = cfg.items.slice();
    if (mode === 'daily') S.revealed = new Set(); // revealed on demand from the pill
  }
  S.lamps = S.lampsTarget = S.room.theme === 'night' ? 0.85 : 0;
  fitView();
  evaluateHarmony(false);
  refreshUI();
}

function openWelcome() {
  setRoom('welcome', WELCOME);
  showHint('Tap the parcel box to unpack your first item');
}

function openDaily() {
  const cfg = buildDailyRoom(TODAY);
  setRoom('daily', cfg);
  const done = S.save.progress.completedDays.includes(TODAY);
  const saved = S.save.progress.dailyLayouts[TODAY];
  if (done && saved) {
    S.room.load(saved);
    S.queue = [];
    S.locked = true;
    S.golden = S.goldenTarget = 1;
    S.lamps = S.lampsTarget = 1;
    evaluateHarmony(false);
    showHint(
      bonusUnlocked()
        ? "Today's nook is complete. A new one arrives tomorrow. Meanwhile, try a free Bonus Nook 🌼"
        : "Today's nook is complete. A new one arrives tomorrow!",
    );
  } else {
    showHint(
      `Today's Shared Nook: everyone decorates the same room today. Tap the parcel to unpack ${cfg.items.length} items.`,
    );
  }
  refreshUI();
  track('daily_opened', { date: TODAY });
}

function openLoft(floorId?: string) {
  if (!loftUnlocked()) {
    toast('My Loft unlocks after you finish your first Daily Nook');
    return;
  }
  const p = S.save.progress;
  if (floorId && LOFT_FLOORS.some((f) => f.id === floorId) && p.loftFloor !== floorId) {
    p.loftFloor = floorId;
    void saveProgress(p);
  }
  setRoom('loft', null);
  const f = loftFloor();
  showHint(
    f.id === 'main'
      ? 'Your Loft: drag anything you have earned. Drag items back to the tray to store them.'
      : `${f.icon} ${f.name}: a fresh floor with its own layout. Everything you own fits here too.`,
  );
}

// ---------------------------------------------------------------- My Loft floors
/** The open (or next) Loft floor. Floor 1 is the Main Loft. */
function loftFloor(): LoftFloor {
  return LOFT_FLOORS.find((f) => f.id === S.save.progress.loftFloor) ?? LOFT_FLOORS[0]!;
}

/** A floor's saved layout; a floor never visited starts empty with its own day/night setting. */
function floorLayout(f: LoftFloor): SandboxLayout {
  if (f.id === 'main') return S.save.sandboxLayout;
  return S.save.loftFloors[f.id] ?? { theme: f.theme ?? 'day', items: [] };
}

/** Save the open floor now (also flushes a pending debounced save before switching floors). */
function saveOpenFloor() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  if (S.mode !== 'loft') return;
  const f = loftFloor();
  const lay: SandboxLayout = { theme: S.room.theme, items: S.room.serialize() as Anchor[] };
  if (f.id === 'main') {
    S.save.sandboxLayout = lay;
    void saveSandbox(lay);
  } else {
    S.save.loftFloors[f.id] = lay;
    void saveLoftFloor(f.id, lay);
  }
}

function switchFloor(id: string) {
  if (S.mode !== 'loft' || S.drag || S.completing || id === loftFloor().id) return;
  openLoft(id);
  sfx.play('pick');
  track('loft_floor_opened', { floor: id });
}

function floorBarHtml() {
  const cur = loftFloor().id;
  return LOFT_FLOORS.map(
    (f, i) =>
      `<button type="button" class="floor-pill${f.id === cur ? ' active' : ''}" data-floor="${f.id}" aria-pressed="${f.id === cur}" title="Floor ${i + 1}: ${esc(f.name)}"><span class="fp-icon">${f.icon}</span><span class="fp-name">${esc(f.name)}</span></button>`,
  ).join('');
}

// ---------------------------------------------------------------- extra rooms (Bonus Nooks, theme rooms, remix)
function bonusUnlocked() {
  return loftUnlocked() || DEV_SHOP;
}

/** The open room's ambient accent (rooms.json seasonalEffect; Loft floors have their own). */
function currentSeason(): SeasonalEffect {
  if (S.mode === 'loft') return loftFloor().seasonalEffect ?? 'none';
  return S.cfg?.seasonalEffect ?? 'none';
}

const ownsBundle = (b: Bundle) => S.save.progress.purchasedBundles.includes(b.id);

/** Any room config by id: welcome, daily-YYYY-MM-DD, a Bonus Nook, or a bundle's theme room. */
function roomById(id: string): RoomConfig | null {
  if (id === WELCOME.id) return WELCOME;
  if (id.startsWith('daily-')) return buildDailyRoom(id.slice(6));
  return (
    BONUS_ROOMS.find((r) => r.id === id) ?? BUNDLES.find((b) => b.room.id === id)?.room ?? null
  );
}

/** Bonus Nooks and theme rooms add a Cozy Stamp (once a day per room). */
function stampsRoom(id: string) {
  return BONUS_ROOMS.some((r) => r.id === id) || BUNDLES.some((b) => b.room.id === id);
}

function canPlay(cfg: RoomConfig) {
  const b = BUNDLES.find((x) => x.room.id === cfg.id);
  return !b || ownsBundle(b);
}

function stampedToday(id: string) {
  return S.save.progress.bonusStamps.includes(`${id}@${TODAY}`);
}

function openExtra(cfg: RoomConfig, kind: ExtraKind) {
  setRoom('bonus', cfg);
  S.extra = { kind, roomId: cfg.id };
  // Bonus and theme rooms show their Harmony Hints from the start.
  S.revealed = new Set(cfg.harmony.map((_, i) => i));
  refreshUI();
}

function openBonus(id: string) {
  const cfg = BONUS_ROOMS.find((r) => r.id === id);
  if (!cfg) return;
  openExtra(cfg, 'bonus');
  showHint(`Bonus Nook: ${cfg.name}. Tap the parcel to unpack ${cfg.items.length} items.`);
  track('bonus_opened', { id });
}

function openThemeRoom(bundleId: string) {
  const b = BUNDLES.find((x) => x.id === bundleId);
  if (!b) return;
  if (!ownsBundle(b)) {
    showShop();
    return;
  }
  openExtra(b.room, 'theme');
  showHint(`${b.name}: tap the parcel to unpack your room.`);
  track('theme_room_opened', { id: b.id });
}

/** The room a Polaroid came from ('loft' for My Loft). Older Polaroids are matched by name. */
function snapRoom(s: Snapshot): RoomConfig | 'loft' | null {
  if (s.roomId === 'loft' || s.roomId?.startsWith('loft-') || (!s.roomId && s.room === 'My Loft'))
    return 'loft';
  // Daily rooms keep the name on the Polaroid, even if the daily name list changed since.
  if (s.roomId?.startsWith('daily-')) return { ...buildDailyRoom(s.roomId.slice(6)), name: s.room };
  if (s.roomId) return roomById(s.roomId);
  if (s.room === WELCOME.name) return WELCOME;
  const named =
    BONUS_ROOMS.find((r) => r.name === s.room) ?? BUNDLES.find((b) => b.room.name === s.room)?.room;
  if (named) return named;
  // Anything else from before room ids were saved was that date's Daily Nook.
  return { ...buildDailyRoom(s.date), name: s.room };
}

/** Reopen a finished Polaroid's room, exactly as it was, to redecorate it. */
function remix(snapId: string) {
  const s = S.save.scrapbookSnapshots.find((x) => x.id === snapId);
  if (!s) return;
  const cfg = snapRoom(s);
  if (cfg === 'loft') {
    openLoft(s.roomId?.startsWith('loft-') ? s.roomId.slice(5) : 'main');
    return;
  }
  if (!cfg || !canPlay(cfg)) {
    toast('That room is not available to remix');
    return;
  }
  openExtra(cfg, 'remix');
  if (s.layout?.length) {
    S.room.load(s.layout);
    S.room.items.forEach((p, i) => {
      if (i < cfg.anchors.length && cfg.anchors[i]!.itemId === p.def.id) p.anchor = true;
    });
    S.queue = [];
  }
  evaluateHarmony(false);
  refreshUI();
  showHint(`Remix: rearrange ${cfg.name}, then tap Complete Nook for a fresh Polaroid`);
  track('remix_opened', { room: cfg.id });
}

function loftUnlocked() {
  return S.save.progress.completedDays.length >= 1;
}

function shopVisible() {
  // Hidden only during the Welcome Nook; ?devshop shows it from the very start.
  return DEV_SHOP || S.save.progress.welcomeDone;
}

function loftCatalogue(): TrayEntry[] {
  const ids = [...new Set(S.save.progress.unlockedItems)].filter((id) => ITEMS[id]);
  return ids.map((id) => ({ key: trayKey++, def: item(id), rot: 0, infinite: true }));
}

// ---------------------------------------------------------------- parcel / tray
function unpack() {
  if (S.locked || S.mode === 'loft') return;
  if (!S.queue.length) return;
  sfx.unlock();
  if (S.mode === 'welcome' && S.tray.length) {
    const box = $('parcel');
    box.classList.remove('wiggle');
    void box.offsetWidth;
    box.classList.add('wiggle');
    toast(`Place the ${S.tray[0]!.def.name.toLowerCase()} first`);
    return;
  }
  const take = S.mode === 'welcome' ? [S.queue.shift()!] : S.queue.splice(0);
  for (const ri of take) {
    const def = item(ri.itemId);
    const e: TrayEntry = {
      key: trayKey++,
      def,
      rot: ri.spawnRot ?? 0,
      hint: ri.hintText,
      rotateHint: (ri.spawnRot ?? 0) !== 0,
    };
    S.tray.push(e);
    if (ri.revealHint !== undefined) {
      S.revealed.add(ri.revealHint);
      S.newHint = true;
    }
  }
  sfx.play('unpack');
  $('parcel').classList.add('open');
  setTimeout(() => $('parcel').classList.remove('open'), 500);
  if (S.mode === 'welcome' && take[0]?.hintText) showHint(take[0].hintText);
  if (S.mode === 'daily') showHint('Drag items into the room. Tap a placed item to rotate it.');
  refreshUI();
}

function renderTray() {
  const tray = $('tray');
  tray.innerHTML = '';
  if (!S.tray.length) {
    const d = document.createElement('div');
    d.className = 'tray-empty';
    d.textContent =
      S.mode === 'loft'
        ? 'Complete nooks and stamp cards to earn items for your Loft.'
        : S.queue.length
          ? 'Your parcel is waiting ↑'
          : S.locked
            ? 'All cozy ✓'
            : 'Everything is placed!';
    tray.appendChild(d);
    return;
  }
  let lastCat = '';
  const sorted =
    S.mode === 'loft'
      ? [...S.tray].sort((a, b) => a.def.category.localeCompare(b.def.category))
      : S.tray;
  for (const e of sorted) {
    if (S.mode === 'loft' && e.def.category !== lastCat) {
      lastCat = e.def.category;
      const h = document.createElement('div');
      h.className = 'tray-section';
      h.textContent =
        { floor: 'Furniture & rugs', wall: 'For the walls', surface: 'Tabletop things' }[lastCat] ??
        lastCat;
      tray.appendChild(h);
    }
    const card = document.createElement('div');
    card.className =
      'tray-card' + (e.def.isPremium ? ' premium' : '') + (S.selected === e ? ' selected' : '');
    card.draggable = false;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', `${e.def.name}: drag into the room, or tap then tap a spot`);
    // The card itself never moves (so it takes input at once); only its inner visual tumbles in.
    const inner = document.createElement('div');
    inner.className = 'tc' + (seenCards.has(e.key) ? '' : ' spawn');
    seenCards.add(e.key);
    const thumb = renderThumb(e.def, e.rot, 60, S.dpr);
    thumb.draggable = false;
    inner.appendChild(thumb);
    const n = document.createElement('div');
    n.className = 'name';
    n.textContent = e.def.name;
    inner.appendChild(n);
    card.appendChild(inner);
    if (e.rotateHint || (S.selected === e && rotatable(e.def))) {
      const r = document.createElement('div');
      r.className = 'rot';
      r.textContent = '↻';
      r.title = 'Tap to rotate';
      card.appendChild(r);
    }
    card.addEventListener('pointerdown', (ev) => trayPointerDown(ev, e, card));
    tray.appendChild(card);
  }
}

/** Tray cards that have already played their spawn tumble. */
const seenCards = new Set<number>();

function rotatable(def: ItemDef) {
  return def.category === 'floor' && def.width !== def.depth;
}

function rotateEntry(e: TrayEntry) {
  e.rot = (e.rot + 1) % 4;
  e.rotateHint = false;
  sfx.play('rotate');
  renderTray();
}

function trayPointerDown(ev: PointerEvent, e: TrayEntry, card: HTMLElement) {
  if (ev.button > 0 || S.locked || S.completing) return;
  // A drag that never got its pointerup (e.g. released outside the window) must not lock the tray.
  if (S.drag) {
    if (S.drag.id === ev.pointerId || ev.pointerType !== 'touch') endDrag(true);
    else return; // a second finger while the first is dragging
  }
  ev.preventDefault(); // no text selection, native drag or scroll takeover
  sfx.unlock();
  dismissTitle();
  // The little ↻ badge always rotates.
  if ((ev.target as HTMLElement).closest('.rot')) {
    rotateEntry(e);
    return;
  }
  // Keep receiving moves/ups even outside the tray, the dock or the game frame.
  const tray = $('tray');
  try {
    tray.setPointerCapture(ev.pointerId);
  } catch {
    /* capture is a bonus; window listeners still work */
  }
  card.classList.add('dragging');
  beginDrag({
    def: e.def,
    rot: e.rot,
    from: 'tray',
    entry: e,
    sx: ev.clientX,
    sy: ev.clientY,
    touch: ev.pointerType === 'touch',
    target: { kind: 'none', fx: 0, fy: 0 },
    id: ev.pointerId,
    tap: { x: ev.clientX, y: ev.clientY, t: performance.now(), far: false },
  });
}

/** Tap on a tray card (no drag): select it for tap-to-place; tap again to rotate / deselect. */
function tapEntry(e: TrayEntry) {
  if (S.selected === e) {
    if (rotatable(e.def)) rotateEntry(e);
    else selectEntry(null);
    return;
  }
  selectEntry(e);
  sfx.play('pick');
  showHint(`Now tap a spot in the room for the ${e.def.name.toLowerCase()}`);
}

function selectEntry(e: TrayEntry | null) {
  if (S.selected === e) return;
  S.selected = e;
  renderTray();
}

/** Place the selected tray item at a tapped screen point. */
function placeSelectedAt(sx: number, sy: number) {
  const e = S.selected;
  if (!e || S.locked || S.drag) return;
  if (!S.tray.includes(e)) {
    selectEntry(null);
    return;
  }
  const d: Drag = {
    def: e.def,
    rot: e.rot,
    from: 'tray',
    entry: e,
    sx,
    sy,
    touch: false,
    target: { kind: 'none', fx: 0, fy: 0 },
    id: -1,
  };
  d.target = computeTarget(d, sx, sy);
  const t = d.target;
  if (t.kind !== 'none' && t.ok) {
    S.drag = d;
    S.selected = null;
    endDrag(false);
    return;
  }
  sfx.play('deny');
  if (e.def.category === 'surface' && t.kind === 'none')
    toast('Little things need a tabletop: tap a glowing table top');
  else if (t.kind === 'none')
    toast(e.def.category === 'wall' ? 'Tap a spot on a wall' : 'Tap a spot on the floor');
  else toast('That spot is taken. Try another one');
}

// ---------------------------------------------------------------- dragging
function beginDrag(d: Drag) {
  S.drag = d;
  S.pending = null;
  $('tray').classList.add('drag-active'); // no tray scrolling while an item is in hand
  if (!d.tap) sfx.play('pick');
  updateDrag(d.sx, d.sy);
  window.addEventListener('pointermove', onDragMove);
  window.addEventListener('pointerup', onDragUp);
  window.addEventListener('pointercancel', onDragCancel);
}

const TAP_SLOP_MOUSE = 6;
const TAP_SLOP_TOUCH = 12;

function onDragMove(e: PointerEvent) {
  const d = S.drag;
  if (!d || (d.id !== undefined && e.pointerId !== d.id)) return;
  const tp = d.tap;
  if (
    tp &&
    !tp.far &&
    Math.hypot(e.clientX - tp.x, e.clientY - tp.y) > (d.touch ? TAP_SLOP_TOUCH : TAP_SLOP_MOUSE)
  ) {
    tp.far = true;
    sfx.play('pick');
    if (S.selected) selectEntry(null);
    if (d.def.category === 'surface' && S.mode === 'welcome')
      showHint('See the glowing tabletop? Drop it there.');
  }
  updateDrag(e.clientX, e.clientY);
}

function onDragUp(e: PointerEvent) {
  const d = S.drag;
  if (!d || (d.id !== undefined && e.pointerId !== d.id)) return;
  const tp = d.tap;
  if (tp && !tp.far && performance.now() - tp.t < 600) {
    // It was a tap on a tray card: select it (tap-to-place) instead of dropping.
    endDrag(true);
    if (d.entry) tapEntry(d.entry);
    return;
  }
  updateDrag(e.clientX, e.clientY);
  endDrag(false);
}

function onDragCancel(e: PointerEvent) {
  const d = S.drag;
  if (d && d.id !== undefined && e.pointerId !== d.id) return;
  endDrag(true);
}

const TOUCH_LIFT = 64;

function updateDrag(sx: number, sy: number) {
  const d = S.drag;
  if (!d) return;
  d.sx = sx;
  d.sy = sy;
  d.target = computeTarget(d, sx, d.touch ? sy - TOUCH_LIFT : sy);
}

function overDock(sx: number, sy: number) {
  const r = $('dock').getBoundingClientRect();
  return sx >= r.left && sx <= r.right && sy >= r.top && sy <= r.bottom;
}

function computeTarget(d: Drag, sx: number, sy: number): Target {
  const v = R.view;
  const room = S.room;
  const N = room.size;
  const ignore = d.placed;
  const def = d.def;
  if (overDock(sx, sy)) {
    const f = v.toPlane(sx, sy, 0);
    return { kind: 'none', fx: f.x, fy: f.y };
  }
  if (def.category === 'wall') {
    const side: WallSide = sx < v.p(0, 0, 0)[0] ? 'L' : 'R';
    const w = v.toWall(side, sx, sy);
    if (w.u > -1.5 && w.u < N + 1.5 && w.v > -1.5 && w.v < room.wallH + 1.5) {
      const u = clamp(Math.round(w.u - def.width / 2), 0, N - def.width);
      const vv = clamp(Math.round(w.v - def.depth / 2), 0, room.wallH - def.depth);
      return {
        kind: 'wall',
        wall: side,
        u,
        v: vv,
        ok: room.canPlaceWall(def, side, u, vv, ignore),
      };
    }
    return {
      kind: 'none',
      fx: 0,
      fy: 0,
      wall: side,
      u: w.u - def.width / 2,
      v: w.v - def.depth / 2,
    };
  }
  if (def.category === 'surface') {
    const holders = room.holders().filter((h) => h !== ignore && !(d.placed && h === d.placed));
    holders.sort((a, b) => b.x + b.y - (a.x + a.y));
    for (const h of holders) {
      const pl = v.toPlane(sx, sy, h.def.surfaceHeight ?? 1);
      const w = fw(h.def, h.rot);
      const dd = fd(h.def, h.rot);
      const pad = 0.25;
      if (pl.x >= h.x - pad && pl.x < h.x + w + pad && pl.y >= h.y - pad && pl.y < h.y + dd + pad) {
        const cx = clamp(Math.floor(pl.x - h.x), 0, w - 1);
        const cy = clamp(Math.floor(pl.y - h.y), 0, dd - 1);
        return { kind: 'surface', parent: h, cx, cy, ok: room.canPlaceSurface(h, cx, cy, ignore) };
      }
    }
    const f = v.toPlane(sx, sy, 0);
    return { kind: 'none', fx: f.x - 0.5, fy: f.y - 0.5 };
  }
  const w = fw(def, d.rot);
  const dd = fd(def, d.rot);
  const f = v.toPlane(sx, sy, 0);
  const x = Math.round(f.x - w / 2);
  const y = Math.round(f.y - dd / 2);
  if (f.x < -1 || f.y < -1 || f.x > N + 1 || f.y > N + 1)
    return { kind: 'none', fx: f.x - w / 2, fy: f.y - dd / 2 };
  return { kind: 'floor', x, y, ok: room.canPlaceFloor(def, d.rot, x, y, ignore) };
}

function clamp(n: number, a: number, b: number) {
  return Math.max(a, Math.min(b, n));
}

function rotateDrag() {
  const d = S.drag;
  if (!d || d.def.category !== 'floor') return;
  const oldW = fw(d.def, d.rot);
  d.rot = (d.rot + 1) % 4;
  if (d.placed) {
    for (const k of S.room.children(d.placed)) {
      const ncx = k.cy;
      k.cy = oldW - 1 - k.cx;
      k.cx = ncx;
    }
  }
  sfx.play('rotate');
  updateDrag(d.sx, d.sy);
}

function endDrag(cancel: boolean) {
  const d = S.drag;
  window.removeEventListener('pointermove', onDragMove);
  window.removeEventListener('pointerup', onDragUp);
  window.removeEventListener('pointercancel', onDragCancel);
  const tray = $('tray');
  tray.classList.remove('drag-active');
  if (d?.id !== undefined && d.id >= 0) {
    try {
      if (tray.hasPointerCapture(d.id)) tray.releasePointerCapture(d.id);
    } catch {
      /* ignore */
    }
  }
  if (!d) return;
  S.drag = null;
  const t = d.target;
  const ok = !cancel && t.kind !== 'none' && t.ok;
  if (ok) {
    let p = d.placed;
    if (!p) {
      p = newPlaced(d.def, d.rot);
      if (d.entry?.rotateHint || (S.mode === 'welcome' && d.def.id === 'bookshelf'))
        p.rotateHint = true;
    }
    p.rot = d.rot;
    p.parent = undefined;
    p.wall = undefined;
    if (t.kind === 'floor') {
      p.x = t.x;
      p.y = t.y;
    } else if (t.kind === 'wall') {
      p.wall = t.wall;
      p.u = t.u;
      p.v = t.v;
    } else if (t.kind === 'surface') {
      p.parent = t.parent;
      p.cx = t.cx;
      p.cy = t.cy;
    }
    p.dropT = performance.now();
    S.room.add(p);
    if (d.from === 'tray' && d.entry && !d.entry.infinite)
      S.tray = S.tray.filter((e) => e !== d.entry);
    if (S.selected && !S.tray.includes(S.selected)) S.selected = null;
    sfx.play(d.def.sound);
    afterPlacement(p);
  } else if (d.from === 'room' && d.placed && d.orig) {
    const p = d.placed;
    const backToTray = !cancel && overDock(d.sx, d.sy) && !p.anchor;
    if (backToTray) {
      S.room.remove(p);
      if (S.mode !== 'loft') {
        S.tray.push({ key: trayKey++, def: p.def, rot: p.rot });
        for (const k of d.orig.kids) S.tray.push({ key: trayKey++, def: k.k.def, rot: 0 });
      }
      sfx.play('pick');
      changed();
    } else {
      Object.assign(p, {
        x: d.orig.x,
        y: d.orig.y,
        rot: d.orig.rot,
        wall: d.orig.wall,
        u: d.orig.u,
        v: d.orig.v,
        parent: d.orig.parent,
        cx: d.orig.cx,
        cy: d.orig.cy,
      });
      for (const k of d.orig.kids) {
        k.k.cx = k.cx;
        k.k.cy = k.cy;
      }
      if (!cancel) {
        sfx.play('deny');
        if (t.kind === 'none' && d.def.category === 'surface')
          toast('Little things need a tabletop to sit on');
      }
    }
  } else if (
    !cancel &&
    d.def.category === 'surface' &&
    t.kind === 'none' &&
    !overDock(d.sx, d.sy)
  ) {
    toast('Little things need a tabletop to sit on');
    sfx.play('deny');
  } else if (!cancel && t.kind !== 'none') {
    sfx.play('deny');
  }
  refreshUI();
}

function afterPlacement(p: Placed) {
  evaluateHarmony(true);
  changed();
  if (S.mode === 'welcome') {
    if (p.def.id === 'bookshelf')
      showHint('Tap the bookshelf to rotate it. Then open the parcel again.');
    else if (p.def.id === 'side_table') showHint('Lovely! Unpack the next item.');
    else if (p.def.id === 'sleeping_cat') showHint('Your nook is ready. Tap "Complete Nook" ✨');
    else if (S.queue.length) showHint('Nice! Tap the parcel box for the next item.');
  } else if ((S.mode === 'daily' || S.mode === 'bonus') && !S.tray.length && !S.queue.length) {
    showHint('Everything is placed. Chase Cozy Stars, or tap "Complete Nook".');
  }
}

let saveTimer = 0;
function changed() {
  if (S.mode !== 'loft') return;
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(saveOpenFloor, 400);
}

// ---------------------------------------------------------------- room pointer (tap to rotate / drag placed)
roomCv.addEventListener('pointerdown', (e) => {
  sfx.unlock();
  dismissTitle();
  if (S.drag && e.pointerType !== 'touch' && S.drag.id !== -1) endDrag(true); // stale drag (missed pointerup)
  if (S.locked || S.drag || e.button > 0) return;
  if (S.selected) {
    S.placeTap = { x: e.clientX, y: e.clientY, id: e.pointerId };
    return;
  }
  const hit = hitTest(e.clientX, e.clientY);
  if (!hit) return;
  if (S.mode === 'welcome' && hit.anchor) return;
  S.pending = {
    p: hit,
    x: e.clientX,
    y: e.clientY,
    id: e.pointerId,
    touch: e.pointerType === 'touch',
  };
});

window.addEventListener('pointermove', (e) => {
  const pd = S.pending;
  if (!pd || e.pointerId !== pd.id) return;
  if (Math.hypot(e.clientX - pd.x, e.clientY - pd.y) > 8) {
    S.pending = null;
    const p = pd.p;
    const kids = S.room.children(p).map((k) => ({ k, cx: k.cx, cy: k.cy }));
    beginDrag({
      def: p.def,
      rot: p.rot,
      from: 'room',
      placed: p,
      orig: {
        x: p.x,
        y: p.y,
        rot: p.rot,
        wall: p.wall,
        u: p.u,
        v: p.v,
        parent: p.parent,
        cx: p.cx,
        cy: p.cy,
        kids,
      },
      sx: e.clientX,
      sy: e.clientY,
      touch: pd.touch,
      target: { kind: 'none', fx: 0, fy: 0 },
    });
  }
});

roomCv.addEventListener('pointermove', (e) => {
  S.hoverPt = e.pointerType === 'mouse' ? { x: e.clientX, y: e.clientY } : null;
});
roomCv.addEventListener('pointerleave', () => {
  S.hoverPt = null;
});

window.addEventListener('pointerup', (e) => {
  const pt = S.placeTap;
  if (pt && e.pointerId === pt.id) {
    S.placeTap = null;
    if (Math.hypot(e.clientX - pt.x, e.clientY - pt.y) < 14) placeSelectedAt(e.clientX, e.clientY);
    return;
  }
  const pd = S.pending;
  if (!pd || e.pointerId !== pd.id) return;
  S.pending = null;
  const p = pd.p;
  if (p.def.category !== 'floor') {
    sfx.play(p.def.sound);
    p.dropT = performance.now();
    return;
  }
  if (S.room.rotate(p)) {
    p.rotateHint = false;
    p.dropT = performance.now();
    sfx.play('rotate');
    evaluateHarmony(true);
    changed();
    if (S.mode === 'welcome' && p.def.id === 'bookshelf' && S.queue.length)
      showHint('Perfect. Tap the parcel box for the next item.');
  } else {
    sfx.play('deny');
    toast('No room to rotate here. Try moving it first');
  }
});

window.addEventListener('keydown', (e) => {
  if ((e.key === 'r' || e.key === 'R') && S.drag) rotateDrag();
  if ((e.key === 'r' || e.key === 'R') && !S.drag && S.selected && rotatable(S.selected.def))
    rotateEntry(S.selected);
  if (e.key === 'Escape') {
    if (S.drag) endDrag(true);
    else if (S.selected) selectEntry(null);
    else closeModal();
  }
});
roomCv.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (S.drag) rotateDrag();
});

function hitTest(x: number, y: number): Placed | null {
  for (let i = S.order.length - 1; i >= 0; i--) {
    const p = S.order[i]!;
    const b = R.bounds.get(p.uid);
    if (!b) continue;
    if (p.def.flat) {
      // Rugs: test the actual floor footprint.
      const f = R.view.toPlane(x, y, 0);
      if (f.x >= p.x && f.x < p.x + fw(p.def, p.rot) && f.y >= p.y && f.y < p.y + fd(p.def, p.rot))
        return p;
      continue;
    }
    const padX = (b.x1 - b.x0) * 0.08;
    if (x >= b.x0 + padX && x <= b.x1 - padX && y >= b.y0 && y <= b.y1) return p;
  }
  return null;
}

// ---------------------------------------------------------------- harmony
function evaluateHarmony(celebrate: boolean) {
  const rules = S.cfg?.harmony ?? [];
  const now = new Set<number>();
  rules.forEach((r, i) => {
    const hit = S.room.ruleMet(r);
    if (hit.length) {
      now.add(i);
      if (celebrate && !S.met.has(i)) {
        const b = R.bounds.get(hit[0]!.uid);
        const [px, py] = b
          ? [(b.x0 + b.x1) / 2, b.y0]
          : R.view.p(S.room.size / 2, S.room.size / 2, 2);
        S.stars.push({ x: px, y: py, t0: performance.now() });
        sfx.play('star');
        if (S.revealed.has(i) || S.mode === 'welcome') toast('✨ Cozy Star! ' + r.text);
        else toast('✨ You found a hidden Cozy Star!');
        S.revealed.add(i);
      }
    }
  });
  S.met = now;
}

function starString() {
  const n = S.cfg?.harmony.length ?? 0;
  if (!n) return '';
  return '★'.repeat(S.met.size) + '☆'.repeat(n - S.met.size);
}

// ---------------------------------------------------------------- completion
function readyToComplete() {
  if (S.locked || S.completing) return false;
  if (S.mode === 'loft') return S.room.items.length > 0;
  return !S.queue.length && !S.tray.length && !S.drag;
}

async function completeNook() {
  if (!readyToComplete()) return;
  sfx.unlock();
  evaluateHarmony(false);
  S.completing = true;
  S.locked = S.mode !== 'loft';
  S.goldenTarget = 1;
  S.lampsTarget = 1;
  sfx.chord();
  hideHint();
  refreshUI();
  await wait(1900);
  const img = snapshot();
  sfx.play('shutter');
  const flash = document.createElement('div');
  flash.className = 'flash';
  $('app').appendChild(flash);
  setTimeout(() => flash.remove(), 700);

  const p = S.save.progress;
  const stars = S.met.size;
  const floor = loftFloor();
  const roomName = S.mode === 'loft' ? (floor.id === 'main' ? 'My Loft' : floor.name) : S.cfg!.name;
  const roomId =
    S.mode === 'loft' ? (floor.id === 'main' ? 'loft' : 'loft-' + floor.id) : S.cfg!.id;
  const snap: Snapshot = {
    id: Date.now().toString(36),
    room: roomName,
    date: TODAY,
    stars,
    img,
    roomId,
    layout: S.mode === 'loft' ? undefined : S.room.serialize(),
  };
  S.save.scrapbookSnapshots.push(snap);
  void saveScrapbook(S.save.scrapbookSnapshots);
  flyPolaroid(img);

  let newRewards: string[] = [];
  let stamped = false;
  const firstDaily = S.mode === 'daily' && p.completedDays.length === 0;
  // Bonus Nooks and theme rooms (including their remixes) stamp once a day per room.
  const bonusKey =
    S.mode === 'bonus' && S.extra && stampsRoom(S.extra.roomId) ? `${S.extra.roomId}@${TODAY}` : '';
  if (S.mode === 'bonus' && S.extra) {
    p.bonusBest[S.extra.roomId] = Math.max(p.bonusBest[S.extra.roomId] ?? 0, stars);
    if (!bonusKey) void saveProgress(p);
  }
  if (
    S.mode === 'welcome' ||
    (S.mode === 'daily' && !p.completedDays.includes(TODAY)) ||
    (bonusKey && !p.bonusStamps.includes(bonusKey))
  ) {
    stamped = true;
    p.stampCount += 1;
    if (S.mode === 'welcome') p.welcomeDone = true;
    if (bonusKey)
      p.bonusStamps = p.bonusStamps.filter((k) => k.endsWith('@' + TODAY)).concat(bonusKey);
    if (S.mode === 'daily') {
      p.completedDays.push(TODAY);
      p.dailyLayouts = { [TODAY]: S.room.serialize() }; // keep only today's
    }
    // Everything you decorate with is yours to use in the Loft.
    for (const it of S.room.items)
      if (!p.unlockedItems.includes(it.def.id)) p.unlockedItems.push(it.def.id);
    for (const r of STAMP_REWARDS) {
      if (p.stampCount >= r.at && !p.claimedRewards.includes(r.at)) {
        p.claimedRewards.push(r.at);
        if (!p.unlockedItems.includes(r.itemId)) p.unlockedItems.push(r.itemId);
        newRewards.push(r.itemId);
      }
    }
    await saveProgress(p);
    track('nook_completed', { mode: S.mode, room: roomId, stars, stamps: p.stampCount });
    if (S.mode === 'daily' && p.reminders.enabled) void armReminder(false); // next nudge: tomorrow's parcel
  } else if (bonusKey) {
    await saveProgress(p);
  }
  S.completing = false;
  if (S.mode === 'loft') {
    S.goldenTarget = 0;
    S.lampsTarget = S.room.theme === 'night' ? 0.85 : 0;
    toast('📸 Saved to your Scrapbook');
    refreshUI();
    return;
  }
  setTimeout(() => showResult(snap, stamped, newRewards, firstDaily), 1000);
  refreshUI();
}

function snapshot(): string {
  const v = R.view;
  const N = S.room.size;
  const x0 = v.ox - (N * v.tw) / 2 - 10;
  const x1 = v.ox + (N * v.tw) / 2 + 10;
  const y0 = v.oy - S.room.wallH * v.zs - 16;
  const y1 = v.oy + N * v.th + 0.6 * v.zs + 16;
  const W = 300;
  const H = 220;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const c = cv.getContext('2d')!;
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#FBE7C6');
  g.addColorStop(1, '#F6D7B0');
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
  const sw = x1 - x0;
  const sh = y1 - y0;
  const k = Math.min(W / sw, H / sh);
  const dw = sw * k;
  const dh = sh * k;
  c.drawImage(
    roomCv,
    x0 * S.dpr,
    y0 * S.dpr,
    sw * S.dpr,
    sh * S.dpr,
    (W - dw) / 2,
    (H - dh) / 2,
    dw,
    dh,
  );
  return cv.toDataURL('image/jpeg', 0.72);
}

function flyPolaroid(img: string) {
  const el = document.createElement('div');
  el.className = 'polaroid flying-polaroid';
  el.innerHTML = `<img src="${img}" alt="" />`;
  const area = roomArea();
  el.style.left = area.w / 2 - 110 + 'px';
  el.style.top = area.h / 2 - 90 + 'px';
  $('app').appendChild(el);
  const target = document.querySelector('[data-nav="scrapbook"]')?.getBoundingClientRect();
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (target) {
        el.style.left = target.left - 60 + 'px';
        el.style.top = target.top - 40 + 'px';
        el.style.transform = 'scale(0.2) rotate(12deg)';
        el.style.opacity = '0.2';
      } else {
        el.style.transform = 'scale(0.9) rotate(-4deg)';
        el.style.opacity = '0';
      }
    }),
  );
  setTimeout(() => el.remove(), 1000);
}

function showResult(snap: Snapshot, stamped: boolean, rewards: string[], firstDaily: boolean) {
  const n = S.cfg?.harmony.length ?? 0;
  const p = S.save.progress;
  const welcome = S.mode === 'welcome';
  const extra = S.mode === 'bonus' && S.extra;
  const offerBonus = !welcome && bonusUnlocked();
  const rewardHtml = rewards
    .map((id) => `<div class="reward-card got">🎁 Heirloom unlocked: ${item(id).name}</div>`)
    .join('');
  // Asked gently twice at most: after the Welcome Nook and after the first Daily Nook. Never on launch.
  const askReminder = (welcome || firstDaily) && !p.reminders.asked && !p.reminders.enabled;
  openModal(`
    <h2>${welcome ? 'Your first nook is cozy!' : 'Nook complete!'}</h2>
    <p class="sub">${esc(snap.room)} · saved to your Scrapbook</p>
    <div class="result">
      <div class="pol-col">
        ${styledPolaroidHtml(snap)}
        ${lookPickerHtml(snap)}
        <button class="btn share-btn" type="button" data-act="share:${snap.id}">📮 Share</button>
      </div>
      <div class="result-info">
        <div class="big-stars">${'★'.repeat(snap.stars)}${'☆'.repeat(Math.max(0, n - snap.stars))}</div>
        <p>${snap.stars} of ${n} Cozy Stars</p>
        ${stamped ? `<p><strong>+1 Cozy Stamp</strong> (${p.stampCount} total)</p>` : ''}
        ${extra && !stamped && stampsRoom(extra.roomId) ? "<p>This room already gave today's stamp. Your Polaroid is saved!</p>" : ''}
        ${S.mode === 'daily' && offerBonus ? '<p class="more-today">Want more today? <strong>Bonus Nooks</strong> are free rooms you can decorate anytime.</p>' : ''}
        ${rewardHtml}
        ${welcome ? "<p>Unlocked: <strong>Today's Daily Shared Nook</strong> and your <strong>Cozy Stamp Card</strong>.</p>" : ''}
        ${firstDaily ? '<p>Unlocked: <strong>My Loft</strong>, your sandbox for every item you earn.</p>' : ''}
        ${stampNudgeHtml()}
        ${S.mode === 'daily' ? tomorrowTeaserHtml() : ''}
        ${askReminder ? reminderAskHtml() : ''}
      </div>
    </div>
    <div class="row">
      ${welcome ? '<button class="btn primary" data-act="daily">Open Today\'s Nook →</button>' : ''}
      ${S.mode === 'daily' ? '<button class="btn sage" data-act="picks">👀 See 3 Nooks</button>' : ''}
      ${offerBonus ? '<button class="btn primary" data-act="bonus">🌼 Bonus Nooks</button>' : ''}
      ${!welcome && loftUnlocked() ? `<button class="btn ${offerBonus ? '' : 'primary'}" data-act="loft">Decorate My Loft</button>` : ''}
      <button class="btn sage" data-act="stamps">Stamp Card</button>
      <button class="btn" data-act="close">Admire my nook</button>
    </div>`);
  hydratePolaroids();
  sfx.play('stamp');
}

// ---------------------------------------------------------------- modals
function openModal(html: string) {
  $('modalCard').innerHTML =
    `<button class="close" data-act="close" aria-label="Close">✕</button>` + html;
  $('modal').classList.remove('hidden');
}
function closeModal() {
  $('modal').classList.add('hidden');
}
$('modal').addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  if (t.id === 'modal') return closeModal();
  const act = t.closest<HTMLElement>('[data-act]')?.dataset.act;
  if (!act) return;
  sfx.unlock();
  if (act === 'close') closeModal();
  else if (act === 'daily') {
    closeModal();
    openDaily();
  } else if (act === 'loft') {
    closeModal();
    openLoft();
  } else if (act === 'stamps') showStamps();
  else if (act === 'scrapbook') showScrapbook();
  else if (act === 'shop') showShop();
  else if (act === 'bonus') showBonus();
  else if (act.startsWith('play:')) {
    closeModal();
    openBonus(act.slice(5));
  } else if (act.startsWith('playtheme:')) {
    closeModal();
    openThemeRoom(act.slice(10));
  } else if (act.startsWith('remix:')) {
    closeModal();
    remix(act.slice(6));
  } else if (act.startsWith('snap:')) showPolaroid(act.slice(5));
  else if (act.startsWith('share:'))
    void shareSnap(act.slice(6), t.closest<HTMLButtonElement>('button'));
  else if (act === 'remind:yes' || act === 'remind:later') answerReminder(act === 'remind:yes');
  else if (act === 'picks') showPicks();
  else if (act.startsWith('look:')) {
    const [, id, kind, val] = act.split(':');
    if (id && (kind === 'frame' || kind === 'filter') && val) setLook(id, kind, val);
  } else if (act.startsWith('buy:')) void buyBundle(act.slice(4), t as HTMLButtonElement);
});

function showScrapbook() {
  const snaps = [...S.save.scrapbookSnapshots].reverse();
  const card = (s: Snapshot) => {
    const r = snapRoom(s);
    const cap = `<div class="cap">${s.date.slice(5)} ${'★'.repeat(s.stars)}</div>`;
    const chip = r === 'loft' ? '🛋 Open Loft' : r && canPlay(r) ? '🎨 Remix' : '';
    return `<button type="button" class="polaroid remixable styled" data-act="snap:${s.id}" title="Open this Polaroid: style, share or remix it"><img src="${s.img}" alt="${esc(s.room)}" data-pol="${s.id}" data-scale="1" />${cap}${chip ? `<span class="remix-chip" data-act="remix:${s.id}">${chip}</span>` : ''}</button>`;
  };
  openModal(`
    <h2>Scrapbook</h2>
    <p class="sub">Every nook you finish is saved here as a Polaroid. Tap one to <strong>Share</strong> it or <strong>Remix</strong> it: redecorate and snap a new photo anytime.</p>
    ${snaps.length ? `<div class="scrap-grid">${snaps.map(card).join('')}</div>` : '<p>No snapshots yet. Complete a nook to take your first Polaroid.</p>'}
    <div class="row">${bonusUnlocked() ? '<button class="btn sage" data-act="bonus">🌼 Bonus Nooks</button>' : ''}${shopVisible() ? shopCtaHtml(true) : ''}</div>`);
  hydratePolaroids();
}

// ---------------------------------------------------------------- retention: Polaroids, reminders, teasers
function showPolaroid(id: string) {
  const s = S.save.scrapbookSnapshots.find((x) => x.id === id);
  if (!s) return showScrapbook();
  const r = snapRoom(s);
  const canRemix = r === 'loft' || (r && canPlay(r));
  openModal(`
    <h2>${esc(s.room)}</h2>
    <p class="sub">${s.date} · ${'★'.repeat(s.stars)}${s.stars ? '' : 'No Cozy Stars yet'}</p>
    <div class="pol-view">
      <div class="pol-col">
        ${styledPolaroidHtml(s)}
        ${lookPickerHtml(s)}
      </div>
      <div class="pol-actions">
        <button class="btn primary" type="button" data-act="share:${s.id}">📮 Share</button>
        ${canRemix ? `<button class="btn sage" type="button" data-act="remix:${s.id}">${r === 'loft' ? '🛋 Open My Loft' : '🎨 Remix this room'}</button>` : ''}
        <button class="btn" type="button" data-act="scrapbook">← Scrapbook</button>
      </div>
    </div>`);
  hydratePolaroids();
}

// ---------------------------------------------------------------- Polaroid frames & filters
const lookOf = (s: Snapshot) => ({
  img: s.img,
  caption: s.room,
  frame: frameOf(s.frame),
  filter: filterOf(s.filter),
  seed: s.id,
});

function styledPolaroidHtml(s: Snapshot) {
  return `<div class="polaroid styled"><img src="${s.img}" alt="Polaroid of ${esc(s.room)}" data-pol="${s.id}" /></div>`;
}

function lookPickerHtml(s: Snapshot) {
  const frame = frameOf(s.frame);
  const filter = filterOf(s.filter);
  const chips = (
    kind: 'frame' | 'filter',
    list: { id: string; label: string; swatch: string }[],
    cur: string,
  ) =>
    list
      .map(
        (o) =>
          `<button type="button" class="look-chip${o.id === cur ? ' active' : ''}" data-act="look:${s.id}:${kind}:${o.id}" aria-pressed="${o.id === cur}" title="${o.label}"><span class="swatch" style="background:${o.swatch}"></span><span class="lc-label">${o.label}</span></button>`,
      )
      .join('');
  return `<div class="look-picker" data-look="${s.id}">
    <div class="look-row" role="group" aria-label="Polaroid frame"><span class="look-k">Frame</span>${chips('frame', FRAMES, frame)}</div>
    <div class="look-row" role="group" aria-label="Lighting filter"><span class="look-k">Filter</span>${chips('filter', FILTERS, filter)}</div>
  </div>`;
}

/** Swap plain snapshots in the open modal for their styled Polaroid cards. */
function hydratePolaroids() {
  document.querySelectorAll<HTMLImageElement>('#modalCard img[data-pol]').forEach((img) => {
    const s = S.save.scrapbookSnapshots.find((x) => x.id === img.dataset.pol);
    if (!s) return;
    const key = `${frameOf(s.frame)}|${filterOf(s.filter)}`;
    img.dataset.look = key;
    polaroidUrl(lookOf(s), Number(img.dataset.scale ?? 2))
      .then((url) => {
        if (img.dataset.look === key) img.src = url;
      })
      .catch(() => {
        /* keep the plain photo */
      });
  });
}

function setLook(id: string, kind: 'frame' | 'filter', val: string) {
  const s = S.save.scrapbookSnapshots.find((x) => x.id === id);
  if (!s) return;
  if (kind === 'frame') s.frame = frameOf(val) as FrameId;
  else s.filter = filterOf(val) as FilterId;
  void saveScrapbook(S.save.scrapbookSnapshots);
  document
    .querySelectorAll<HTMLElement>(`.look-picker[data-look="${id}"] .look-chip`)
    .forEach((b) => {
      const on = b.dataset.act === `look:${id}:${kind}:${val}`;
      if (b.dataset.act?.startsWith(`look:${id}:${kind}:`)) {
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', String(on));
      }
    });
  hydratePolaroids();
  sfx.play('pick');
  track('polaroid_styled', { kind, value: val });
}

// ---------------------------------------------------------------- Community Picks ("See 3 Nooks")
let picksCache: { date: string; picks: CommunityPick[] } | null = null;
function showPicks() {
  if (!S.save.progress.completedDays.includes(TODAY)) {
    toast("Finish today's nook first, then peek at 3 more ways to arrange it");
    return;
  }
  const cfg = buildDailyRoom(TODAY);
  if (picksCache?.date !== TODAY) picksCache = { date: TODAY, picks: communityPicks(cfg, TODAY) };
  const picks = picksCache.picks;
  const n = cfg.harmony.length;
  openModal(`
    <h2>Community Picks</h2>
    <p class="sub">Three cozy ways to arrange today's <strong>${esc(cfg.name)}</strong>, using the very same items you unpacked.</p>
    <div class="picks-grid">
      ${picks
        .map(
          (pk, i) => `<figure class="pick-card">
        <div class="pick-art" data-pick="${i}"></div>
        <figcaption><strong>${esc(pk.name)}</strong><span class="pick-stars">${'★'.repeat(pk.stars)}${'☆'.repeat(Math.max(0, n - pk.stars))}</span><small>${esc(pk.blurb)}</small></figcaption>
      </figure>`,
        )
        .join('')}
    </div>
    <div class="row">
      ${bonusUnlocked() ? '<button class="btn sage" data-act="bonus">🌼 Bonus Nooks</button>' : ''}
      <button class="btn" data-act="close">Back to my nook</button>
    </div>`);
  picks.forEach((pk, i) => {
    const host = document.querySelector(`#modalCard .pick-art[data-pick="${i}"]`);
    host?.appendChild(
      roomPreview(
        cfg.size,
        cfg.wallHeight,
        cfg.theme,
        cfg.palette,
        pk.layout,
        300,
        200,
        cfg.seasonalEffect,
      ),
    );
  });
  track('community_picks_opened', { date: TODAY });
}

function shareText(s: Snapshot) {
  const today = s.date === TODAY && (s.roomId?.startsWith('daily-') ?? false);
  return `I decorated ${today ? "today's " : ''}${s.room} in Pocket Nook — try yours!`;
}

let sharing = false;
async function shareSnap(id: string, btn: HTMLButtonElement | null) {
  const s = S.save.scrapbookSnapshots.find((x) => x.id === id);
  if (!s || sharing) return;
  sharing = true;
  if (btn) btn.disabled = true;
  try {
    const image = await polaroidBlob(lookOf(s)).catch(() => null);
    const out = await sharePolaroid({
      room: s.room,
      roomId: s.roomId ?? '',
      date: s.date,
      text: shareText(s),
      image,
      frame: frameOf(s.frame),
      filter: filterOf(s.filter),
    });
    if (out === 'image') toast('📮 Shared your Polaroid!');
    else if (out === 'sdk') toast('📮 Your share link is ready!');
    else if (out === 'native') toast('📮 Shared!');
    else if (out === 'copied') toast('🔗 Link copied!');
    else if (out === 'failed') toast("Couldn't share right now. Try again in a moment.");
    track('polaroid_shared', {
      room: s.roomId ?? s.room,
      via: out,
      frame: frameOf(s.frame),
      filter: filterOf(s.filter),
    });
  } finally {
    sharing = false;
    if (btn) btn.disabled = false;
  }
}

function stampNudgeHtml() {
  const p = S.save.progress;
  const sorted = [...STAMP_REWARDS].sort((a, b) => a.at - b.at);
  const next = sorted.find((r) => r.at > p.stampCount);
  if (!next)
    return '<div class="stamp-nudge done">✿ Every heirloom is yours! Each nook still adds a stamp to your card.</div>';
  const prev = sorted.filter((r) => r.at <= p.stampCount).pop()?.at ?? 0;
  const left = next.at - p.stampCount;
  const pct = Math.round(((p.stampCount - prev) / (next.at - prev)) * 100);
  return `<div class="stamp-nudge"><div>✿ <strong>${p.stampCount} / ${next.at} stamps</strong> — ${left} more room${left === 1 ? '' : 's'} to unlock the ${esc(item(next.itemId).name)}!</div><div class="sn-bar"><span style="width:${pct}%"></span></div></div>`;
}

function tomorrowKey() {
  const d = new Date();
  return todayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 12));
}
function tomorrowTeaserHtml() {
  const name = buildDailyRoom(tomorrowKey()).name;
  const left = countdownText(nextParcelAt().getTime() - Date.now());
  return `<div class="tomorrow">
      <div class="mini-parcel" aria-hidden="true"><span class="mp-lid"></span><span class="mp-body"></span><span class="mp-tape"></span><span class="mp-tag">?</span></div>
      <div class="t-text"><span class="t-label">Tomorrow's parcel</span><span class="t-line">Tomorrow: <strong>${esc(name)}</strong> · Arrives in <span data-countdown>${left}</span></span></div>
    </div>`;
}
function tickCountdowns() {
  const els = document.querySelectorAll<HTMLElement>('[data-countdown]');
  if (!els.length) return;
  const left = countdownText(nextParcelAt().getTime() - Date.now());
  els.forEach((el) => (el.textContent = left));
}

function reminderAskHtml() {
  return `<div class="remind-ask" id="remindAsk">
      <span class="ra-icon" aria-hidden="true">🔔</span>
      <span class="ra-text">Want a quiet nudge when tomorrow's parcel arrives?</span>
      <span class="ra-btns"><button class="btn sage small" type="button" data-act="remind:yes">Remind me</button><button class="btn small" type="button" data-act="remind:later">Maybe later</button></span>
    </div>`;
}
function answerReminder(yes: boolean) {
  const box = document.getElementById('remindAsk');
  if (yes) void setReminders(true);
  else {
    S.save.progress.reminders.asked = true;
    void saveProgress(S.save.progress);
    track('reminders_prompt', { answer: 'later' });
  }
  if (box) {
    box.classList.add('answered');
    box.innerHTML = yes
      ? '<span class="ra-icon" aria-hidden="true">🔔</span><span class="ra-text">Lovely! We\'ll leave a quiet nudge each morning. Turn it off anytime with the bell.</span>'
      : '<span class="ra-icon" aria-hidden="true">🔕</span><span class="ra-text">No problem. The bell in the top bar turns reminders on whenever you like.</span>';
  }
}

/** Arm (or re-arm) the daily reminder. `fromTap` also switches on the game's notifications on the host. */
async function armReminder(fromTap: boolean) {
  const r = S.save.progress.reminders;
  const res = await scheduleReminder(
    r.localId,
    S.save.progress.completedDays.includes(TODAY),
    fromTap,
  );
  r.localId = res.id;
  void saveProgress(S.save.progress);
  return res;
}
let reminderBusy = false;
async function setReminders(on: boolean) {
  if (reminderBusy) return;
  reminderBusy = true;
  const r = S.save.progress.reminders;
  r.asked = true;
  r.enabled = on;
  navButtons();
  try {
    if (on) {
      const res = await armReminder(true);
      toast(
        res.ok
          ? '🔔 Reminders on: a quiet nudge each morning'
          : "🔔 Reminders on. They'll arrive wherever notifications are supported",
      );
      track('reminders_toggled', { on, scheduled: res.ok, reason: res.reason ?? '' });
    } else {
      await cancelReminder(r.localId);
      r.localId = undefined;
      void saveProgress(S.save.progress);
      toast('🔕 Reminders off');
      track('reminders_toggled', { on });
    }
  } finally {
    reminderBusy = false;
  }
}

function showStamps() {
  const p = S.save.progress;
  const total = 14;
  const slots: string[] = [];
  for (let i = 1; i <= total; i++) {
    const reward = STAMP_REWARDS.find((r) => r.at === i);
    slots.push(
      `<div class="stamp ${i <= p.stampCount ? 'on' : ''} ${reward ? 'reward' : ''}">${i <= p.stampCount ? '✿' : reward ? '🎁' : ''}<span class="num">${i}</span></div>`,
    );
  }
  openModal(`
    <h2>Cozy Stamp Card</h2>
    <p class="sub">${p.stampCount} nook${p.stampCount === 1 ? '' : 's'} completed. No streaks, no pressure: every nook you finish counts, whenever you play.</p>
    <div class="stamp-grid">${slots.join('')}</div>
    <div class="rewards" id="rewardRow"></div>`);
  const row = $('rewardRow');
  for (const r of STAMP_REWARDS) {
    const got = p.claimedRewards.includes(r.at);
    const c = document.createElement('div');
    c.className = 'reward-card' + (got ? ' got' : '');
    c.appendChild(renderThumb(item(r.itemId), 0, 44, S.dpr));
    const s = document.createElement('span');
    s.textContent = `${r.at} stamps: ${item(r.itemId).name}${got ? ' ✓' : ''}`;
    c.appendChild(s);
    row.appendChild(c);
  }
}

/** The free Bonus Nooks shelf, plus any theme rooms the player owns. */
function showBonus() {
  const p = S.save.progress;
  openModal(`
    <h2>🌼 Bonus Nooks</h2>
    <p class="sub">Free rooms to decorate anytime. Each one you finish adds a Cozy Stamp (once a day per room) and a Polaroid to your Scrapbook.</p>
    <div class="nook-grid" id="bonusGrid"></div>
    <div id="themeShelf"></div>
    ${shopVisible() ? `<div class="row">${shopCtaHtml(true)}</div>` : ''}`);
  const card = (cfg: RoomConfig, act: string, label = '') => {
    const best = p.bonusBest[cfg.id];
    const el = document.createElement('div');
    el.className = 'nook-card';
    el.appendChild(
      roomPreview(
        cfg.size,
        cfg.wallHeight,
        cfg.theme,
        cfg.palette,
        cfg.preview ?? cfg.anchors,
        280,
        180,
        cfg.seasonalEffect,
      ),
    );
    const info = document.createElement('div');
    info.className = 'nook-body';
    const status = stampedToday(cfg.id)
      ? '<span class="chip done">✿ Stamped today</span>'
      : best !== undefined
        ? '<span class="chip">✿ Stamp ready</span>'
        : '<span class="chip new">New</span>';
    info.innerHTML = `${label ? `<div class="label">${esc(label)}</div>` : ''}<h3>${esc(cfg.name)}</h3>${cfg.blurb ? `<p>${esc(cfg.blurb)}</p>` : ''}
      <div class="meta">${cfg.size}×${cfg.size} · ${cfg.items.length} items · ${cfg.harmony.length} Harmony Hints</div>
      <div class="meta">${status}${best !== undefined ? ` <span class="best">Best ${'★'.repeat(best)}${'☆'.repeat(Math.max(0, cfg.harmony.length - best))}</span>` : ''}</div>
      <button class="btn primary" data-act="${act}">${best !== undefined ? '▶ Play again' : '▶ Play'}</button>`;
    el.appendChild(info);
    return el;
  };
  const grid = $('bonusGrid');
  for (const cfg of BONUS_ROOMS) grid.appendChild(card(cfg, `play:${cfg.id}`, 'Free Bonus Nook'));
  const owned = BUNDLES.filter(ownsBundle);
  if (owned.length) {
    const shelf = $('themeShelf');
    shelf.innerHTML = '<h3 class="shelf-h">Your theme rooms</h3><div class="nook-grid"></div>';
    const g = shelf.querySelector('.nook-grid')!;
    for (const b of owned) g.appendChild(card(b.room, `playtheme:${b.id}`, b.label));
  }
  track('bonus_shelf_opened', {});
}

function showShop() {
  if (!S.save.progress.shopSeen) {
    S.save.progress.shopSeen = true;
    void saveProgress(S.save.progress);
    refreshUI();
  }
  openModal(
    `<h2>Nook Shop</h2><p class="sub">Themed room packs: a playable room to decorate, plus every piece for My Loft.</p><div class="bundle-grid" id="bundles"></div>`,
  );
  const host = $('bundles');
  for (const b of BUNDLES) {
    const has = ownsBundle(b);
    const heroes = b.heroes?.length ?? b.items.length;
    const el = document.createElement('div');
    el.className = 'bundle-card' + (has ? ' owned' : '');
    el.appendChild(bundlePreview(b));
    const info = document.createElement('div');
    info.className = 'bundle-body';
    info.innerHTML = `<div class="label">${esc(b.label)}${has ? ' · Owned ✓' : ''}</div><h3>${esc(b.name)}</h3><p>${esc(b.blurb)}</p>
      <div class="meta">${b.items.length} items${heroes < b.items.length ? ` · ${heroes} new hero pieces` : ''} · playable ${b.room.size}×${b.room.size} room</div>
      <div class="thumbs"></div>
      ${
        has
          ? `<button class="btn sage" data-act="playtheme:${b.id}">▶ Play Room</button><div class="explain">All ${b.items.length} items are in My Loft ✓</div>`
          : `<button class="btn primary" data-act="buy:${b.id}">Unlock for ${b.price} RUN Bits</button><div class="explain">Uses RUN Bits (RUN.world's game currency—top up in one tap at checkout)</div>`
      }`;
    const th = info.querySelector('.thumbs')!;
    for (const id of b.items) {
      const t = renderThumb(item(id), 0, 40, S.dpr);
      t.title = item(id).name + (b.heroes?.includes(id) ? ' (hero piece)' : '');
      if (b.heroes?.includes(id) && b.heroes.length < b.items.length) t.classList.add('hero');
      th.appendChild(t);
    }
    el.appendChild(info);
    host.appendChild(el);
  }
  track('shop_opened', {});
}

let ctaPreview = '';
let bonusPreview = '';
/** Cozy "Browse More Nooks" button: a tiny room preview, label, and a NEW badge until the shop is opened. */
function shopCtaHtml(inModal: boolean) {
  if (!ctaPreview) ctaPreview = bundlePreview(BUNDLES[0]!).toDataURL('image/png');
  const fresh = !S.save.progress.shopSeen;
  const names = BUNDLES.map((b) => b.name).join(' · ');
  return `${inModal ? '<button type="button" class="shop-cta" data-act="shop">' : ''}<img class="cta-preview" src="${ctaPreview}" alt="" /><span class="cta-text"><strong>🛍 Browse More Nooks</strong><small>${esc(names)}</small></span>${fresh ? '<span class="cta-badge">NEW</span>' : ''}${inModal ? '</button>' : ''}`;
}

/** Dock card shown after finishing a room: opens the Bonus Nooks shelf. */
function bonusCtaHtml() {
  if (!bonusPreview) {
    const r = BONUS_ROOMS[0]!;
    bonusPreview = roomPreview(
      r.size,
      r.wallHeight,
      r.theme,
      r.palette,
      r.preview ?? r.anchors,
      150,
      110,
    ).toDataURL('image/png');
  }
  const left = BONUS_ROOMS.filter((r) => !stampedToday(r.id)).length;
  return `<img class="cta-preview" src="${bonusPreview}" alt="" /><span class="cta-text"><strong>🌼 Bonus Nooks</strong><small>${left ? `${left} free room${left === 1 ? '' : 's'} to decorate today` : 'Play them again anytime'}</small></span>`;
}

/** Small finished-room picture for shelf and shop cards. */
function roomPreview(
  size: number,
  wallH: number,
  theme: 'day' | 'night',
  palette: RoomPalette | undefined,
  layout: Anchor[],
  W = 300,
  H = 220,
  season: SeasonalEffect = 'none',
): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = W * S.dpr;
  cv.height = H * S.dpr;
  const ctx = cv.getContext('2d')!;
  ctx.scale(S.dpr, S.dpr);
  const r = new Renderer(ctx);
  r.season = season;
  const room = new Room(size, wallH, theme);
  room.palette = palette;
  room.load(layout);
  r.light = {
    golden: 0.4,
    night: theme === 'night',
    time: 1,
    lampsOn: 1,
    tint: palette?.golden,
    tintK: palette?.goldenK,
  };
  r.view.fit(0, 0, W, H, size, wallH);
  r.drawRoom(room, { now: 0 });
  r.applyLighting();
  return cv;
}

function bundlePreview(b: Bundle): HTMLCanvasElement {
  return roomPreview(4, 3, b.theme, b.room?.palette, b.preview);
}

/** After a successful RUN Bits purchase: own the pack, its items go to My Loft, and its room is playable. */
async function applyPurchase(b: Bundle) {
  const p = S.save.progress;
  if (!p.purchasedBundles.includes(b.id)) p.purchasedBundles.push(b.id);
  for (const it of b.items) if (!p.unlockedItems.includes(it)) p.unlockedItems.push(it);
  await saveProgress(p);
  sfx.chord();
  toast(`🎁 ${b.name} unlocked! Play its room, or find every piece in My Loft`);
  if (S.mode === 'loft') S.tray = loftCatalogue();
  refreshUI();
  showShop();
}

async function buyBundle(id: string, btn: HTMLButtonElement) {
  const b = BUNDLES.find((x) => x.id === id);
  if (!b) return;
  btn.disabled = true;
  btn.textContent = 'Opening checkout…';
  try {
    // RUN.world SDK purchase flow; it offers a RUN Bits top-up automatically if needed.
    const res = await RundotGameAPI.iap.spendCurrency(b.id, b.price, {
      description: `${b.name} room bundle (${b.items.length} items)`,
      screenName: 'nook_shop',
    });
    if (res.success) {
      track('bundle_purchased', { id: b.id, price: b.price });
      await applyPurchase(b);
      return;
    }
    btn.textContent =
      res.error === 'USER_CANCELLED'
        ? `Unlock for ${b.price} RUN Bits`
        : 'Purchase did not go through. Try again';
  } catch (e) {
    console.warn('[PocketNook] purchase failed', e);
    btn.textContent = 'Checkout unavailable right now';
  }
  btn.disabled = false;
}

// ---------------------------------------------------------------- UI chrome
const AMBIENCE_TOAST: Record<Ambience, string> = {
  off: '🔈 Ambience off',
  rain: '🌧 Soft rain on',
  lofi: '🎵 Lo-fi on',
  musicbox: '🎐 Music box on',
};

function navButtons() {
  const nav = $('nav');
  nav.innerHTML = '';
  const add = (key: string, icon: string, title: string, fn: () => void, cls = '') => {
    const b = document.createElement('button');
    b.className = 'nav-btn ' + cls;
    b.dataset.nav = key;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.textContent = icon;
    b.addEventListener('click', () => {
      sfx.unlock();
      dismissTitle();
      if (S.completing || S.drag) return;
      fn();
    });
    nav.appendChild(b);
    return b;
  };
  const p = S.save.progress;
  if (p.welcomeDone) {
    const d = add(
      'daily',
      '☀',
      "Today's Shared Nook",
      openDaily,
      S.mode === 'daily' ? 'active' : '',
    );
    if (!p.completedDays.includes(TODAY) && S.mode !== 'daily')
      d.insertAdjacentHTML('beforeend', '<span class="dot"></span>');
    add(
      'loft',
      loftUnlocked() ? '🛋' : '🔒',
      loftUnlocked() ? 'My Loft' : 'My Loft (finish a Daily Nook to unlock)',
      openLoft,
      (S.mode === 'loft' ? 'active ' : '') + (loftUnlocked() ? '' : 'locked'),
    );
    add('scrapbook', '📖', 'Scrapbook', showScrapbook);
    add('stamps', '✿', 'Cozy Stamp Card', showStamps);
    if (bonusUnlocked()) {
      const bb = add(
        'bonus',
        '🌼',
        'Bonus Nooks: free extra rooms',
        showBonus,
        S.mode === 'bonus' && S.extra?.kind === 'bonus' ? 'active' : '',
      );
      if (p.completedDays.includes(TODAY) && !BONUS_ROOMS.some((r) => stampedToday(r.id)))
        bb.insertAdjacentHTML('beforeend', '<span class="dot"></span>');
    }
    if (shopVisible()) {
      const sb = add('shop', '🛍', 'Shop: browse more nooks', showShop, 'shop-btn');
      if (!p.shopSeen) sb.insertAdjacentHTML('beforeend', '<span class="dot"></span>');
    }
    if (S.mode === 'loft')
      add('theme', S.room.theme === 'night' ? '🌙' : '🌤', 'Day / night', () => {
        S.room.theme = S.room.theme === 'night' ? 'day' : 'night';
        S.room.palette = loftFloor().palettes?.[S.room.theme];
        S.lampsTarget = S.room.theme === 'night' ? 0.85 : 0;
        changed();
        navButtons();
      });
  }
  if (p.welcomeDone) {
    const on = p.reminders.enabled;
    add(
      'remind',
      on ? '🔔' : '🔕',
      on
        ? 'Daily parcel reminder: on (tap to turn off)'
        : 'Daily parcel reminder: off (tap to turn on)',
      () => void setReminders(!on),
      on ? 'active' : '',
    );
  }
  add('sound', S.save.progress.settings.muted ? '🔇' : '🔊', 'Sound', () => {
    const st = S.save.progress.settings;
    st.muted = !st.muted;
    sfx.setMuted(st.muted);
    void saveProgress(S.save.progress);
    navButtons();
  });
  // Ambience cycles Off -> Rain -> Lo-fi -> Off; the button shows the active mode.
  const amb = S.save.progress.settings.ambience;
  const nextAmb = AMBIENCE_ORDER[(AMBIENCE_ORDER.indexOf(amb) + 1) % AMBIENCE_ORDER.length]!;
  const ab = add(
    'ambience',
    '',
    `Ambience: ${AMBIENCE_INFO[amb].label} (tap for ${AMBIENCE_INFO[nextAmb].label})`,
    () => chooseAmbience(nextAmb, true),
    'amb-btn' + (amb !== 'off' ? ' active' : ''),
  );
  ab.innerHTML = `<span>${AMBIENCE_INFO[amb].icon}</span><span class="amb-label">${AMBIENCE_INFO[amb].label}</span>`;
}

function refreshUI() {
  navButtons();
  renderTray();
  const parcel = $('parcel');
  const loft = S.mode === 'loft';
  const picks = S.mode === 'daily' && S.locked;
  parcel.classList.toggle('hidden', loft || picks); // "See 3 Nooks" takes the finished parcel's place
  parcel.classList.toggle('empty', !S.queue.length);
  parcel.classList.toggle('done', S.locked && !S.queue.length);
  parcel.classList.toggle(
    'pulse',
    S.queue.length > 0 && (S.mode !== 'welcome' || !S.tray.length) && !S.locked,
  );
  $('parcelLabel').textContent = S.queue.length ? 'Tap to unpack' : 'Parcel unpacked';
  $('parcelCount').textContent = S.queue.length
    ? `${S.queue.length} item${S.queue.length > 1 ? 's' : ''} inside`
    : S.locked
      ? 'Nook complete ✓'
      : 'All items are out';
  $('trayHint').textContent = loft
    ? `${S.tray.length} owned`
    : S.tray.length
      ? `${S.tray.length}`
      : '';

  // Harmony hints pill
  const rules = S.cfg?.harmony ?? [];
  const hints = $('hints');
  const showPill = !loft && rules.length > 0 && (S.mode !== 'welcome' || S.revealed.size > 0);
  hints.classList.toggle('hidden', !showPill);
  if (showPill) {
    const pill = $('hintsPill');
    pill.textContent = `✨ Harmony Hints · ${S.met.size}/${rules.length}`;
    pill.classList.toggle('new', S.newHint);
    const list = $('hintsList');
    list.innerHTML = '';
    rules.forEach((r, i) => {
      const li = document.createElement('li');
      const met = S.met.has(i);
      if (S.revealed.has(i) || met) {
        li.className = met ? 'met' : '';
        li.textContent = `${met ? '★' : '☆'} ${r.text}`;
      } else if (S.mode === 'welcome') {
        return;
      } else {
        li.className = 'locked';
        li.textContent = '☆ Hidden hint: tap to reveal';
        li.addEventListener('click', () => {
          S.revealed.add(i);
          refreshUI();
        });
      }
      list.appendChild(li);
    });
  }

  // "Bonus Nooks" card once today's room (or a bonus room) is finished: no dead end.
  const bcta = $('bonusCta');
  const showBonusCta = bonusUnlocked() && S.locked && (S.mode === 'daily' || S.mode === 'bonus');
  bcta.classList.toggle('hidden', !showBonusCta);
  if (showBonusCta) {
    const html = bonusCtaHtml();
    if (bcta.dataset.html !== html) {
      bcta.innerHTML = html;
      bcta.dataset.html = html;
    }
  }

  // Shop entry card in My Loft (the Scrapbook has its own; the top bar has an icon).
  const cta = $('shopCta');
  const showCta = loft && shopVisible();
  cta.classList.toggle('hidden', !showCta);
  if (showCta) {
    const html = shopCtaHtml(false);
    if (cta.dataset.html !== html) {
      cta.innerHTML = html;
      cta.dataset.html = html;
    }
  }

  const btn = $<HTMLButtonElement>('completeBtn');
  btn.textContent = loft ? '📸 Snapshot' : S.locked ? 'Completed ✓' : 'Complete Nook';
  const ready = readyToComplete();
  btn.disabled = !ready;
  btn.classList.toggle('ready', ready && !loft);

  // Loft floor switcher takes the room label's place in My Loft.
  const fb = $('floorBar');
  fb.classList.toggle('hidden', !loft);
  if (loft) {
    const html = floorBarHtml();
    if (fb.dataset.html !== html) {
      fb.innerHTML = html;
      fb.dataset.html = html;
    }
  }
  // "See 3 Nooks" once today's Daily Nook is finished.
  $('picksCta').classList.toggle('hidden', !picks);

  const label = $('roomLabel');
  label.classList.toggle('hidden', loft || (!S.started && S.mode === 'welcome'));
  const ex = S.extra;
  $('roomName').textContent = loft
    ? 'My Loft'
    : S.mode === 'daily'
      ? `Today's Shared Nook · ${S.cfg!.name}`
      : ex?.kind === 'remix'
        ? `Remix · ${S.cfg!.name}`
        : ex?.kind === 'bonus'
          ? `Bonus Nook · ${S.cfg!.name}`
          : S.cfg!.name;
  $('roomStars').textContent = loft ? '' : starString();
}

$('parcel').addEventListener('click', () => {
  dismissTitle();
  unpack();
});
$('hintsPill').addEventListener('click', () => {
  S.newHint = false;
  $('hintsList').classList.toggle('hidden');
  refreshUI();
});
$('completeBtn').addEventListener('click', () => void completeNook());
// Tapping anywhere in the dock outside a card clears a tap-to-place selection.
$('dock').addEventListener('pointerdown', (e) => {
  if (S.selected && !(e.target as HTMLElement).closest('.tray-card')) selectEntry(null);
});
// Long-press menus and native drags never steal a tray gesture.
$('tray').addEventListener('contextmenu', (e) => e.preventDefault());
$('tray').addEventListener('dragstart', (e) => e.preventDefault());
$('bonusCta').addEventListener('click', () => {
  if (S.drag || S.completing) return;
  showBonus();
});
$('picksCta').addEventListener('click', () => {
  if (S.drag || S.completing) return;
  showPicks();
});
$('floorBar').addEventListener('click', (e) => {
  const id = (e.target as HTMLElement).closest<HTMLElement>('[data-floor]')?.dataset.floor;
  if (!id) return;
  sfx.unlock();
  dismissTitle();
  switchFloor(id);
});
$('shopCta').addEventListener('click', () => {
  if (S.drag || S.completing) return;
  showShop();
});

let hintTimer = 0;
function showHint(text: string) {
  const el = $('hintBubble');
  el.textContent = text;
  el.classList.remove('hidden');
  el.style.animation = 'none';
  void el.offsetWidth;
  el.style.animation = '';
  clearTimeout(hintTimer);
  if (S.mode !== 'welcome') hintTimer = window.setTimeout(hideHint, 7000);
}
function hideHint() {
  $('hintBubble').classList.add('hidden');
}

let toastTimer = 0;
function toast(text: string) {
  const el = $('toast');
  el.textContent = text;
  el.classList.remove('hidden');
  el.style.animation = 'none';
  void el.offsetWidth;
  el.style.animation = '';
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.add('hidden'), 2600);
}

function dismissTitle() {
  if (S.started) return;
  S.started = true;
  $('titleCard').classList.add('gone');
  $('roomLabel').classList.remove('hidden');
}
// Every gesture (pointer, touch, click, key) unlocks/resumes Web Audio; needed on phones.
sfx.installUnlock();

/** The one place ambience changes: the dock button and the media play/pause keys. */
function chooseAmbience(a: Ambience, fromTap: boolean) {
  const st = S.save.progress.settings;
  st.ambience = a;
  sfx.setAmbience(a); // inside a click, this can also resume audio on phones
  if (fromTap) toast(AMBIENCE_TOAST[a]);
  void saveProgress(S.save.progress);
  navButtons();
  keepAwake.update();
}
sfx.onAmbienceRequest = (a) => chooseAmbience(a, false);

// Keep the screen awake while decorating (always with an ambience on; otherwise until
// 2 minutes after the last touch), so the music isn't cut off by the screen locking.
let hostPaused = false;
const keepAwake = new KeepAwake(
  () => S.started,
  () => S.save?.progress.settings.ambience !== 'off',
  () => hostPaused,
);

// RUN.world host lifecycle: overlays and app switches pause audio and the wake lock.
try {
  RundotGameAPI.lifecycles.onPause(() => {
    hostPaused = true;
    sfx.pause(true);
    keepAwake.update();
  });
  RundotGameAPI.lifecycles.onResume(() => {
    hostPaused = false;
    sfx.resume(true);
    keepAwake.update();
  });
  RundotGameAPI.lifecycles.onSleep(() => {
    if (saveTimer) saveOpenFloor();
  });
} catch {
  /* lifecycles unavailable (plain web preview) */
}
window.addEventListener('pointerdown', () => dismissTitle(), { capture: true });

function esc(s: string) {
  return s.replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!,
  );
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
function track(name: string, data: Record<string, unknown>) {
  try {
    void Promise.resolve(RundotGameAPI.analytics.recordCustomEvent(name, data)).catch(
      () => undefined,
    );
  } catch {
    /* analytics are optional */
  }
}

// ---------------------------------------------------------------- frame loop
const motes = Array.from({ length: 42 }, () => ({
  x: Math.random(),
  y: Math.random(),
  r: 0.8 + Math.random() * 2.2,
  s: 0.2 + Math.random() * 0.6,
  p: Math.random() * 6.28,
}));

function drawBg(t: number) {
  const c = bgCtx;
  c.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
  c.clearRect(0, 0, S.w, S.h);
  const g = c.createRadialGradient(
    S.w * 0.38,
    S.h * 0.45,
    0,
    S.w * 0.38,
    S.h * 0.45,
    Math.max(S.w, S.h) * 0.7,
  );
  g.addColorStop(0, S.golden > 0 ? `rgba(255,226,180,${0.5 * S.golden})` : 'rgba(255,255,255,0.5)');
  g.addColorStop(1, 'rgba(250,245,238,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, S.w, S.h);
  for (const m of motes) {
    const x = ((m.x + Math.sin(t * 0.1 * m.s + m.p) * 0.02) % 1) * S.w;
    const y = (((m.y - t * 0.006 * m.s) % 1) + 1) % 1;
    c.beginPath();
    c.arc(x, y * S.h, m.r, 0, Math.PI * 2);
    c.fillStyle = `rgba(200,157,124,${0.18 + 0.15 * Math.sin(t + m.p)})`;
    c.fill();
  }
  drawSeasonBg(c, t, R.season);
}

/** Gentle seasonal particles behind the room: drifting leaves, fairy-light bokeh or soft rain. */
function drawSeasonBg(c: CanvasRenderingContext2D, t: number, season: SeasonalEffect) {
  if (season === 'none') return;
  c.save();
  if (season === 'autumn_leaves') {
    motes.slice(0, 16).forEach((m, i) => {
      const x = (((m.x + t * 0.012 * m.s + Math.sin(t * 0.5 * m.s + m.p) * 0.03) % 1) + 1) % 1;
      const y = (m.y + t * 0.035 * (0.5 + m.s)) % 1.1;
      drawLeaf(
        c,
        x * S.w,
        (y - 0.05) * S.h,
        4 + m.r * 2.4,
        t * 0.9 * m.s + m.p,
        LEAF_COLS[i % LEAF_COLS.length]!,
        0.45,
      );
    });
  } else if (season === 'fairy_lights') {
    const cols = ['255,214,140', '255,170,150', '200,230,160', '190,210,255'];
    motes.slice(0, 22).forEach((m, i) => {
      const tw = 0.5 + 0.5 * Math.sin(t * (0.8 + m.s) + m.p);
      const x = m.x * S.w;
      const y = m.y * S.h * 0.55;
      const r = 5 + m.r * 4;
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(${cols[i % cols.length]},${0.35 * tw})`);
      g.addColorStop(1, `rgba(${cols[i % cols.length]},0)`);
      c.fillStyle = g;
      c.fillRect(x - r, y - r, r * 2, r * 2);
    });
  } else if (season === 'rainy_window') {
    c.strokeStyle = 'rgba(120,140,175,0.16)';
    c.lineWidth = 1;
    for (const m of motes) {
      const y = ((m.y + t * 0.32 * (0.6 + m.s)) % 1.1) - 0.05;
      const x = (m.x + y * 0.05) % 1;
      c.beginPath();
      c.moveTo(x * S.w, y * S.h);
      c.lineTo(x * S.w - 3, y * S.h + 14 + m.r * 4);
      c.stroke();
    }
  }
  c.restore();
}

function frame(nowMs: number) {
  const t = nowMs / 1000;
  S.golden += (S.goldenTarget - S.golden) * 0.035;
  if (Math.abs(S.goldenTarget - S.golden) < 0.002) S.golden = S.goldenTarget;
  S.lamps += (S.lampsTarget - S.lamps) * 0.05;
  const light = {
    golden: S.golden,
    night: S.room.theme === 'night',
    time: t,
    lampsOn: S.lamps,
    tint: S.room.palette?.golden,
    tintK: S.room.palette?.goldenK,
  };
  R.light = light;
  FX.light = light;
  FX.view = R.view;
  R.season = FX.season = currentSeason();

  drawBg(t);

  // Main room
  const c = roomCtx;
  c.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
  c.clearRect(0, 0, S.w, S.h);
  const d = S.drag ?? hoverGhost();
  const hidden = new Set<Placed>();
  if (d?.placed) {
    hidden.add(d.placed);
    for (const k of S.room.children(d.placed)) hidden.add(k);
  }
  const pulse = 0.5 + 0.5 * Math.sin(t * 4);
  S.order = R.drawRoom(S.room, {
    now: nowMs,
    hidden,
    showWallGrid:
      d && d.def.category === 'wall' ? (d.target.kind === 'wall' ? d.target.wall : null) : null,
    beforeItems: () => {
      // Welcome step 1: softly outlined floor tile for the armchair.
      if (
        S.mode === 'welcome' &&
        !S.room.items.some((p) => p.def.id === 'armchair') &&
        S.tray.some((e) => e.def.id === 'armchair')
      ) {
        R.softTile(1, 2, 1, 1, pulse);
      }
      if (d && d.target.kind === 'floor')
        R.footprint(d.target.x, d.target.y, fw(d.def, d.rot), fd(d.def, d.rot), d.target.ok);
    },
    afterHolder: (p) => {
      if (d && d.def.category === 'surface' && p !== d.placed) R.holderGlow(p, pulse);
    },
  });
  R.applyLighting();

  // FX layer: dragged item, badges, stars
  const f = fxCtx;
  f.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
  f.clearRect(0, 0, S.w, S.h);
  if (d) drawDragGhost(d, t);
  for (const p of S.room.items) {
    if (!p.rotateHint || hidden.has(p)) continue;
    const b = R.bounds.get(p.uid);
    if (b) drawRotateBadge((b.x0 + b.x1) / 2, b.y0 - 16 - Math.sin(t * 3) * 3);
  }
  S.stars = S.stars.filter((s) => nowMs - s.t0 < 1400);
  for (const s of S.stars) {
    const k = (nowMs - s.t0) / 1400;
    f.save();
    f.globalAlpha = 1 - k;
    f.font = `${Math.round(22 + 18 * Math.sin(k * Math.PI))}px Nunito, sans-serif`;
    f.textAlign = 'center';
    f.fillStyle = '#E0B354';
    f.fillText('★', s.x, s.y - k * 60);
    f.restore();
  }

  requestAnimationFrame(frame);
}

/** Mouse preview for tap-to-place: shows where the selected card would land. */
function hoverGhost(): Drag | null {
  const e = S.selected;
  const h = S.hoverPt;
  if (!e || !h || S.locked || overDock(h.x, h.y)) return null;
  const d: Drag = {
    def: e.def,
    rot: e.rot,
    from: 'tray',
    entry: e,
    sx: h.x,
    sy: h.y,
    touch: false,
    target: { kind: 'none', fx: 0, fy: 0 },
    id: -1,
  };
  d.target = computeTarget(d, h.x, h.y);
  return d.target.kind === 'none' ? null : d;
}

function drawDragGhost(d: Drag, _t: number) {
  const v = R.view;
  const tg = d.target;
  const lift = v.tw * 0.18;
  const f = fxCtx;
  if (d.def.category === 'wall') {
    let side: WallSide = 'R';
    let u = 0;
    let vv = 0;
    if (tg.kind === 'wall') {
      side = tg.wall;
      u = tg.u;
      vv = tg.v;
      // wall footprint highlight
      const P = (a: number, b: number) => (side === 'L' ? v.p(0.02, a, b) : v.p(a, 0.02, b));
      const q = [
        P(u, vv),
        P(u + d.def.width, vv),
        P(u + d.def.width, vv + d.def.depth),
        P(u, vv + d.def.depth),
      ];
      f.beginPath();
      f.moveTo(q[0]![0], q[0]![1]);
      for (const pt of q) f.lineTo(pt[0], pt[1]);
      f.closePath();
      f.fillStyle = tg.ok ? 'rgba(143,200,120,0.35)' : 'rgba(226,96,80,0.35)';
      f.fill();
      f.strokeStyle = tg.ok ? 'rgba(80,140,70,0.9)' : 'rgba(180,60,50,0.9)';
      f.stroke();
    } else if (tg.kind === 'none') {
      side = tg.wall ?? 'R';
      u = tg.u ?? 0;
      vv = tg.v ?? 0;
    }
    f.save();
    f.shadowColor = 'rgba(80,60,40,0.3)';
    f.shadowBlur = 14;
    f.shadowOffsetY = 8;
    FX.drawWallItem(d.def, side, u, vv, 0, 0.95, v.tw * 0.06);
    f.restore();
    return;
  }
  let ox: number, oy: number, oz: number;
  if (tg.kind === 'floor') {
    ox = tg.x;
    oy = tg.y;
    oz = 0;
  } else if (tg.kind === 'surface') {
    ox = tg.parent.x + tg.cx;
    oy = tg.parent.y + tg.cy;
    oz = tg.parent.def.surfaceHeight ?? 1;
    // surface cell highlight
    const q = [
      v.p(ox + 0.1, oy + 0.1, oz + 0.02),
      v.p(ox + 0.9, oy + 0.1, oz + 0.02),
      v.p(ox + 0.9, oy + 0.9, oz + 0.02),
      v.p(ox + 0.1, oy + 0.9, oz + 0.02),
    ];
    f.beginPath();
    f.moveTo(q[0]![0], q[0]![1]);
    for (const pt of q) f.lineTo(pt[0], pt[1]);
    f.closePath();
    f.fillStyle = tg.ok ? 'rgba(143,200,120,0.5)' : 'rgba(226,96,80,0.5)';
    f.fill();
  } else if (tg.kind === 'none') {
    ox = tg.fx;
    oy = tg.fy;
    oz = 0;
  } else return;
  // Drop shadow under the lifted item.
  const w = fw(d.def, d.rot);
  const dd = fd(d.def, d.rot);
  const [cx, cy] = v.p(ox + w / 2, oy + dd / 2, oz);
  f.beginPath();
  f.ellipse(cx, cy, ((w + dd) / 2) * v.tw * 0.36, ((w + dd) / 2) * v.th * 0.36, 0, 0, Math.PI * 2);
  f.fillStyle = 'rgba(80,60,40,0.18)';
  f.fill();
  FX.drawItem(d.def, d.rot, ox, oy, oz, 0, {
    scale: 1.05,
    lift,
    alpha: tg.kind === 'none' ? 0.75 : 0.96,
  });
  // Children travel with their holder.
  if (d.placed) {
    for (const k of S.room.children(d.placed))
      FX.drawItem(k.def, k.rot, ox + k.cx, oy + k.cy, d.def.surfaceHeight ?? 1, 0, {
        scale: 1.05,
        lift,
        alpha: 0.96,
      });
  }
  FX.applyLighting(0.6);
}

function drawRotateBadge(x: number, y: number) {
  const f = fxCtx;
  f.save();
  f.beginPath();
  f.arc(x, y, 15, 0, Math.PI * 2);
  f.fillStyle = '#8FA98B';
  f.shadowColor = 'rgba(0,0,0,0.15)';
  f.shadowBlur = 6;
  f.fill();
  f.shadowBlur = 0;
  f.fillStyle = '#fff';
  f.font = '800 17px Nunito, sans-serif';
  f.textAlign = 'center';
  f.textBaseline = 'middle';
  f.fillText('↻', x, y + 1);
  f.font = '800 11px Nunito, sans-serif';
  f.fillStyle = '#2C354D';
  f.fillText('Tap to rotate', x, y - 25);
  f.restore();
}

/**
 * The rotate hint is only for real touch devices (coarse pointer, or touch with no fine
 * pointer) held in portrait; CSS adds the portrait + width check. Mouse users never see
 * it, and anyone can dismiss it with "Play anyway".
 */
function setupRotateOverlay() {
  const touch =
    matchMedia('(pointer: coarse)').matches ||
    (navigator.maxTouchPoints > 0 && !matchMedia('(any-pointer: fine)').matches);
  document.body.classList.toggle('is-touch', touch);
  $('playAnyway').addEventListener('click', () => {
    $('rotateOverlay').classList.add('dismissed');
    resize();
  });
}

// ---------------------------------------------------------------- boot
async function boot() {
  try {
    await RundotGameAPI.initializeAsync();
  } catch (e) {
    console.warn('[PocketNook] SDK init failed; running with local state only', e);
  }
  const extraFloors = LOFT_FLOORS.filter((f) => f.id !== 'main').map((f) => f.id);
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('reset'))
    await resetSave(extraFloors);
  S.save = await loadSave(TODAY, extraFloors);
  if (!LOFT_FLOORS.some((f) => f.id === S.save.progress.loftFloor))
    S.save.progress.loftFloor = 'main';
  const prog = S.save.progress;
  prog.bonusStamps ??= [];
  prog.bonusBest ??= {};
  // Owned packs always have all of their (possibly newly added) items in My Loft.
  for (const b of BUNDLES)
    if (prog.purchasedBundles.includes(b.id))
      for (const it of b.items) if (!prog.unlockedItems.includes(it)) prog.unlockedItems.push(it);
  const st = S.save.progress.settings;
  if (!AMBIENCE_ORDER.includes(st.ambience)) st.ambience = 'off'; // unknown or older saved value
  sfx.setMuted(st.muted);
  resize();
  window.addEventListener('resize', resize);
  setupRotateOverlay();
  if (!S.save.progress.welcomeDone) {
    openWelcome();
  } else {
    S.started = true;
    $('titleCard').classList.add('gone');
    openDaily();
  }
  if (prog.reminders.enabled) void armReminder(false);
  setInterval(tickCountdowns, 15000);
  // The saved ambience starts on the first gesture (browsers block audio before one).
  sfx.ambience = st.ambience;
  if (st.ambience !== 'off') sfx.lastAmbience = st.ambience;
  sfx.mediaHints();
  keepAwake.install();
  requestAnimationFrame(frame);
  if (import.meta.env.DEV)
    (window as unknown as Record<string, unknown>).__nook = {
      S,
      R,
      sfx,
      keepAwake,
      refreshUI,
      openDaily,
      openLoft,
      showShop,
      showStamps,
      showScrapbook,
      completeNook,
      showBonus,
      showPolaroid,
      setReminders,
      tomorrowTeaserHtml,
      openBonus,
      openThemeRoom,
      remix,
      applyPurchase,
      BUNDLES,
      BONUS_ROOMS,
      ITEMS,
      Room,
      roomPreview,
      showPicks,
      showResult,
      communityPicks,
      switchFloor,
      setLook,
    };
  track('app_loaded', { welcomeDone: S.save.progress.welcomeDone });
}

void boot();
