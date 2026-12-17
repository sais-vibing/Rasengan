/**
 * One-Euro filter (Casiez et al. 2012): low jitter when still, low lag when
 * moving fast. Cutoff rises with speed: fc = minCutoff + beta * |dx/dt|.
 * Allocation-free; timestamps in milliseconds.
 */
export interface OneEuroParams {
  /** Hz. Lower = smoother at rest. */
  minCutoff: number;
  /** Speed coefficient. Higher = less lag on fast thrusts. */
  beta: number;
  /** Hz, cutoff for the derivative estimate. */
  dCutoff: number;
}

const TWO_PI = Math.PI * 2;

function alpha(cutoff: number, dt: number): number {
  const tau = 1 / (TWO_PI * cutoff);
  return 1 / (1 + tau / dt);
}

export class OneEuroFilter {
  private x = 0;
  private dx = 0;
  private lastT = -1;
  constructor(private readonly p: OneEuroParams) {}

  reset(): void {
    this.lastT = -1;
    this.dx = 0;
  }

  filter(value: number, tMs: number): number {
    if (this.lastT < 0) {
      this.lastT = tMs;
      this.x = value;
      this.dx = 0;
      return value;
    }
    const dt = Math.max((tMs - this.lastT) / 1000, 1e-4);
    this.lastT = tMs;
    const rawDx = (value - this.x) / dt;
    this.dx += alpha(this.p.dCutoff, dt) * (rawDx - this.dx);
    const cutoff = this.p.minCutoff + this.p.beta * Math.abs(this.dx);
    this.x += alpha(cutoff, dt) * (value - this.x);
    return this.x;
  }

  get value(): number {
    return this.x;
  }
}

/**
 * Vector variant: one shared cutoff driven by the vector speed, so all axes
 * react together (per-axis cutoffs make diagonal motion lag unevenly).
 */
export class OneEuroFilter3 {
  readonly out = new Float64Array(3);
  private dx = new Float64Array(3);
  private lastT = -1;
  constructor(private readonly p: OneEuroParams) {}

  reset(): void {
    this.lastT = -1;
    this.dx.fill(0);
  }

  /** Filters (x, y, z) in place into `this.out` and returns it. */
  filter(x: number, y: number, z: number, tMs: number): Float64Array {
    const o = this.out;
    if (this.lastT < 0) {
      this.lastT = tMs;
      o[0] = x;
      o[1] = y;
      o[2] = z;
      this.dx.fill(0);
      return o;
    }
    const dt = Math.max((tMs - this.lastT) / 1000, 1e-4);
    this.lastT = tMs;
    const ad = alpha(this.p.dCutoff, dt);
    const d = this.dx;
    d[0] += ad * ((x - o[0]) / dt - d[0]);
    d[1] += ad * ((y - o[1]) / dt - d[1]);
    d[2] += ad * ((z - o[2]) / dt - d[2]);
    const speed = Math.hypot(d[0], d[1], d[2]);
    const a = alpha(this.p.minCutoff + this.p.beta * speed, dt);
    o[0] += a * (x - o[0]);
    o[1] += a * (y - o[1]);
    o[2] += a * (z - o[2]);
    return o;
  }
}

/** Tuned for scene-space CSS pixels (positions) and unit vectors (normals). */
export const FILTER_PRESETS = {
  position: { minCutoff: 1.6, beta: 0.012, dCutoff: 1.0 },
  normal: { minCutoff: 1.2, beta: 0.6, dCutoff: 1.0 },
  palmWidth: { minCutoff: 1.0, beta: 0.004, dCutoff: 1.0 },
  openness: { minCutoff: 3.0, beta: 0.3, dCutoff: 1.0 },
} as const satisfies Record<string, OneEuroParams>;
