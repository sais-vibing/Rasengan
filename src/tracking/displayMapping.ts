/**
 * The single place where camera-frame coordinates become screen coordinates.
 *
 * - The <video> is shown full-bleed with `object-fit: cover`, so a landscape
 *   frame is cropped on a portrait screen. Landmarks go through the same
 *   cover scale + centring offset or the overlay drifts off the hand.
 * - Front camera: the video is mirrored with CSS, and every X derived from
 *   landmarks (anchor, palm normal, later the PannerNode) is mirrored here.
 *
 * Output "scene space" (used by Three.js and the gesture math): CSS pixels,
 * origin at screen centre, +X right, +Y up, +Z toward the viewer.
 * Right-handed, so cross products keep their usual meaning.
 */
export class DisplayMapping {
  viewW = 1;
  viewH = 1;
  mirrored = false;
  /** CSS px per video px (object-fit: cover). */
  scale = 1;
  private videoW = 1;
  private videoH = 1;
  private offsetX = 0;
  private offsetY = 0;

  update(videoW: number, videoH: number, viewW: number, viewH: number, mirrored: boolean): void {
    if (videoW <= 0 || videoH <= 0 || viewW <= 0 || viewH <= 0) return;
    this.videoW = videoW;
    this.videoH = videoH;
    this.viewW = viewW;
    this.viewH = viewH;
    this.mirrored = mirrored;
    this.scale = Math.max(viewW / videoW, viewH / videoH);
    this.offsetX = (viewW - videoW * this.scale) * 0.5;
    this.offsetY = (viewH - videoH * this.scale) * 0.5;
  }

  /**
   * MediaPipe normalized landmark -> scene space. Writes into `out` at `i*3`.
   * MediaPipe z uses roughly the same scale as x (image width), so it gets
   * the x pixel scale; smaller z = closer to the camera = toward the viewer.
   */
  landmarkToScene(
    nx: number,
    ny: number,
    nz: number,
    out: Float32Array | number[],
    i: number,
  ): void {
    let x = this.offsetX + nx * this.videoW * this.scale;
    const y = this.offsetY + ny * this.videoH * this.scale;
    if (this.mirrored) x = this.viewW - x;
    out[i * 3] = x - this.viewW * 0.5;
    out[i * 3 + 1] = this.viewH * 0.5 - y;
    out[i * 3 + 2] = -nz * this.videoW * this.scale;
  }

  /** Mirror sign for any screen-space X quantity (+1 rear, -1 front). */
  get xSign(): 1 | -1 {
    return this.mirrored ? -1 : 1;
  }
}

/** CSS transform for the <video> element; derived from the same flag. */
export function videoMirrorTransform(mirrored: boolean): string {
  return mirrored ? 'scaleX(-1)' : 'none';
}
