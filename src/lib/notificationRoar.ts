import type { Notification } from '@/types';
import { getCallAudioContext } from '@/lib/webrtc/sharedAudioContext';
import { loadHubPrefs, saveHubPrefs } from '@/lib/virtualHub/avatars';
import { getCurrentUser } from '@/lib/auth';
import { createRecordedSound, publicSoundUrl, type RecordedSound } from '@/lib/audio/recordedSound';

/**
 * Notification roar: a short dragon roar (`public/sounds/notification-roar.mp3`,
 * about 3.3 s) when a new inbox notification arrives for the signed-in
 * person from someone else (reactions, comments, mentions, follows, tips,
 * badges). Money arriving (tips, transfers, credits) plays a low rumble
 * instead (`public/sounds/notification-hoard.mp3`, about 2.7 s), the dragon
 * over its hoard. Chat lines keep the bird chirp (`brain/chatChirp.ts`).
 * Plays through the one shared call AudioContext, stays silent until the
 * browser lets that context run, and roars at most once per
 * ROAR_MIN_GAP_MS so a sync catching up many notices is one roar.
 */

/** Minimum gap between roars; notices inside the window stay silent. */
export const ROAR_MIN_GAP_MS = 8000;
/** Output peak of the roar, a little above the chirp, well below full scale. */
export const ROAR_PEAK_GAIN = 0.3;

/** Kinds that roar: something another person did for or to this person. */
export const ROAR_TYPES: ReadonlySet<Notification['type']> = new Set<Notification['type']>([
  'reaction', 'comment', 'mention', 'follow', 'entanglement',
  'credits_received', 'wallet_deposit', 'badge_unlocked', 'bounty',
]);

/** Kinds that play the hoard rumble in place of the roar: money arriving. */
export const HOARD_TYPES: ReadonlySet<Notification['type']> = new Set<Notification['type']>([
  'credits_received', 'wallet_deposit',
]);

export const notificationRoarSound = createRecordedSound(publicSoundUrl('notification-roar.mp3'), ROAR_PEAK_GAIN, 'notificationRoar');
export const notificationHoardSound = createRecordedSound(publicSoundUrl('notification-hoard.mp3'), ROAR_PEAK_GAIN, 'notificationRoar');

/** Which recording a roaring notice plays. */
export function soundFor(type: Notification['type']): RecordedSound {
  return HOARD_TYPES.has(type) ? notificationHoardSound : notificationRoarSound;
}

export function isNotificationRoarEnabled(): boolean {
  try { return loadHubPrefs().notificationRoar !== false; } catch { return true; }
}

export function setNotificationRoarEnabled(enabled: boolean): void {
  saveHubPrefs({ notificationRoar: enabled });
}

/** Pure: should this notice roar on the device of `currentUserId`? */
export function shouldRoarFor(
  n: Pick<Notification, 'type' | 'userId' | 'triggeredBy'>,
  currentUserId: string | null | undefined,
): boolean {
  if (!currentUserId || n.userId !== currentUserId) return false; // written here for someone else
  if (n.triggeredBy === currentUserId) return false; // own action
  return ROAR_TYPES.has(n.type);
}

let lastRoarAt: number | null = null;

/** Test hook. */
export function resetNotificationRoar(): void {
  lastRoarAt = null;
  notificationRoarSound.reset();
  notificationHoardSound.reset();
}

function silent(reason: string): false {
  try { console.debug(`[notificationRoar] silent: ${reason}`); } catch { /* ignore */ }
  return false;
}

type RoarNotice = Pick<Notification, 'type' | 'userId' | 'triggeredBy'>;

function signedInId(): string | null | undefined {
  try { return getCurrentUser()?.id; } catch { return null; }
}

/** Still wanted now? Rechecked after any wait, since the switch or the signed-in person may have changed. */
function stillWanted(n: RoarNotice): boolean {
  return shouldRoarFor(n, signedInId()) && isNotificationRoarEnabled();
}

function playWhenReady(ctx: AudioContext, n: RoarNotice): void {
  const sound = soundFor(n.type);
  if (sound.play(ctx)) return;
  // First play of this sound: decode, then play (a short, one-off delay).
  void sound.load(ctx).then((buf) => {
    if (!buf || ctx.state !== 'running') return;
    if (!stillWanted(n)) { silent('no longer wanted after loading'); return; }
    sound.play(ctx);
  });
}

/**
 * Roar for a freshly stored notification when it is for the signed-in
 * person, from someone else, of a roaring kind, the roar is on and the
 * throttle allows it. Returns true when a roar was played or queued.
 */
export function roarForNotification(n: RoarNotice, now: number = Date.now()): boolean {
  if (!shouldRoarFor(n, signedInId())) return false;
  if (!isNotificationRoarEnabled()) return silent('turned off');
  if (lastRoarAt !== null && now - lastRoarAt < ROAR_MIN_GAP_MS) return silent('throttled');
  const ctx = getCallAudioContext();
  if (!ctx) return silent('no AudioContext yet');
  if (ctx.state === 'running') {
    lastRoarAt = now;
    try { playWhenReady(ctx, n); } catch { return silent('play failed'); }
    return true;
  }
  const activation = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
  if (ctx.state !== 'suspended' || (activation && !activation.hasBeenActive)) return silent(`audio ${ctx.state}, no gesture yet`);
  lastRoarAt = now;
  void ctx.resume().then(() => {
    if (ctx.state !== 'running') silent(`audio still ${ctx.state} after resume`);
    else if (!stillWanted(n)) silent('no longer wanted after resume');
    else playWhenReady(ctx, n);
  }).catch(() => silent('resume refused'));
  return true;
}
