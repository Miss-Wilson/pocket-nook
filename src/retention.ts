// Retention helpers: the opt-in daily parcel reminder and Polaroid sharing.
// Every SDK call is guarded: on hosts or browsers without these APIs nothing throws,
// the call just reports that it could not run.
import RundotGameAPI from '@series-inc/rundot-game-sdk/api';

const REMINDER_ID = 'pocket_nook_daily_parcel';
/** Local hour the reminder fires (9:00 in the player's time zone). */
const REMINDER_HOUR = 9;

export const REMINDER_TITLE = 'Pocket Nook';
export const REMINDER_BODY = 'Your daily parcel is waiting in Pocket Nook.';

/** The moment the next Daily Shared Nook arrives: local midnight tonight. */
export function nextParcelAt(now = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
}

/** "9h 14m", "14m", "under a minute". */
export function countdownText(ms: number): string {
  if (ms <= 0) return 'any moment now';
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return 'under a minute';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}

/**
 * When to remind: 9:00 today if today's parcel is still unopened and it is not 9 yet,
 * otherwise 9:00 tomorrow (the next parcel).
 */
export function reminderTime(todayDone: boolean, now = new Date()): Date {
  const today9 = new Date(now.getFullYear(), now.getMonth(), now.getDate(), REMINDER_HOUR, 0, 0, 0);
  if (!todayDone && now < today9) return today9;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, REMINDER_HOUR, 0, 0, 0);
}

export interface ReminderResult {
  /** The host accepted the schedule and returned a local notification id. */
  ok: boolean;
  id?: string;
  reason?: string;
}

function notificationsApi() {
  try {
    const n = (RundotGameAPI as unknown as { notifications?: typeof RundotGameAPI.notifications })
      .notifications;
    return n && typeof n.submitMessageAsync === 'function' ? n : null;
  } catch {
    return null;
  }
}

/** Cancel a previously scheduled reminder. Never throws. */
export async function cancelReminder(id: string | undefined): Promise<void> {
  if (!id) return;
  const n = notificationsApi();
  if (!n) return;
  try {
    await n.cancelNotification(id);
  } catch {
    /* already fired or unknown: nothing to do */
  }
}

/**
 * Arm the single daily reminder (replacing any earlier one).
 * `enableHost` is true only right after the player tapped "Remind me", so the game's
 * notification toggle on the host is switched on in response to their own choice.
 */
export async function scheduleReminder(
  previousId: string | undefined,
  todayDone: boolean,
  enableHost = false,
): Promise<ReminderResult> {
  await cancelReminder(previousId);
  const n = notificationsApi();
  if (!n) return { ok: false, reason: 'unsupported' };
  try {
    if (enableHost) {
      try {
        if (!(await n.isLocalNotificationsEnabled())) await n.setLocalNotificationsEnabled(true);
      } catch {
        /* older hosts: scheduling below still reports the outcome */
      }
    }
    const res = await n.submitMessageAsync({
      channels: ['local'],
      title: REMINDER_TITLE,
      body: REMINDER_BODY,
      triggerAt: reminderTime(todayDone).toISOString(),
      notificationId: REMINDER_ID,
      collapseKey: REMINDER_ID,
      payload: { reminder: 'daily_parcel' },
    });
    const local = res?.results?.find((r) => r.channel === 'local');
    // An undeliverable schedule resolves with no id (muted, permission denied, throttled).
    if (local?.status === 'scheduled' && local.id) return { ok: true, id: local.id };
    return { ok: false, reason: local?.reason ?? 'not_scheduled' };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : 'error' };
  }
}

// ---------------------------------------------------------------- sharing

export interface ShareInput {
  room: string;
  roomId: string;
  date: string;
  text: string;
  /** The styled Polaroid (frame + filter) as a JPEG, when it could be drawn. */
  image?: Blob | null;
  frame?: string;
  filter?: string;
}
export type ShareOutcome = 'image' | 'sdk' | 'native' | 'copied' | 'cancelled' | 'failed';

/** The plain game link used by the browser fallbacks. */
function gameLink(): string {
  return location.origin + location.pathname;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the textarea trick */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/**
 * Share a Polaroid: RUN SDK share link first (native share sheet on mobile, clipboard on web),
 * then the browser's own share sheet, then copying the link.
 */
/**
 * Share a Polaroid, best option first:
 * 1. the styled image itself through the SDK's file sharing (mobile share sheet),
 * 2. a tracked RUN.world share link (its params carry the chosen frame and filter),
 * 3. the browser's share sheet (with the image when it accepts files),
 * 4. copying the text and link.
 */
export async function sharePolaroid(s: ShareInput): Promise<ShareOutcome> {
  const social = (RundotGameAPI as unknown as { social?: typeof RundotGameAPI.social }).social;
  const fileName = 'pocket-nook-polaroid.jpeg';
  if (s.image && social && typeof social.canShareFileAsync === 'function') {
    try {
      const { supported } = await social.canShareFileAsync();
      if (supported) {
        const res = await social.shareFileAsync({
          data: s.image,
          filename: fileName,
          mimeType: 'image/jpeg',
          title: `${s.room} · Pocket Nook`,
          text: `${s.text} ${gameLink()}`,
        });
        return res?.cancelled ? 'cancelled' : 'image';
      }
    } catch {
      /* file sharing unavailable or rejected: try a share link next */
    }
  }
  try {
    if (social && typeof social.shareLinkAsync === 'function') {
      const res = await social.shareLinkAsync({
        shareParams: {
          ref: 'polaroid',
          room: s.roomId,
          date: s.date,
          frame: s.frame ?? 'classic',
          filter: s.filter ?? 'natural',
        },
        metadata: { title: `${s.room} · Pocket Nook`, description: s.text },
        slug: s.room,
      });
      if (res?.shareUrl) return 'sdk';
    }
  } catch {
    /* no host share support here: use the browser fallbacks */
  }
  const url = gameLink();
  if (typeof navigator.share === 'function') {
    try {
      const file = s.image ? new File([s.image], fileName, { type: 'image/jpeg' }) : null;
      if (file && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ title: 'Pocket Nook', text: `${s.text} ${url}`, files: [file] });
        return 'image';
      }
      await navigator.share({ title: 'Pocket Nook', text: s.text, url });
      return 'native';
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
      /* share sheet unavailable (desktop, iframe permissions): copy instead */
    }
  }
  return (await copyText(`${s.text} ${url}`)) ? 'copied' : 'failed';
}
