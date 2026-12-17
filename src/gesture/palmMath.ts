/**
 * Palm geometry from 21 MediaPipe landmarks already mapped to scene space
 * (CSS px, +X right, +Y up, +Z toward the viewer, mirroring applied — see
 * tracking/displayMapping.ts). Flat Float32Array layout: [x0,y0,z0, x1,...].
 */

export const LM = {
  WRIST: 0,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_TIP: 12,
  RING_TIP: 16,
  PINKY_MCP: 17,
  PINKY_TIP: 20,
} as const;

const FINGERTIPS = [LM.THUMB_TIP, LM.INDEX_TIP, LM.MIDDLE_TIP, LM.RING_TIP, LM.PINKY_TIP] as const;

/**
 * MediaPipe Tasks documents handedness as the subject's real hand for an
 * unmirrored input image, which is what we feed it (raw getUserMedia frames).
 * Flip this if the debug arrow points out of the BACK of the hand.
 */
export const HANDEDNESS_LABEL_INVERTED = false;

export interface PalmMetrics {
  cx: number;
  cy: number;
  cz: number;
  /** Unit normal pointing out of the palm (inner) side. */
  nx: number;
  ny: number;
  nz: number;
  /** Distance between index MCP (5) and pinky MCP (17), scene px. */
  palmWidth: number;
  /** Mean fingertip-to-palm-centre distance / palmWidth. Open ≈ 1.8–2.2, fist ≈ 0.5–0.8. */
  openness: number;
}

export function createPalmMetrics(): PalmMetrics {
  return { cx: 0, cy: 0, cz: 0, nx: 0, ny: 0, nz: 1, palmWidth: 0, openness: 0 };
}

export function isRightHand(label: string | undefined): boolean {
  const right = label === 'Right';
  return HANDEDNESS_LABEL_INVERTED ? !right : right;
}

/**
 * Fills `out`. Returns false if the hand is degenerate (e.g. edge-on).
 *
 * Normal: with v5 = index MCP − wrist and v17 = pinky MCP − wrist, an
 * unmirrored RIGHT palm facing the camera (fingers up) has the index on
 * image-right, so cross(v5, v17) points at the camera (+Z), i.e. out of the
 * palm. Code computes cross(v17, v5), hence the -1 for right hands. A left
 * hand is the mirror image (sign flips), and the front-camera display
 * mirror flips it again.
 */
export function computePalm(
  p: Float32Array,
  rightHand: boolean,
  mirrored: boolean,
  out: PalmMetrics,
): boolean {
  const w = LM.WRIST * 3;
  const m = LM.MIDDLE_MCP * 3;
  const i5 = LM.INDEX_MCP * 3;
  const i17 = LM.PINKY_MCP * 3;

  // Palm centre: midpoint of wrist (0) and middle MCP (9).
  const cx = (p[w] + p[m]) * 0.5;
  const cy = (p[w + 1] + p[m + 1]) * 0.5;
  const cz = (p[w + 2] + p[m + 2]) * 0.5;

  const palmWidth = Math.hypot(p[i5] - p[i17], p[i5 + 1] - p[i17 + 1], p[i5 + 2] - p[i17 + 2]);
  if (palmWidth < 1e-3) return false;

  const ax = p[i17] - p[w];
  const ay = p[i17 + 1] - p[w + 1];
  const az = p[i17 + 2] - p[w + 2];
  const bx = p[i5] - p[w];
  const by = p[i5 + 1] - p[w + 1];
  const bz = p[i5 + 2] - p[w + 2];
  let nx = ay * bz - az * by;
  let ny = az * bx - ax * bz;
  let nz = ax * by - ay * bx;
  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-6) return false;
  const sign = (rightHand ? -1 : 1) * (mirrored ? -1 : 1);
  const k = sign / len;
  nx *= k;
  ny *= k;
  nz *= k;

  let sum = 0;
  for (let f = 0; f < FINGERTIPS.length; f++) {
    const t = FINGERTIPS[f] * 3;
    sum += Math.hypot(p[t] - cx, p[t + 1] - cy, p[t + 2] - cz);
  }

  out.cx = cx;
  out.cy = cy;
  out.cz = cz;
  out.nx = nx;
  out.ny = ny;
  out.nz = nz;
  out.palmWidth = palmWidth;
  out.openness = sum / FINGERTIPS.length / palmWidth;
  return true;
}

/** Minimal shape needed for the two-hand hover test. */
export interface PalmPose {
  cx: number;
  cy: number;
  cz: number;
  nx: number;
  ny: number;
  nz: number;
  palmWidth: number;
}

/**
 * Where B's palm centre sits relative to A's palm, in units of A.palmWidth:
 * `along` = projection onto A's normal (height above the palm),
 * `lateral` = distance off that normal axis.
 */
export function hoverRelation(
  a: PalmPose,
  b: PalmPose,
  out: { along: number; lateral: number },
): void {
  const dx = b.cx - a.cx;
  const dy = b.cy - a.cy;
  const dz = b.cz - a.cz;
  const along = dx * a.nx + dy * a.ny + dz * a.nz;
  const px = dx - along * a.nx;
  const py = dy - along * a.ny;
  const pz = dz - along * a.nz;
  out.along = along / a.palmWidth;
  out.lateral = Math.hypot(px, py, pz) / a.palmWidth;
}
