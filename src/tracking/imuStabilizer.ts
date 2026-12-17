/**
 * Gyro-based camera-shake compensation.
 *
 * Integrates DeviceMotionEvent.rotationRate into an accumulated screen-space
 * offset (scene px, +Y up) describing how far the world has slid across the
 * screen because the phone rotated. Hand filtering runs in a "stabilized"
 * frame (measurement minus this offset) and the offset is added back at
 * render time, so:
 *   - phone shake moves the anchor instantly at render rate (not lagged by
 *     the One-Euro filter, not limited to the camera's ~30 Hz), and
 *   - during the 200 ms grace window after a tracking drop (motion blur),
 *     the held anchor keeps following the phone's rotation.
 *
 * Small-angle model: shift ≈ focalPx * Δθ. Roll (rotation about the screen
 * normal) is ignored. Signs were derived for a right-handed device frame
 * (x right, y up, z out of the screen) and should be confirmed on-device;
 * GYRO_SIGN flips both axes at once if they turn out inverted.
 */

const DEG2RAD = Math.PI / 180;
const GYRO_SIGN = 1;
/** Ignore tiny rates so sensor noise doesn't slowly drift the offset. */
const DEADZONE_DEG_S = 1.5;
/** Assumed horizontal FOV of the long side of the camera frame. */
const ASSUMED_HFOV_DEG = 68;

export type MotionPermission = 'granted' | 'denied' | 'not-required' | 'unsupported';

interface DeviceMotionEventWithPermission {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

/**
 * Call synchronously inside a user-gesture handler (iOS 13+ requirement).
 * The native call happens before this function returns.
 */
export function requestMotionPermission(): Promise<MotionPermission> {
  if (typeof DeviceMotionEvent === 'undefined') return Promise.resolve('unsupported');
  const ctor = DeviceMotionEvent as unknown as DeviceMotionEventWithPermission;
  if (typeof ctor.requestPermission !== 'function') return Promise.resolve('not-required');
  return ctor.requestPermission().then(
    (r) => (r === 'granted' ? 'granted' : 'denied'),
    () => 'denied' as const,
  );
}

export class ImuStabilizer {
  /** Accumulated world shift on screen, scene px (+X right, +Y up). */
  offsetX = 0;
  offsetY = 0;
  /** Magnitude of the latest rotation rate, deg/s (shake indicator). */
  angularSpeed = 0;
  /** True once at least one event with rotationRate has arrived. */
  hasGyro = false;

  private focalPx = 800;
  /** +1 rear camera, -1 front (mirrored display reverses apparent motion). */
  private camSign: 1 | -1 = 1;
  private lastEventTs = -1;
  private listening = false;

  start(): void {
    if (this.listening || typeof window === 'undefined') return;
    window.addEventListener('devicemotion', this.onMotion);
    this.listening = true;
  }

  stop(): void {
    window.removeEventListener('devicemotion', this.onMotion);
    this.listening = false;
  }

  /** Call when the camera, its frame size or the cover scale changes. */
  configure(mirrored: boolean, videoW: number, videoH: number, coverScale: number): void {
    this.camSign = mirrored ? -1 : 1;
    const longSidePx = Math.max(videoW, videoH) * coverScale;
    this.focalPx = longSidePx * 0.5 / Math.tan(ASSUMED_HFOV_DEG * 0.5 * DEG2RAD);
  }

  /** Offsets are relative; zero them whenever filters reset (camera flip). */
  reset(): void {
    this.offsetX = 0;
    this.offsetY = 0;
    this.lastEventTs = -1;
  }

  private onMotion = (e: DeviceMotionEvent) => {
    const r = e.rotationRate;
    if (!r || r.alpha === null || r.beta === null || r.gamma === null) return;
    this.hasGyro = true;
    const ts = e.timeStamp;
    if (this.lastEventTs < 0) {
      this.lastEventTs = ts;
      return;
    }
    const dt = Math.min(Math.max((ts - this.lastEventTs) / 1000, 0), 0.1);
    this.lastEventTs = ts;

    // rotationRate: beta = about device x, gamma = about device y (deg/s).
    const rx = Math.abs(r.beta) < DEADZONE_DEG_S ? 0 : r.beta;
    const ry = Math.abs(r.gamma) < DEADZONE_DEG_S ? 0 : r.gamma;
    this.angularSpeed = Math.hypot(r.alpha, r.beta, r.gamma);

    const s = this.camSign * GYRO_SIGN;
    // Device-frame screen shift (x right, y up). Rear camera: yaw left
    // (+gamma) slides content right; pitch up (+beta) slides content down.
    const dx = s * this.focalPx * ry * DEG2RAD * dt;
    const dy = -s * this.focalPx * rx * DEG2RAD * dt;

    // Rotate from device axes into current screen axes.
    const angle = (screen.orientation?.angle ?? 0) * DEG2RAD;
    const c = Math.cos(angle);
    const sn = Math.sin(angle);
    this.offsetX += dx * c - dy * sn;
    this.offsetY += dx * sn + dy * c;
  };
}
