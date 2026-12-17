// Procedural Web Audio: no sound files needed.
import type { SoundKind } from './config';

export type Ambience = 'off' | 'rain' | 'lofi' | 'musicbox';

export const AMBIENCE_ORDER: Ambience[] = ['off', 'rain', 'lofi', 'musicbox'];
export const AMBIENCE_INFO: Record<Ambience, { icon: string; label: string }> = {
  off: { icon: '🔈', label: 'Off' },
  rain: { icon: '🌧', label: 'Rain' },
  lofi: { icon: '🎵', label: 'Lo-fi' },
  musicbox: { icon: '🎐', label: 'Music Box' },
};

type Ctx = AudioContext;

/** One running ambience: everything it creates is tracked so it can be torn down completely. */
interface AmbController {
  mode: Ambience;
  bus: GainNode;
  sources: Set<AudioScheduledSourceNode>;
  /** Long-lived effect nodes (filters, echo loop) to disconnect on teardown. */
  nodes: AudioNode[];
  timer: number;
  alive: boolean;
}

/** Lookahead scheduler settings: a short timer tick, notes placed on the audio clock. */
/** Per-mode trim so the modes feel equally loud (Music Box is sparse, so it sits a little lower on average but its plucks match the others). */
const AMB_LEVEL: Record<Ambience, number> = { off: 0, rain: 0.62, lofi: 1.45, musicbox: 2.0 };
const TICK_MS = 50;
const LOOKAHEAD = 0.3;

class Sfx {
  ctx: Ctx | null = null;
  muted = false;
  /** The ambience the player chose; it starts as soon as audio is allowed to run. */
  ambience: Ambience = 'off';
  private playing: Ambience = 'off';
  /** The single active ambience controller (never more than one). */
  private amb: AmbController | null = null;
  /** While scheduling for an ambience, new sources are registered to it. */
  private rec: AmbController | null = null;
  /** Output chain: [sfx -> compressor] + [ambience -> gentle leveller] -> master (mute) -> out (fades for interruptions). */
  private out: GainNode | null = null;
  private master: GainNode | null = null;
  private sfxIn: AudioNode | null = null;
  private ambIn: AudioNode | null = null;
  private brown: AudioBuffer | null = null;
  private white: AudioBuffer | null = null;
  private unlockedOnce = false;
  private outDown = false;
  private hideTimer = 0;
  /** Set when audio was paused or interrupted: the ambience is rebuilt fresh on return. */
  private needsRestart = false;
  /** The RUN.world host overlaid the game (SDK lifecycles.onPause): stay quiet until onResume. */
  private hostPaused = false;
  /** Last non-off ambience, so the media "play" button knows what to bring back. */
  lastAmbience: Exclude<Ambience, 'off'> = 'musicbox';
  /** Asks the game to switch ambience (so it can save the setting and update its button). */
  onAmbienceRequest: ((a: Ambience) => void) | null = null;

  /**
   * Listen to every kind of user gesture for the whole session. Mobile browsers
   * (iOS Safari in particular) only start or resume audio inside a gesture, and
   * can suspend/interrupt it again later (calls, tab switches, lock screen).
   */
  installUnlock() {
    const handler = () => this.unlock();
    for (const ev of ['pointerdown', 'touchstart', 'touchend', 'mousedown', 'click', 'keydown']) {
      window.addEventListener(ev, handler, { capture: true, passive: true });
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.pause();
      else this.resume(); // may need the next tap on iOS; the gesture handlers retry
    });
    window.addEventListener('pageshow', () => this.resume());
    window.addEventListener('pagehide', () => this.pause());
  }

  /**
   * Screen off, tab hidden or host overlay. Fade out, then pause the clock: no
   * throttled-timer gaps or catch-up bursts in the background. The ambience is
   * rebuilt from scratch when we come back (see onRunning).
   */
  pause(fromHost = false) {
    if (fromHost) this.hostPaused = true;
    const ctx = this.ctx;
    if (!ctx) return;
    this.needsRestart = true;
    this.fadeOut();
    clearTimeout(this.hideTimer);
    this.hideTimer = window.setTimeout(() => {
      if ((document.hidden || this.hostPaused) && ctx.state === 'running')
        void ctx.suspend().catch(() => undefined);
    }, 160);
  }

  /** Back to visible / host resumed. Browsers may still want a tap; the gesture handlers retry. */
  resume(fromHost = false) {
    if (fromHost) this.hostPaused = false;
    if (document.hidden || this.hostPaused) return;
    clearTimeout(this.hideTimer);
    this.unlock();
  }

  /** Create/resume the context. Safe to call often; must run inside a gesture the first time. */
  unlock() {
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      try {
        this.ctx = new AC({ latencyHint: 'interactive' });
      } catch {
        this.ctx = new AC();
      }
      this.build();
    }
    const ctx = this.ctx;
    if (document.hidden || this.hostPaused) return;
    const state = ctx.state as string; // iOS can report 'interrupted'
    if (state !== 'running') {
      void ctx.resume().then(
        () => this.onRunning(),
        () => undefined,
      );
    } else {
      this.onRunning();
    }
    if (!this.unlockedOnce) {
      // Classic iOS unlock: start a 1-sample silent buffer inside the gesture.
      try {
        const b = ctx.createBuffer(1, 1, 22050);
        const s = ctx.createBufferSource();
        s.buffer = b;
        s.connect(ctx.destination);
        s.start(0);
      } catch {
        /* ignore */
      }
    }
  }

  private onRunning() {
    if (!this.ctx || this.ctx.state !== 'running' || document.hidden || this.hostPaused) return;
    this.unlockedOnce = true;
    if (this.needsRestart) {
      // Rebuild the ambience while the output is still faded down: old loops stop,
      // a single fresh controller starts and fades in. Runs once per return, so
      // repeated resume/tap/statechange calls can't stack loops.
      this.needsRestart = false;
      if (this.amb) this.stopAmbience(0.05);
    }
    if (this.outDown) {
      // Back from an interruption: glide the volume back instead of jumping.
      this.outDown = false;
      const g = this.out!.gain;
      const now = this.ctx.currentTime;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.setTargetAtTime(1, now, 0.25);
    }
    if (this.playing !== this.ambience || (this.ambience !== 'off' && !this.amb))
      this.startAmbience();
  }

  private fadeOut() {
    if (!this.ctx || !this.out) return;
    this.outDown = true;
    const g = this.out.gain;
    const now = this.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.setTargetAtTime(0, now, 0.03);
  }

  private build() {
    const ctx = this.ctx!;
    this.out = ctx.createGain();
    this.out.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(this.out);
    // Sound effects: gentle compressor so they stay clear on small phone speakers.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20;
    comp.knee.value = 12;
    comp.ratio.value = 3;
    comp.attack.value = 0.01;
    comp.release.value = 0.25;
    comp.connect(this.master);
    this.sfxIn = comp;
    // Ambience has its own slow, light leveller, so sound effects never duck (pump) the music.
    const lev = ctx.createDynamicsCompressor();
    lev.threshold.value = -16;
    lev.knee.value = 18;
    lev.ratio.value = 2;
    lev.attack.value = 0.08;
    lev.release.value = 0.8;
    lev.connect(this.master);
    this.ambIn = lev;

    // Interruptions (calls, Siri, other apps): try to come back on our own when visible,
    // otherwise the next tap resumes us through installUnlock().
    ctx.onstatechange = () => {
      const st = ctx.state as string;
      if (st === 'running') this.onRunning();
      else if (st !== 'closed' && !document.hidden && !this.hostPaused) {
        this.needsRestart = true;
        this.fadeOut();
        void ctx.resume().then(
          () => this.onRunning(),
          () => undefined,
        );
      }
    };

    const len = ctx.sampleRate * 2;
    this.brown = ctx.createBuffer(1, len, ctx.sampleRate);
    this.white = ctx.createBuffer(1, len, ctx.sampleRate);
    const bd = this.brown.getChannelData(0);
    const wd = this.white.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      wd[i] = w * 0.7;
      last = (last + 0.04 * w) / 1.04;
      bd[i] = last * 3.2;
    }
    // Make the 2 s loops seamless (no tick at the wrap point).
    const fade = Math.floor(ctx.sampleRate * 0.02);
    for (const d of [bd, wd]) {
      for (let i = 0; i < fade; i++) {
        const k = i / fade;
        d[i] = d[i]! * k + d[len - fade + i]! * (1 - k);
      }
      for (let i = 0; i < fade; i++) d[len - fade + i] = d[i]!;
    }
  }

  /**
   * Media hints, all optional and feature-detected:
   * - iOS 16.4+ `navigator.audioSession`: 'playback' while an ambience plays, so it is
   *   treated as media rather than UI sound; 'ambient' when off, so taps respect the
   *   silent switch.
   * - `navigator.mediaSession`: "Pocket Nook Ambience" with play/pause wired to the
   *   ambience toggle (lock screen, headphones, notification shade where supported).
   */
  mediaHints() {
    const on = this.ambience !== 'off';
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    try {
      if (nav.audioSession) {
        const want = on ? 'playback' : 'ambient';
        if (nav.audioSession.type !== want) nav.audioSession.type = want;
      }
    } catch {
      /* unsupported */
    }
    const ms = 'mediaSession' in navigator ? navigator.mediaSession : null;
    if (!ms) return;
    try {
      if (typeof MediaMetadata !== 'undefined' && !ms.metadata) {
        ms.metadata = new MediaMetadata({
          title: 'Pocket Nook Ambience',
          artist: 'Pocket Nook',
          artwork: [
            {
              src: new URL('thumbnail.jpg', document.baseURI).href,
              sizes: '512x512',
              type: 'image/jpeg',
            },
          ],
        });
      }
      ms.playbackState = on ? 'playing' : 'paused';
      if (!this.mediaWired) {
        this.mediaWired = true;
        const ask = (a: Ambience) => {
          if (this.onAmbienceRequest) this.onAmbienceRequest(a);
          else this.setAmbience(a);
        };
        const handlers: [MediaSessionAction, () => void][] = [
          ['play', () => ask(this.lastAmbience)],
          ['pause', () => ask('off')],
          ['stop', () => ask('off')],
        ];
        for (const [action, fn] of handlers) {
          try {
            ms.setActionHandler(action, fn);
          } catch {
            /* action not supported here */
          }
        }
      }
    } catch {
      /* unsupported */
    }
  }
  private mediaWired = false;

  setMuted(m: boolean) {
    this.muted = m;
    if (this.master && this.ctx)
      this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.08);
  }

  /** Debug snapshot (used by tests). */
  stats() {
    return {
      state: this.ctx?.state ?? 'none',
      ambience: this.ambience,
      playing: this.playing,
      controllers: this.amb ? 1 : 0,
      sources: this.amb?.sources.size ?? 0,
    };
  }

  // ---------------------------------------------------------------- helpers
  /** Click-free envelope: starts from 0, linear attack, exponential decay, lands exactly on 0. */
  private env(g: GainNode, t: number, a: number, peak: number, dcy: number) {
    const p = Math.max(0.0002, peak);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(p, t + a);
    g.gain.exponentialRampToValueAtTime(Math.min(p, 0.0001), t + a + dcy);
    g.gain.linearRampToValueAtTime(0, t + a + dcy + 0.02);
  }

  private track(src: AudioScheduledSourceNode) {
    const a = this.rec;
    if (!a) return;
    a.sources.add(src);
    src.addEventListener('ended', () => {
      a.sources.delete(src);
      try {
        src.disconnect();
      } catch {
        /* ignore */
      }
    });
  }

  private noise(
    t: number,
    dur: number,
    type: BiquadFilterType,
    freq: number,
    q: number,
    peak: number,
    attack = 0.005,
    dest?: AudioNode,
    buf: 'brown' | 'white' = 'brown',
  ) {
    if (!this.ctx || !this.brown) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf === 'white' ? this.white : this.brown;
    src.playbackRate.value = 1 + Math.random() * 0.4;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = this.ctx.createGain();
    this.env(g, t, attack, peak, dur);
    src
      .connect(f)
      .connect(g)
      .connect(dest ?? this.sfxIn!);
    src.start(t, Math.random());
    src.stop(t + dur + attack + 0.05);
    this.track(src);
  }

  private tone(
    t: number,
    freq: number,
    dur: number,
    type: OscillatorType,
    peak: number,
    attack = 0.005,
    glideTo?: number,
    dest?: AudioNode,
  ) {
    if (!this.ctx) return;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t + dur * 0.6);
    const g = this.ctx.createGain();
    this.env(g, t, attack, peak, dur);
    o.connect(g).connect(dest ?? this.sfxIn!);
    o.start(t);
    o.stop(t + attack + dur + 0.05);
    this.track(o);
  }

  private ready() {
    return !!this.ctx && this.ctx.state === 'running' && !this.muted;
  }

  // ---------------------------------------------------------------- one-shots
  play(kind: SoundKind | 'pick' | 'unpack' | 'rotate' | 'deny' | 'star' | 'shutter' | 'stamp') {
    this.unlock();
    if (!this.ready()) return;
    const t = this.ctx!.currentTime + 0.01;
    switch (kind) {
      case 'wood': // soft wooden thud (with a little mid "knock" so phones can hear it)
        this.tone(t, 140, 0.18, 'sine', 0.5, 0.003, 70);
        this.tone(t, 320, 0.07, 'triangle', 0.18, 0.002, 200);
        this.noise(t, 0.08, 'bandpass', 900, 0.8, 0.35);
        break;
      case 'ceramic': // clink
        this.tone(t, 2350, 0.35, 'sine', 0.14);
        this.tone(t, 3610, 0.22, 'sine', 0.07);
        this.tone(t + 0.07, 2550, 0.25, 'sine', 0.06);
        this.tone(t, 180, 0.08, 'sine', 0.15, 0.002, 120);
        break;
      case 'leaf': // rustle
        for (let i = 0; i < 4; i++)
          this.noise(
            t + i * 0.045,
            0.07,
            'bandpass',
            3200 + Math.random() * 1800,
            1.4,
            0.22,
            0.01,
            undefined,
            'white',
          );
        this.tone(t, 160, 0.1, 'sine', 0.12, 0.003, 100);
        break;
      case 'soft':
        this.noise(t, 0.16, 'bandpass', 700, 0.6, 0.4, 0.01);
        this.tone(t, 110, 0.15, 'sine', 0.25, 0.005, 80);
        break;
      case 'pick':
        this.tone(t, 520, 0.08, 'sine', 0.1, 0.005, 640);
        break;
      case 'unpack':
        this.noise(t, 0.25, 'bandpass', 1400, 0.8, 0.26, 0.02, undefined, 'white');
        this.tone(t + 0.08, 660, 0.18, 'triangle', 0.09);
        this.tone(t + 0.16, 880, 0.22, 'triangle', 0.08);
        break;
      case 'rotate':
        this.tone(t, 400, 0.08, 'triangle', 0.12, 0.004, 520);
        this.noise(t, 0.05, 'highpass', 2000, 0.6, 0.06, 0.005, undefined, 'white');
        break;
      case 'deny':
        this.tone(t, 240, 0.14, 'triangle', 0.14, 0.005, 190);
        break;
      case 'star':
        [988, 1319, 1568].forEach((f, i) => this.tone(t + i * 0.07, f, 0.4, 'sine', 0.1));
        break;
      case 'shutter':
        this.noise(t, 0.04, 'highpass', 3000, 0.7, 0.3, 0.005, undefined, 'white');
        this.noise(t + 0.09, 0.05, 'highpass', 2500, 0.7, 0.25, 0.005, undefined, 'white');
        break;
      case 'stamp':
        this.tone(t, 90, 0.25, 'sine', 0.5, 0.003, 60);
        this.noise(t, 0.1, 'bandpass', 700, 0.6, 0.35);
        break;
    }
  }

  /** Warm major-7th chord for completion. */
  chord() {
    this.unlock();
    if (!this.ready()) return;
    const t = this.ctx!.currentTime + 0.02;
    const notes = [174.6, 261.6, 329.6, 392.0, 523.3, 659.3];
    notes.forEach((f, i) => {
      this.tone(t + i * 0.09, f, 2.6, 'triangle', 0.08, 0.08);
      this.tone(t + i * 0.09, f * 2.003, 1.8, 'sine', 0.025, 0.1);
    });
  }

  // ---------------------------------------------------------------- ambience
  /** Choose an ambience. Call from the toggle's click so it can also resume audio. */
  setAmbience(a: Ambience) {
    this.ambience = a;
    if (a !== 'off') this.lastAmbience = a;
    this.mediaHints();
    if (this.ctx && this.ctx.state === 'running') this.startAmbience();
    // Resumes the context inside the gesture; the ambience starts once it is running.
    this.unlock();
  }

  /** Replace the one active controller: the old one fades out while the new one fades in. */
  private startAmbience() {
    const mode = this.ambience;
    if (this.playing === mode && (mode === 'off' || this.amb)) return;
    this.stopAmbience(0.9);
    this.playing = mode;
    if (!this.ctx || mode === 'off') return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0, now);
    bus.gain.linearRampToValueAtTime(AMB_LEVEL[mode], now + 1.6);
    bus.connect(this.ambIn!);
    const a: AmbController = { mode, bus, sources: new Set(), nodes: [], timer: 0, alive: true };
    this.amb = a;
    this.rec = a;
    try {
      if (mode === 'rain') this.startRain(a);
      else if (mode === 'musicbox') this.startMusicBox(a);
      else this.startLofi(a);
    } finally {
      this.rec = null;
    }
  }

  /** Stop timers, fade the bus, stop every tracked source and disconnect: nothing keeps running. */
  private stopAmbience(fade = 0.6) {
    const a = this.amb;
    this.amb = null;
    this.playing = 'off';
    if (!a) return;
    a.alive = false;
    clearTimeout(a.timer);
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const g = a.bus.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(0, now + fade);
    for (const s of a.sources) {
      try {
        s.stop(now + fade + 0.05);
      } catch {
        /* already stopped */
      }
    }
    window.setTimeout(
      () => {
        for (const s of a.sources) {
          try {
            s.stop();
            s.disconnect();
          } catch {
            /* ignore */
          }
        }
        a.sources.clear();
        for (const n of a.nodes) {
          try {
            n.disconnect();
          } catch {
            /* ignore */
          }
        }
        a.nodes.length = 0;
        a.bus.disconnect();
      },
      (fade + 0.3) * 1000,
    );
  }

  /**
   * Lookahead scheduler: a short timer only *decides*; every note is placed on
   * audioCtx.currentTime. Steps are on a fixed grid of the audio clock, so tempo never
   * drifts, and after a stall the grid skips forward instead of bursting out late notes.
   */
  private runScheduler(
    a: AmbController,
    stepDur: number,
    onStep: (t: number, step: number) => void,
  ) {
    const ctx = this.ctx!;
    let next = ctx.currentTime + 0.1;
    let step = 0;
    const tick = () => {
      if (!a.alive) return;
      if (ctx.state === 'running') {
        const now = ctx.currentTime;
        if (next < now) {
          const skip = Math.ceil((now - next) / stepDur);
          next += skip * stepDur;
          step += skip;
        }
        this.rec = a;
        try {
          while (next < now + LOOKAHEAD) {
            onStep(next, step);
            next += stepDur;
            step++;
          }
        } finally {
          this.rec = null;
        }
      }
      a.timer = window.setTimeout(tick, TICK_MS);
    };
    tick();
  }

  private loopNoise(bus: AudioNode, buf: AudioBuffer, chain: AudioNode[], gain: number): GainNode {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const g = ctx.createGain();
    g.gain.value = gain;
    let node: AudioNode = src;
    for (const c of chain) node = node.connect(c);
    node.connect(g).connect(bus);
    src.start(ctx.currentTime, Math.random() * 1.5);
    this.track(src);
    return g;
  }

  private filter(type: BiquadFilterType, freq: number, q = 0.7) {
    const f = this.ctx!.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }

  /** Rain tuned for small speakers: body in the 800 Hz to 3.5 kHz band, plus droplets and a soft high crackle. */
  private startRain(a: AmbController) {
    const ctx = this.ctx!;
    const bus = a.bus;
    // Main body of the rain.
    const body = this.loopNoise(
      bus,
      this.white!,
      [
        this.filter('highpass', 800),
        this.filter('lowpass', 3500),
        this.filter('peaking', 1800, 0.6),
      ],
      0.55,
    );
    // Softer, higher hiss.
    this.loopNoise(bus, this.white!, [this.filter('highpass', 4200)], 0.07);
    // A little low warmth (barely audible on phones, nice on headphones).
    this.loopNoise(bus, this.brown!, [this.filter('lowpass', 500)], 0.12);
    // Slow gusts.
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const depth = ctx.createGain();
    depth.gain.value = 0.12;
    lfo.connect(depth).connect(body.gain);
    lfo.start(ctx.currentTime);
    this.track(lfo);
    // Droplets and crackle, placed at random points inside each 90 ms step.
    const step = 0.09;
    this.runScheduler(a, step, (t) => {
      if (Math.random() < 0.75)
        this.noise(
          t + Math.random() * step,
          0.025 + Math.random() * 0.03,
          'bandpass',
          1800 + Math.random() * 3200,
          3,
          0.08 + Math.random() * 0.12,
          0.002,
          bus,
          'white',
        );
      if (Math.random() < 0.18)
        this.tone(
          t + Math.random() * step,
          1500 + Math.random() * 2000,
          0.06,
          'sine',
          0.035 + Math.random() * 0.03,
          0.002,
          undefined,
          bus,
        );
      if (Math.random() < 0.35)
        this.noise(
          t + Math.random() * step,
          0.008,
          'highpass',
          5000,
          1,
          0.05 * Math.random(),
          0.001,
          bus,
          'white',
        );
    });
  }

  /** Lo-fi: warm electric-piano chords over a soft pad and bass, with vinyl warmth. */
  private startLofi(a: AmbController) {
    const bus = a.bus;
    // Everything musical goes through a warm low-pass "tape" filter.
    const warm = this.filter('lowpass', 2400, 0.5);
    warm.connect(bus);
    // Vinyl warmth: quiet filtered hiss + low rumble.
    this.loopNoise(bus, this.white!, [this.filter('bandpass', 2200, 0.4)], 0.025);
    this.loopNoise(bus, this.brown!, [this.filter('lowpass', 300)], 0.06);

    // Dm9 - G13 - Cmaj9 - Am9, slowly cycling (72 bpm, 4 beats a chord), on an 8th-note grid.
    const prog = [
      [146.8, 174.6, 220.0, 261.6, 329.6],
      [98.0, 174.6, 246.9, 329.6, 440.0],
      [130.8, 164.8, 246.9, 293.7, 392.0],
      [110.0, 196.0, 261.6, 329.6, 493.9],
    ];
    const beat = 60 / 72;
    const eighth = beat / 2;
    this.runScheduler(a, eighth, (t, step) => {
      const pos = step % 8;
      const ch = prog[Math.floor(step / 8) % prog.length]!;
      const [root, ...upper] = ch;
      if (pos === 0) {
        this.bass(t, root! / 2, beat * 3.5, warm);
        this.pad(t, upper, beat * 4, warm);
        upper.forEach((f, i) => this.epiano(t + i * 0.035, f, beat * 2.6, 0.06, warm));
      } else if (pos === 5) {
        // A softer re-strike on the "and" of beat 3.
        upper.slice(1).forEach((f, i) => this.epiano(t + i * 0.03, f, beat * 1.3, 0.03, warm));
      }
      // Gentle brushed hat on beats 2 and 4.
      if (pos === 2 || pos === 6)
        this.noise(t, 0.05, 'highpass', 6500, 0.7, 0.025, 0.003, bus, 'white');
      // Occasional vinyl crackles anywhere in the step.
      const n = Math.random() < 0.6 ? 1 + Math.floor(Math.random() * 3) : 0;
      for (let i = 0; i < n; i++)
        this.noise(
          t + Math.random() * eighth,
          0.006,
          'bandpass',
          3000 + Math.random() * 3000,
          1.5,
          0.03 + Math.random() * 0.05,
          0.001,
          bus,
          'white',
        );
    });
  }

  /**
   * Music Box: sparse, bell-like plucks on a C major pentatonic, wandering in small steps,
   * in 8-beat phrases that breathe at the end. A soft low tine marks each phrase
   * (C - Am - F - G), a gentle echo adds space and a warm low-pass rounds the bells.
   */
  private startMusicBox(a: AmbController) {
    const ctx = this.ctx!;
    const bus = a.bus;
    const keep = <T extends AudioNode>(n: T) => (a.nodes.push(n), n);
    // Voice -> warm low-pass -> bus, plus an echo send with a darkening feedback loop.
    const voice = keep(ctx.createGain());
    const warm = keep(this.filter('lowpass', 3600, 0.5));
    voice.connect(warm).connect(bus);
    const send = keep(ctx.createGain());
    send.gain.value = 0.24;
    const delay = keep(ctx.createDelay(1.5));
    delay.delayTime.value = 0.64; // a dotted-quarter-ish echo at this tempo
    const fb = keep(ctx.createGain());
    fb.gain.value = 0.32;
    const dark = keep(this.filter('lowpass', 1900, 0.5));
    voice.connect(send).connect(delay).connect(dark).connect(fb).connect(delay);
    dark.connect(bus);
    // Light warmth: a barely-there low room tone.
    this.loopNoise(bus, this.brown!, [this.filter('lowpass', 380)], 0.035);

    // C major pentatonic, G4 to E6.
    const scale = [392.0, 440.0, 523.3, 587.3, 659.3, 784.0, 880.0, 1046.5, 1174.7, 1318.5];
    const roots = [130.8, 110.0, 87.3, 98.0];
    const beat = 60 / 70;
    const eighth = beat / 2;
    const PHRASE = 16;
    let idx = 4;
    this.runScheduler(a, eighth, (t, step) => {
      const pos = step % PHRASE;
      const phrase = Math.floor(step / PHRASE);
      const sparse = phrase % 4 === 3; // every 4th phrase is a quiet breath
      if (pos === 0) {
        const root = roots[phrase % roots.length]!;
        this.tine(t, root * 2, 0.05, voice, 3.6);
        this.tine(t + 0.02, root * 3, 0.02, voice, 2.6);
      }
      // Rest at the end of every phrase.
      if (pos >= PHRASE - 3) return;
      const chance =
        pos === 0
          ? sparse
            ? 0.5
            : 1
          : pos % 2 === 0
            ? sparse
              ? 0.18
              : 0.42
            : sparse
              ? 0.04
              : 0.12;
      if (Math.random() >= chance) return;
      // Small steps, drifting back toward the middle of the range.
      const r = Math.random();
      let move = r < 0.3 ? -1 : r < 0.6 ? 1 : r < 0.75 ? -2 : r < 0.9 ? 2 : 0;
      if (idx > 7 && move > 0) move = -move;
      if (idx < 2 && move < 0) move = -move;
      idx = Math.max(0, Math.min(scale.length - 1, idx + move));
      const f = scale[idx]!;
      // Slightly human timing and touch; stays on the audio clock.
      const tt = t + Math.random() * 0.012;
      const vel = 0.055 + Math.random() * 0.03;
      this.tine(tt, f, vel, voice);
      // Phrase openings sometimes add a soft lower harmony note.
      if (pos === 0 && idx >= 2 && Math.random() < 0.6)
        this.tine(tt + 0.045, scale[idx - 2]!, vel * 0.55, voice);
    });
  }

  /**
   * One music-box tine: a pure fundamental with a faint shimmer, a bell partial that fades
   * quickly and a tiny pluck transient. Lower notes ring longer, like a real comb.
   */
  private tine(t: number, f: number, peak: number, dest: AudioNode, ring?: number) {
    const ctx = this.ctx!;
    const dcy = ring ?? Math.max(1.3, Math.min(2.8, 3.3 - f / 600));
    const partials: [number, number, number][] = [
      // [frequency ratio, relative level, decay as a share of the ring]
      [1, 1, 1],
      [1.0017, 0.28, 0.85], // a few cents sharp: slow, warm beating
      [2.0, 0.1, 0.5],
      [3.0, 0.16, 0.22],
      [5.42, 0.05, 0.08], // inharmonic "tink"
    ];
    for (const [ratio, lvl, d] of partials) {
      const pf = f * ratio;
      if (pf > 9000) continue;
      const o = ctx.createOscillator();
      o.frequency.value = pf;
      const g = ctx.createGain();
      this.env(g, t, 0.003, peak * lvl, dcy * d);
      o.connect(g).connect(dest);
      o.start(t);
      o.stop(t + 0.003 + dcy * d + 0.06);
      this.track(o);
    }
    this.noise(t, 0.012, 'highpass', 4200, 0.7, peak * 0.22, 0.001, dest, 'white');
  }

  /** FM electric piano voice: sine carrier with a decaying modulator, a soft bell and a tremolo stage. */
  private epiano(t: number, f: number, dur: number, peak: number, dest: AudioNode) {
    const ctx = this.ctx!;
    const car = ctx.createOscillator();
    car.frequency.value = f;
    const mod = ctx.createOscillator();
    mod.frequency.value = f;
    const idx = ctx.createGain();
    idx.gain.setValueAtTime(f * 1.4, t);
    idx.gain.exponentialRampToValueAtTime(f * 0.05, t + 0.6);
    mod.connect(idx).connect(car.frequency);
    const bell = ctx.createOscillator();
    bell.frequency.value = f * 4;
    const bellG = ctx.createGain();
    this.env(bellG, t, 0.004, peak * 0.15, 0.25);
    bell.connect(bellG).connect(dest);
    // Note envelope, then a separate tremolo stage (so the tremolo can never outlive the envelope).
    const g = ctx.createGain();
    this.env(g, t, 0.008, peak, dur);
    const tremStage = ctx.createGain();
    tremStage.gain.value = 1;
    const trem = ctx.createOscillator();
    trem.frequency.value = 4.5;
    const tremDepth = ctx.createGain();
    tremDepth.gain.value = 0.15;
    trem.connect(tremDepth).connect(tremStage.gain);
    car.connect(g).connect(tremStage).connect(dest);
    const end = t + 0.008 + dur + 0.08;
    for (const o of [car, mod, bell, trem]) {
      o.start(t);
      o.stop(end);
      this.track(o);
    }
  }

  private pad(t: number, notes: number[], dur: number, dest: AudioNode) {
    const ctx = this.ctx!;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    const g = ctx.createGain();
    // Slow linear swell and release; overlaps the next chord's swell for a seamless bed.
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.03, t + 1.2);
    g.gain.setValueAtTime(0.03, t + dur - 0.2);
    g.gain.linearRampToValueAtTime(0, t + dur + 0.6);
    lp.connect(g).connect(dest);
    for (const f of notes.slice(0, 3)) {
      for (const det of [-6, 6]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        o.detune.value = det;
        o.connect(lp);
        o.start(t);
        o.stop(t + dur + 0.65);
        this.track(o);
      }
    }
  }

  private bass(t: number, f: number, dur: number, dest: AudioNode) {
    this.tone(t, f, dur, 'sine', 0.16, 0.03, undefined, dest);
    this.tone(t, f * 2, dur * 0.5, 'triangle', 0.03, 0.03, undefined, dest);
  }
}

export const sfx = new Sfx();
