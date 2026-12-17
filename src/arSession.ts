import type { GestureMode, FSMState } from './gesture/rasenganFSM';
import { RasenganFSM } from './gesture/rasenganFSM';
import type { CameraManager } from './tracking/cameraManager';
import { DisplayMapping } from './tracking/displayMapping';
import { HandStabilizer } from './tracking/handStabilizer';
import { HandTracker } from './tracking/handTracker';
import { ImuStabilizer } from './tracking/imuStabilizer';
import { RasenganScene } from './vfx/rasenganScene';

/** Mutable stats read by the HUD; `version` bumps when the HUD should re-read. */
export interface SessionStats {
  status: 'loading' | 'running' | 'error';
  error: string;
  fps: number;
  inferenceFps: number;
  state: FSMState;
  /** Openness of up to two tracked hands (NaN = not tracked). */
  openness: [number, number];
  anchorSlot: number;
  backend: string;
  delegate: string;
  gyro: boolean;
  model: string;
}

const STATS_INTERVAL_MS = 250;

/**
 * Owns the per-frame pipeline. One native requestAnimationFrame loop:
 *   new video frame? -> inference -> stabilizer (One-Euro + gyro)
 *   every tick       -> grace/expiry -> FSM -> render
 * Inference therefore runs only on new camera frames while rendering runs at
 * the display's native rate (60–120 Hz).
 */
export class ARSession {
  readonly stats: SessionStats = {
    status: 'loading',
    error: '',
    fps: 0,
    inferenceFps: 0,
    state: 'IDLE',
    openness: [NaN, NaN],
    anchorSlot: -1,
    backend: '—',
    delegate: '—',
    gyro: false,
    model: 'loading',
  };
  showSkeleton = false;

  private version = 0;
  private readonly listeners = new Set<() => void>();
  private readonly mapping = new DisplayMapping();
  private readonly imu = new ImuStabilizer();
  private readonly hands = new HandStabilizer(this.mapping, this.imu);
  private readonly fsm = new RasenganFSM();
  private tracker: HandTracker | null = null;
  private scene: RasenganScene | null = null;
  private rafId = 0;
  private disposed = false;
  private resizeObs: ResizeObserver | null = null;
  private unsubFsm: (() => void) | null = null;
  private cameraGen = -1;
  private viewW = 1;
  private viewH = 1;
  private lastVW = 0;
  private lastVH = 0;
  private lastFrameMs = 0;
  private statsWindowStart = 0;
  private frames = 0;
  private inferences = 0;

  // Pre-built frame descriptor handed to the scene each tick.
  private readonly frame = {
    state: 'IDLE' as FSMState,
    progress: 0,
    anchor: null as ReturnType<HandStabilizer['find']>,
    hands: this.hands.hands,
    debug: false,
  };

  constructor(
    private readonly camera: CameraManager,
    private readonly stage: HTMLElement,
    private readonly overlayHost: HTMLElement,
    mode: GestureMode,
  ) {
    this.fsm.mode = mode;
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getVersion = (): number => this.version;

  async start(): Promise<void> {
    try {
      this.imu.start();
      this.scene = new RasenganScene(this.overlayHost);
      const [tracker] = await Promise.all([HandTracker.load(), this.scene.init()]);
      if (this.disposed) return;
      this.tracker = tracker;
      this.stats.backend = this.scene.backendName;
      this.stats.delegate = tracker.delegate;

      this.resizeObs = new ResizeObserver(this.onResize);
      this.resizeObs.observe(this.stage);
      this.onResize();
      this.unsubFsm = this.fsm.subscribe(this.onFsmState);

      this.stats.status = 'running';
      this.notify();
      this.lastFrameMs = performance.now();
      this.statsWindowStart = this.lastFrameMs;
      this.rafId = requestAnimationFrame(this.loop);
    } catch (err) {
      console.error(err);
      this.stats.status = 'error';
      this.stats.error = err instanceof Error ? err.message : String(err);
      this.notify();
    }
  }

  setMode(mode: GestureMode): void {
    this.fsm.setMode(mode, performance.now());
  }

  setDebug(on: boolean): void {
    this.showSkeleton = on;
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObs?.disconnect();
    this.unsubFsm?.();
    this.imu.stop();
    this.scene?.dispose();
    this.scene = null;
    this.listeners.clear();
  }

  private loop = (): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min((now - this.lastFrameMs) / 1000, 0.1);
    this.lastFrameMs = now;

    const video = this.camera.video;
    if (this.camera.generation !== this.cameraGen) this.onNewStream();
    this.refreshMapping(video);

    const result = this.tracker?.detect(video, now) ?? null;
    if (result) {
      this.hands.ingest(result, now);
      this.inferences++;
    }
    this.hands.update(now);
    this.fsm.update(now, this.hands.hands);

    const f = this.frame;
    f.state = this.fsm.state;
    f.progress = this.fsm.progress;
    f.anchor = this.fsm.anchorId >= 0 ? this.hands.find(this.fsm.anchorId) : null;
    f.debug = this.showSkeleton;
    this.scene?.update(f, dt, now / 1000);

    this.frames++;
    if (now - this.statsWindowStart >= STATS_INTERVAL_MS) this.flushStats(now);
  };

  private flushStats(now: number): void {
    const secs = (now - this.statsWindowStart) / 1000;
    const s = this.stats;
    s.fps = this.frames / secs;
    s.inferenceFps = this.inferences / secs;
    this.frames = 0;
    this.inferences = 0;
    this.statsWindowStart = now;
    const hs = this.hands.hands;
    s.openness[0] = hs[0].active ? hs[0].openness : NaN;
    s.openness[1] = hs[1].active ? hs[1].openness : NaN;
    s.anchorSlot = hs[0].active && hs[0].id === this.fsm.anchorId ? 0 : hs[1].active && hs[1].id === this.fsm.anchorId ? 1 : -1;
    s.gyro = this.imu.hasGyro;
    s.model = this.scene?.modelStatus ?? 'loading';
    this.notify();
  }

  private refreshMapping(video: HTMLVideoElement): void {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (vw === 0 || vh === 0) return;
    const m = this.mapping;
    const mirrored = this.camera.mirrored;
    if (
      m.viewW !== this.viewW ||
      m.viewH !== this.viewH ||
      m.mirrored !== mirrored ||
      this.lastVW !== vw ||
      this.lastVH !== vh
    ) {
      this.lastVW = vw;
      this.lastVH = vh;
      m.update(vw, vh, this.viewW, this.viewH, mirrored);
      this.imu.configure(mirrored, vw, vh, m.scale);
    }
  }

  /** Camera flipped / restarted: coordinates jump, so start clean. */
  private onNewStream(): void {
    this.cameraGen = this.camera.generation;
    this.hands.reset();
    this.imu.reset();
    this.tracker?.resetFrameClock();
    this.fsm.reset(performance.now());
  }

  private onFsmState = (state: FSMState): void => {
    this.stats.state = state;
    this.notify();
  };

  private onResize = (): void => {
    const r = this.stage.getBoundingClientRect();
    this.viewW = Math.max(1, r.width);
    this.viewH = Math.max(1, r.height);
    this.scene?.resize(this.viewW, this.viewH);
  };

  private notify(): void {
    this.version++;
    for (const fn of this.listeners) fn();
  }
}
