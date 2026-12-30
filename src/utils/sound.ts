export const SOUND_MUTE_KEY = 'trackerdesk-sound-muted-v1';

let sharedAudioCtx: AudioContext | null = null;

export function isGlobalSoundMuted(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(SOUND_MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setGlobalSoundMuted(muted: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SOUND_MUTE_KEY, muted ? '1' : '0');
    }
  } catch {
    // ignore storage limits
  }
}

function resolveAudioContext(ctxRef?: { current: AudioContext | null }): AudioContext | null {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (ctxRef) {
      if (!ctxRef.current || ctxRef.current.state === 'closed') {
        ctxRef.current = new AudioCtx();
      }
      if (ctxRef.current.state === 'suspended') {
        ctxRef.current.resume().catch(() => undefined);
      }
      return ctxRef.current;
    }

    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => undefined);
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export interface AlertBeepOptions {
  force?: boolean;
  frequency?: number;
  endFrequency?: number;
  peakGain?: number;
  durationSec?: number;
  type?: OscillatorType;
  ctxRef?: { current: AudioContext | null };
}

/**
 * Plays a lightweight single-oscillator alert beep, reusing the shared AudioContext
 * and respecting the global mute flag unless `force: true` is passed.
 */
export function playAlertBeep(options: AlertBeepOptions = {}): void {
  const {
    force = false,
    frequency = 880,
    endFrequency,
    peakGain = 0.09,
    durationSec = 0.28,
    type = 'sine',
    ctxRef,
  } = options;

  if (!force && isGlobalSoundMuted()) return;
  const ctx = resolveAudioContext(ctxRef);
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(frequency, now);
    if (endFrequency && endFrequency > 0) {
      o.frequency.exponentialRampToValueAtTime(endFrequency, now + Math.min(0.14, durationSec * 0.5));
    }
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(Math.max(0.001, peakGain), now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    o.connect(g);
    g.connect(ctx.destination);
    o.start(now);
    o.stop(now + durationSec + 0.02);
  } catch {
    // ignore browser autoplay / audio restrictions
  }
}

/** Two-tone price alert chime (880 Hz -> 1174.66 Hz). */
export function playPriceAlertChime(force = false): void {
  if (!force && isGlobalSoundMuted()) return;
  const ctx = resolveAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    [880, 1174.66].forEach((freq, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(freq, now + i * 0.14);
      g.gain.setValueAtTime(0.001, now + i * 0.14);
      g.gain.exponentialRampToValueAtTime(0.09, now + i * 0.14 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.14 + 0.22);
      o.connect(g);
      g.connect(ctx.destination);
      o.start(now + i * 0.14);
      o.stop(now + i * 0.14 + 0.24);
    });
  } catch {
    // ignore browser autoplay / audio restrictions
  }
}

/** Rising breakout scanner chime (784 Hz -> 1046.5 Hz). */
export function playBreakoutAlertChime(force = false): void {
  playAlertBeep({
    force,
    frequency: 784,
    endFrequency: 1046.5,
    peakGain: 0.08,
    durationSec: 0.28,
    type: 'sine',
  });
}

/** Urgent double-pulse early breakout/breakdown ignition alarm. */
export function playEarlyIgnitionAlarm(direction: 'LONG' | 'SHORT', force = false): void {
  if (!force && isGlobalSoundMuted()) return;
  const ctx = resolveAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const freqs = direction === 'LONG' ? [660, 880, 1174.66] : [880, 660, 493.88];
    freqs.forEach((freq, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = direction === 'LONG' ? 'triangle' : 'sawtooth';
      o.frequency.setValueAtTime(freq, now + i * 0.11);
      g.gain.setValueAtTime(0.001, now + i * 0.11);
      g.gain.exponentialRampToValueAtTime(direction === 'LONG' ? 0.095 : 0.06, now + i * 0.11 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.11 + 0.16);
      o.connect(g);
      g.connect(ctx.destination);
      o.start(now + i * 0.11);
      o.stop(now + i * 0.11 + 0.18);
    });
  } catch {
    // ignore browser autoplay / audio restrictions
  }
}
