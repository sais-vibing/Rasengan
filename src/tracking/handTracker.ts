import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import type { HandLandmarkerResult } from '@mediapipe/tasks-vision';

/** WASM copied from the installed package by scripts/copy-mediapipe-wasm.mjs. */
const WASM_BASE = `${import.meta.env.BASE_URL}mediapipe/wasm`;
/** Official MediaPipe hand landmarker, float16. */
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export type Delegate = 'GPU' | 'CPU';

let shared: Promise<HandTracker> | null = null;

/**
 * Wraps HandLandmarker in VIDEO mode. detect() runs inference only when the
 * video has a new frame (video.currentTime changed) and returns null
 * otherwise, so the render loop can call it every rAF tick for free.
 */
export class HandTracker {
  private lastVideoTime = -1;
  private lastTimestamp = 0;

  private constructor(
    private readonly landmarker: HandLandmarker,
    readonly delegate: Delegate,
  ) {}

  /**
   * App-lifetime singleton: loading starts on page load (no permission
   * needed) so the model is usually ready by the time "Enter AR" is tapped.
   * Also keeps React StrictMode's double effects from making two landmarkers.
   */
  static load(): Promise<HandTracker> {
    shared ??= HandTracker.create().catch((err) => {
      shared = null; // allow a retry
      throw err;
    });
    return shared;
  }

  private static async create(): Promise<HandTracker> {
    const fileset = await FilesetResolver.forVisionTasks(WASM_BASE);
    const make = (delegate: Delegate) =>
      HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
    try {
      return new HandTracker(await make('GPU'), 'GPU');
    } catch (err) {
      // Some iOS / older Android GPUs reject the GPU delegate.
      console.warn('[HandTracker] GPU delegate failed, falling back to CPU', err);
      return new HandTracker(await make('CPU'), 'CPU');
    }
  }

  /** Forget the last frame time (call after a camera switch). */
  resetFrameClock(): void {
    this.lastVideoTime = -1;
  }

  detect(video: HTMLVideoElement, nowMs: number): HandLandmarkerResult | null {
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.videoWidth === 0) {
      return null;
    }
    const t = video.currentTime;
    if (t === this.lastVideoTime) return null;
    this.lastVideoTime = t;
    // currentTime only gates "new frame?". MediaPipe needs a strictly
    // increasing timestamp, and currentTime restarts at 0 on camera flip.
    const ts = nowMs > this.lastTimestamp ? nowMs : this.lastTimestamp + 1;
    this.lastTimestamp = ts;
    return this.landmarker.detectForVideo(video, ts);
  }
}
