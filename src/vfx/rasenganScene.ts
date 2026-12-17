import {
  ArrowHelper,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Line,
  LineBasicNodeMaterial,
  LineSegments,
  OrthographicCamera,
  Scene,
  SphereGeometry,
  Vector3,
  WebGPURenderer,
  WireframeGeometry,
} from 'three/webgpu';
import type { FSMState } from '../gesture/rasenganFSM';
import type { TrackedHand } from '../tracking/handStabilizer';
import { RasenganModel } from './rasenganModel';
import type { ModelStatus } from './rasenganModel';

/** Anchor sits this far above the palm along its normal (× palmWidth). */
const ANCHOR_OFFSET = 0.65;
/** Rasengan DIAMETER relative to palmWidth (Milestone 1 sphere size). */
const DIAMETER_SCALE = 1.0;
const RING_SEGMENTS = 96;

const COLORS = {
  CHARGING: 0xffb020,
  ACTIVE: 0x00d4ff,
  DISMISSING: 0xff3b7f,
  skeleton: 0xffffff,
  skeletonAnchor: 0x00d4ff,
} as const;

/** MediaPipe hand topology (pairs of landmark indices). */
const HAND_CONNECTIONS: readonly number[] = [
  0, 1, 1, 2, 2, 3, 3, 4, // thumb
  0, 5, 5, 6, 6, 7, 7, 8, // index
  5, 9, 9, 10, 10, 11, 11, 12, // middle
  9, 13, 13, 14, 14, 15, 15, 16, // ring
  13, 17, 0, 17, 17, 18, 18, 19, 19, 20, // pinky + palm
];

export interface SceneFrame {
  state: FSMState;
  progress: number;
  anchor: TrackedHand | null;
  hands: readonly TrackedHand[];
  /** Debug overlay: skeletons, normal arrows, wireframe anchor. */
  debug: boolean;
}

/**
 * Transparent WebGPU canvas over the video with an orthographic camera in
 * CSS-pixel units (scene space from displayMapping.ts), so overlay and video
 * line up 1:1. The anchor group sits at palmCentre + palmNormal *
 * (palmWidth * 0.65), its +Y axis follows the palm normal (spin axis), and it
 * works in "diameter units": scale = palmWidth * DIAMETER_SCALE, so the
 * diameter-1 GLB and the r=0.5 debug wireframe both span one palm width.
 * Everything is allocated in the constructor/init; update() allocates nothing.
 */
export class RasenganScene {
  readonly canvas: HTMLCanvasElement;
  backendName = 'initializing';

  private renderer: WebGPURenderer | null = null;
  private disposed = false;
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, -10000, 10000);

  private readonly anchorGroup = new Group();
  private readonly model = new RasenganModel();
  /** Wireframe anchor: shown in debug mode, or as fallback until the GLB loads. */
  private readonly debugGroup = new Group();
  private readonly sphereGeo: WireframeGeometry;
  private readonly sphereMat = new LineBasicNodeMaterial({ color: COLORS.ACTIVE, transparent: true });
  private readonly sphere: LineSegments;
  private readonly innerMat = new LineBasicNodeMaterial({ color: 0xffffff, transparent: true, opacity: 0.5 });
  private readonly inner: LineSegments;
  private readonly ringGeo = new BufferGeometry();
  private readonly ringMat = new LineBasicNodeMaterial({ color: COLORS.CHARGING, transparent: true });
  private readonly ring: Line;
  private readonly arrow: ArrowHelper;

  private readonly skeletons: LineSegments[] = [];
  private readonly skeletonMats: LineBasicNodeMaterial[] = [];
  /** Debug: palm normal of every tracked hand, visible even in IDLE. */
  private readonly handArrows: ArrowHelper[] = [];

  // Scratch (pre-allocated; reused every frame).
  private readonly vCentre = new Vector3();
  private readonly vNormal = new Vector3();
  private readonly vAnchor = new Vector3();
  private readonly lastAnchor = new Vector3();
  private readonly lastNormal = new Vector3(0, 0, 1);
  private readonly up = new Vector3(0, 1, 0);
  private lastPalmWidth = 80;
  private readonly tmpColor = new Color();
  private readonly white = new Color(0xffffff);
  private spin = 0;

  constructor(container: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'ar-layer pointer-events-none';
    container.appendChild(this.canvas);

    // Unit sphere; scaled per frame.
    const unitSphere = new SphereGeometry(1, 18, 12);
    this.sphereGeo = new WireframeGeometry(unitSphere);
    unitSphere.dispose();
    this.sphere = new LineSegments(this.sphereGeo, this.sphereMat);
    this.inner = new LineSegments(this.sphereGeo, this.innerMat);
    this.inner.scale.setScalar(0.45);

    const ringPos = new Float32Array((RING_SEGMENTS + 1) * 3);
    for (let i = 0; i <= RING_SEGMENTS; i++) {
      const a = (i / RING_SEGMENTS) * Math.PI * 2 + Math.PI / 2;
      ringPos[i * 3] = Math.cos(a) * 1.25;
      ringPos[i * 3 + 1] = Math.sin(a) * 1.25;
    }
    this.ringGeo.setAttribute('position', new BufferAttribute(ringPos, 3));
    this.ring = new Line(this.ringGeo, this.ringMat);

    this.debugGroup.add(this.sphere, this.inner, this.ring);
    this.debugGroup.scale.setScalar(0.5); // unit sphere -> diameter 1
    this.anchorGroup.add(this.model.root, this.debugGroup);
    this.anchorGroup.visible = false;
    this.scene.add(this.anchorGroup);

    this.arrow = new ArrowHelper(new Vector3(0, 0, 1), new Vector3(), 1, COLORS.ACTIVE);
    this.arrow.visible = false;
    this.scene.add(this.arrow);

    for (let s = 0; s < 2; s++) {
      const geo = new BufferGeometry();
      geo.setAttribute('position', new BufferAttribute(new Float32Array(HAND_CONNECTIONS.length * 3), 3));
      const mat = new LineBasicNodeMaterial({ color: COLORS.skeleton, transparent: true, opacity: 0.7 });
      const seg = new LineSegments(geo, mat);
      seg.visible = false;
      seg.frustumCulled = false;
      this.skeletons.push(seg);
      this.skeletonMats.push(mat);
      this.scene.add(seg);
      const arrow = new ArrowHelper(new Vector3(0, 0, 1), new Vector3(), 1, COLORS.skeleton);
      arrow.visible = false;
      this.handArrows.push(arrow);
      this.scene.add(arrow);
    }
  }

  async init(): Promise<void> {
    const renderer = new WebGPURenderer({ canvas: this.canvas, alpha: true, antialias: true });
    // Must complete before the first render / animation loop.
    await renderer.init();
    if (this.disposed) {
      renderer.dispose();
      return;
    }
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer = renderer;
    const backend = renderer.backend as { isWebGPUBackend?: boolean };
    this.backendName = backend.isWebGPUBackend ? 'WebGPU' : 'WebGL2';
    // ~2 MB GLB: stream it in the background; the wireframe stands in meanwhile.
    void this.model.load();
  }

  get modelStatus(): ModelStatus {
    return this.model.status;
  }

  resize(width: number, height: number): void {
    this.camera.left = -width / 2;
    this.camera.right = width / 2;
    this.camera.top = height / 2;
    this.camera.bottom = -height / 2;
    this.camera.updateProjectionMatrix();
    this.renderer?.setSize(width, height, false);
  }

  update(f: SceneFrame, dtSec: number, timeSec: number): void {
    const visible = f.state !== 'IDLE';
    this.anchorGroup.visible = visible;
    this.arrow.visible = f.debug && visible && f.anchor !== null;
    this.debugGroup.visible = f.debug || this.model.status !== 'ready';

    if (f.anchor) {
      const h = f.anchor;
      this.vCentre.set(h.cx, h.cy, h.cz);
      this.vNormal.set(h.nx, h.ny, h.nz);
      // palmCentre + palmNormal * (palmWidth * 0.65)
      this.vAnchor.copy(this.vCentre).addScaledVector(this.vNormal, h.palmWidth * ANCHOR_OFFSET);
      this.lastAnchor.copy(this.vAnchor);
      this.lastNormal.copy(this.vNormal);
      this.lastPalmWidth = h.palmWidth;
      this.arrow.position.copy(this.vCentre);
      this.arrow.setDirection(this.vNormal);
      const len = h.palmWidth * ANCHOR_OFFSET;
      this.arrow.setLength(len, len * 0.3, len * 0.2);
    }

    if (visible) this.applyStateLook(f.state, f.progress, dtSec, timeSec);

    for (let s = 0; s < this.skeletons.length; s++) {
      const hand = f.hands[s];
      const seg = this.skeletons[s];
      const arrow = this.handArrows[s];
      seg.visible = f.debug && hand !== undefined && hand.active;
      arrow.visible = seg.visible;
      if (!seg.visible) continue;
      this.writeSkeleton(seg, hand);
      // Calibration aid: should point OUT of the palm (see palmMath.ts).
      this.vNormal.set(hand.nx, hand.ny, hand.nz);
      arrow.position.set(hand.cx, hand.cy, hand.cz);
      arrow.setDirection(this.vNormal);
      const len = hand.palmWidth * 1.2;
      arrow.setLength(len, len * 0.25, len * 0.18);
      arrow.setColor(hand.predicted ? 0x888888 : 0x5dff9e);
      this.skeletonMats[s].color.setHex(hand === f.anchor ? COLORS.skeletonAnchor : COLORS.skeleton);
      this.skeletonMats[s].opacity = hand.predicted ? 0.3 : 0.75;
    }

    this.renderer?.render(this.scene, this.camera);
  }

  private applyStateLook(state: FSMState, p: number, dt: number, t: number): void {
    const g = this.anchorGroup;
    g.position.copy(this.lastAnchor);
    g.quaternion.setFromUnitVectors(this.up, this.lastNormal); // spin axis = palm normal
    const mult = this.model.update(state, p, dt, t);
    g.scale.setScalar(Math.max(this.lastPalmWidth * DIAMETER_SCALE * mult, 0.001));

    // Debug wireframe colours per state.
    let opacity = 1;
    let hex: number = COLORS.ACTIVE;
    this.ring.visible = false;
    if (state === 'CHARGING') {
      opacity = 0.35 + 0.65 * p;
      hex = COLORS.CHARGING;
      this.ring.visible = true;
      // Billboard: undo the palm-normal rotation so the ring faces the viewer.
      this.ring.quaternion.copy(g.quaternion).invert();
      this.ringGeo.setDrawRange(0, Math.max(2, Math.round(RING_SEGMENTS * p) + 1));
    } else if (state === 'DISMISSING') {
      opacity = 1 - p;
      this.tmpColor.setHex(COLORS.DISMISSING).lerp(this.white, Math.max(0, 1 - p * 4));
      hex = this.tmpColor.getHex();
    }
    this.spin += dt * 3;
    this.sphere.rotation.set(0.35, this.spin, 0);
    this.inner.rotation.set(-0.35, -this.spin * 1.6, 0);
    this.sphereMat.color.setHex(hex);
    this.sphereMat.opacity = opacity;
    this.innerMat.opacity = 0.5 * opacity;
    this.ringMat.opacity = opacity;
    this.arrow.setColor(hex);
  }

  private writeSkeleton(seg: LineSegments, hand: TrackedHand): void {
    const attr = seg.geometry.getAttribute('position') as BufferAttribute;
    const out = attr.array as Float32Array;
    const lm = hand.landmarks;
    for (let i = 0; i < HAND_CONNECTIONS.length; i++) {
      const k = HAND_CONNECTIONS[i] * 3;
      out[i * 3] = lm[k];
      out[i * 3 + 1] = lm[k + 1];
      out[i * 3 + 2] = lm[k + 2];
    }
    attr.needsUpdate = true;
    seg.position.set(hand.drawOffsetX, hand.drawOffsetY, 0);
  }

  dispose(): void {
    this.disposed = true;
    this.renderer?.dispose();
    this.renderer = null;
    this.model.dispose();
    this.sphereGeo.dispose();
    this.ringGeo.dispose();
    this.sphereMat.dispose();
    this.innerMat.dispose();
    this.ringMat.dispose();
    this.arrow.dispose();
    for (const a of this.handArrows) a.dispose();
    for (const s of this.skeletons) s.geometry.dispose();
    for (const m of this.skeletonMats) m.dispose();
    this.canvas.remove();
  }
}
