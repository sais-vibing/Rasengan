/**
 * Shared AudioContext, unlocked by the "Enter AR" tap and reused by the
 * Milestone 2 spatial audio (PannerNode HRTF). No sound is produced yet.
 */
let ctx: AudioContext | null = null;

type WebkitWindow = Window & { webkitAudioContext?: typeof AudioContext };

export function getAudioContext(): AudioContext | null {
  return ctx;
}

/**
 * Call synchronously inside a user-gesture handler: creates the context and
 * calls resume() before returning, then plays one silent sample (older iOS
 * only fully unlocks output after a buffer is started inside the gesture).
 */
export function unlockAudio(): Promise<AudioContext> {
  try {
    if (!ctx) {
      const Ctor = window.AudioContext ?? (window as WebkitWindow).webkitAudioContext;
      if (!Ctor) return Promise.reject(new Error('Web Audio unavailable'));
      ctx = new Ctor({ latencyHint: 'interactive' });
    }
    const resumed = ctx.resume();
    const silent = ctx.createBuffer(1, 1, ctx.sampleRate);
    const src = ctx.createBufferSource();
    src.buffer = silent;
    src.connect(ctx.destination);
    src.start(0);
    const c = ctx;
    return resumed.then(() => c);
  } catch (err) {
    return Promise.reject(err);
  }
}
