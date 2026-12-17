import type { HandLandmarkerResult } from '@mediapipe/tasks-vision';
import { computePalm, createPalmMetrics, isRightHand } from '../gesture/palmMath';
import type { PalmMetrics } from '../gesture/palmMath';
import type { DisplayMapping } from './displayMapping';
import type { ImuStabilizer } from './imuStabilizer';
import { FILTER_PRESETS, OneEuroFilter, OneEuroFilter3 } from './oneEuroFilter';

/** Keep a hand alive this long after it stops being detected (motion blur). */
export const GRACE_MS = 200;
const MAX_SLOTS = 2;
const LANDMARKS = 21;

/**
 * A hand with a stable identity across frames. MediaPipe's output order can
 * swap between frames, so hands are matched to slots by nearest palm centre.
 * Render-time fields (cx.., nx.., palmWidth, openness) are filtered and
 * gyro-compensated; read them after update().
 */
export class TrackedHand {
  /** Stable id; a new id is issued whenever a slot is (re)acquired. */
  id = -1;
  active = false;
  /** True while held by the grace window (not seen in the latest result). */
  predicted = false;
  lastSeenMs = 0;
  rightHand = false;

  // Render-time outputs (scene space).
  cx = 0;
  cy = 0;
  cz = 0;
  nx = 0;
  ny = 0;
  nz = 1;
  palmWidth = 0;
  openness = 0;
  /** Gyro offset to add to `landmarks` when drawing them. */
  drawOffsetX = 0;
  drawOffsetY = 0;

  /** Raw landmarks in the gyro-stabilized frame (debug skeleton). */
  readonly landmarks = new Float32Array(LANDMARKS * 3);

  // Filtered values in the stabilized frame.
  sx = 0;
  sy = 0;
  sz = 0;
  readonly fPos = new OneEuroFilter3(FILTER_PRESETS.position);
  readonly fNormal = new OneEuroFilter3(FILTER_PRESETS.normal);
  readonly fWidth = new OneEuroFilter(FILTER_PRESETS.palmWidth);
  readonly fOpen = new OneEuroFilter(FILTER_PRESETS.openness);
  private fnx = 0;
  private fny = 0;
  private fnz = 1;
  private fWidthV = 0;
  private fOpenV = 0;

  acquire(id: number): void {
    this.id = id;
    this.active = true;
    this.fPos.reset();
    this.fNormal.reset();
    this.fWidth.reset();
    this.fOpen.reset();
  }

  release(): void {
    this.active = false;
    this.predicted = false;
    this.id = -1;
  }

  ingest(m: PalmMetrics, pts: Float32Array, ox: number, oy: number, right: boolean, t: number): void {
    this.lastSeenMs = t;
    this.predicted = false;
    this.rightHand = right;
    const p = this.fPos.filter(m.cx - ox, m.cy - oy, m.cz, t);
    this.sx = p[0];
    this.sy = p[1];
    this.sz = p[2];
    const n = this.fNormal.filter(m.nx, m.ny, m.nz, t);
    const len = Math.hypot(n[0], n[1], n[2]) || 1; // renormalize after filtering
    this.fnx = n[0] / len;
    this.fny = n[1] / len;
    this.fnz = n[2] / len;
    this.fWidthV = this.fWidth.filter(m.palmWidth, t);
    this.fOpenV = this.fOpen.filter(m.openness, t);
    for (let i = 0; i < LANDMARKS; i++) {
      this.landmarks[i * 3] = pts[i * 3] - ox;
      this.landmarks[i * 3 + 1] = pts[i * 3 + 1] - oy;
      this.landmarks[i * 3 + 2] = pts[i * 3 + 2];
    }
  }

  /** Re-apply the current gyro offset to the filtered, stabilized pose. */
  project(ox: number, oy: number): void {
    this.cx = this.sx + ox;
    this.cy = this.sy + oy;
    this.cz = this.sz;
    this.nx = this.fnx;
    this.ny = this.fny;
    this.nz = this.fnz;
    this.palmWidth = this.fWidthV;
    this.openness = this.fOpenV;
    this.drawOffsetX = ox;
    this.drawOffsetY = oy;
  }
}

/** Per-detection scratch, pre-allocated. */
interface Detection {
  metrics: PalmMetrics;
  pts: Float32Array;
  right: boolean;
  used: boolean;
}

export class HandStabilizer {
  readonly hands: readonly TrackedHand[];
  private readonly slots: TrackedHand[];
  private readonly dets: Detection[];
  private nextId = 1;

  constructor(
    private readonly mapping: DisplayMapping,
    private readonly imu: ImuStabilizer,
  ) {
    this.slots = [];
    this.dets = [];
    for (let i = 0; i < MAX_SLOTS; i++) {
      this.slots.push(new TrackedHand());
      this.dets.push({
        metrics: createPalmMetrics(),
        pts: new Float32Array(LANDMARKS * 3),
        right: false,
        used: false,
      });
    }
    this.hands = this.slots;
  }

  reset(): void {
    for (const s of this.slots) s.release();
  }

  /** Feed a fresh inference result (called only on new video frames). */
  ingest(result: HandLandmarkerResult, t: number): void {
    const ox = this.imu.offsetX;
    const oy = this.imu.offsetY;
    const mirrored = this.mapping.mirrored;
    let count = 0;
    const n = Math.min(result.landmarks.length, MAX_SLOTS);
    for (let h = 0; h < n; h++) {
      const lms = result.landmarks[h];
      const d = this.dets[count];
      for (let i = 0; i < LANDMARKS; i++) {
        const l = lms[i];
        this.mapping.landmarkToScene(l.x, l.y, l.z, d.pts, i);
      }
      d.right = isRightHand(result.handedness[h]?.[0]?.categoryName);
      if (computePalm(d.pts, d.right, mirrored, d.metrics)) {
        d.used = false;
        count++;
      }
    }

    // Match detections to active slots by nearest stabilized palm centre.
    // With at most 2×2 this is "keep" vs "swap": pick the cheaper.
    const a = this.slots[0];
    const b = this.slots[1];
    if (count === 2 && a.active && b.active) {
      const keep = this.cost(a, 0, ox, oy) + this.cost(b, 1, ox, oy);
      const swap = this.cost(a, 1, ox, oy) + this.cost(b, 0, ox, oy);
      this.assign(a, swap < keep ? 1 : 0, ox, oy, t);
      this.assign(b, swap < keep ? 0 : 1, ox, oy, t);
    } else {
      // Greedy cheapest (slot, detection) pair first. Slot order must not
      // decide: in the two-hand pose B hovers < 2 palm widths from A, so if A
      // blurs out for a frame, A's slot must not steal B's detection.
      for (let round = 0; round < MAX_SLOTS; round++) {
        let bestSlot: TrackedHand | null = null;
        let bestDet = -1;
        let bestCost = Infinity;
        for (let si = 0; si < MAX_SLOTS; si++) {
          const s = this.slots[si];
          if (!s.active || s.lastSeenMs === t) continue;
          // Reject implausible jumps (> 3 palm widths in one frame).
          const limit = (3 * s.palmWidth) ** 2 + 1;
          for (let i = 0; i < count; i++) {
            if (this.dets[i].used) continue;
            const c = this.cost(s, i, ox, oy);
            if (c < bestCost && c < limit) {
              bestCost = c;
              bestSlot = s;
              bestDet = i;
            }
          }
        }
        if (!bestSlot) break;
        this.assign(bestSlot, bestDet, ox, oy, t);
      }
    }

    // Unmatched slots: hold through the grace window.
    for (const s of this.slots) {
      if (s.active && s.lastSeenMs !== t) s.predicted = true;
    }
    // Leftover detections: acquire free slots.
    for (let i = 0; i < count; i++) {
      const d = this.dets[i];
      if (d.used) continue;
      let free: TrackedHand | null = null;
      for (const s of this.slots) {
        if (!s.active) {
          free = s;
          break;
        }
      }
      if (!free) break;
      free.acquire(this.nextId++);
      this.assign(free, i, ox, oy, t);
      free.project(ox, oy);
    }
  }

  /** Call once per rendered frame. Expires stale hands, applies gyro offset. */
  update(now: number): void {
    const ox = this.imu.offsetX;
    const oy = this.imu.offsetY;
    for (const s of this.slots) {
      if (!s.active) continue;
      if (now - s.lastSeenMs > GRACE_MS) {
        s.release();
        continue;
      }
      s.project(ox, oy);
    }
  }

  find(id: number): TrackedHand | null {
    for (const s of this.slots) if (s.active && s.id === id) return s;
    return null;
  }

  private cost(s: TrackedHand, di: number, ox: number, oy: number): number {
    const m = this.dets[di].metrics;
    const dx = m.cx - ox - s.sx;
    const dy = m.cy - oy - s.sy;
    return dx * dx + dy * dy;
  }

  private assign(s: TrackedHand, di: number, ox: number, oy: number, t: number): void {
    const d = this.dets[di];
    d.used = true;
    s.ingest(d.metrics, d.pts, ox, oy, d.right, t);
  }
}
