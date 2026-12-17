// Screen Wake Lock: keeps the phone screen gently awake while the player is in a room,
// so the ambience isn't cut off by the screen locking (mobile browsers suspend Web Audio
// when the screen turns off). Feature-detected; every call is wrapped so unsupported
// browsers, iframes without the permission, or low-battery refusals do nothing.

type Sentinel = {
  released: boolean;
  release(): Promise<void>;
  addEventListener(t: 'release', f: () => void): void;
};
type WakeLockApi = { request(type: 'screen'): Promise<Sentinel> };

/** With no ambience, stay awake this long after the last touch (then let the screen sleep). */
const IDLE_MS = 2 * 60 * 1000;

export class KeepAwake {
  private lock: Sentinel | null = null;
  private pending = false;
  private lastInput = Date.now();
  private api: WakeLockApi | null =
    'wakeLock' in navigator ? (navigator as Navigator & { wakeLock: WakeLockApi }).wakeLock : null;

  /**
   * @param inRoom true while the player is in a room (not on the title or a closed game)
   * @param ambienceOn true while an ambience is chosen
   * @param hostPaused true while the RUN.world host has paused the game
   */
  constructor(
    private inRoom: () => boolean,
    private ambienceOn: () => boolean,
    private hostPaused: () => boolean,
  ) {}

  get supported() {
    return !!this.api;
  }
  get held() {
    return !!this.lock && !this.lock.released;
  }

  install() {
    if (!this.api) return;
    const touched = () => {
      this.lastInput = Date.now();
      this.update();
    };
    for (const ev of ['pointerdown', 'keydown'])
      window.addEventListener(ev, touched, { capture: true, passive: true });
    // The browser drops the lock whenever the page is hidden: re-acquire on return.
    document.addEventListener('visibilitychange', () => this.update());
    window.addEventListener('pageshow', () => this.update());
    window.setInterval(() => this.update(), 15000);
    this.update();
  }

  private wanted() {
    if (document.hidden || this.hostPaused() || !this.inRoom()) return false;
    return this.ambienceOn() || Date.now() - this.lastInput < IDLE_MS;
  }

  /** Request or release to match the current state. Safe to call often. */
  update() {
    if (!this.api) return;
    if (this.wanted()) void this.acquire();
    else this.release();
  }

  private async acquire() {
    if (this.held || this.pending || !this.api) return;
    this.pending = true;
    try {
      const s = await this.api.request('screen');
      if (!this.wanted()) {
        void s.release().catch(() => undefined);
        return;
      }
      this.lock = s;
      s.addEventListener('release', () => {
        if (this.lock === s) this.lock = null;
      });
    } catch {
      /* not allowed here (permissions policy, battery saver, not visible): ignore */
    } finally {
      this.pending = false;
    }
  }

  release() {
    const s = this.lock;
    this.lock = null;
    if (s && !s.released) void s.release().catch(() => undefined);
  }
}
