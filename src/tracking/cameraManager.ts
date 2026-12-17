export type FacingMode = 'user' | 'environment';

export interface CameraInfo {
  /** Camera that is actually live (from track settings when reported). */
  facing: FacingMode;
  /**
   * True when the feed must be shown horizontally mirrored (front camera).
   * This is the ONE source of truth for mirroring: the video CSS transform,
   * landmark X, palm normal X and (from Milestone 2) PannerNode X all derive
   * from it via displayMapping.ts.
   */
  mirrored: boolean;
  /** Native frame size; changes on device rotation, so re-read per frame. */
  width: number;
  height: number;
}

type Listener = (info: CameraInfo) => void;

/**
 * Owns the <video> element's MediaStream. start() calls getUserMedia
 * synchronously (before any await) so it can run inside the "Enter AR"
 * user-gesture handler alongside the other iOS permission prompts.
 */
export class CameraManager {
  readonly video: HTMLVideoElement;
  private stream: MediaStream | null = null;
  private requested: FacingMode = 'user';
  private listeners = new Set<Listener>();
  private _info: CameraInfo = { facing: 'user', mirrored: true, width: 0, height: 0 };
  /** Bumped on every successful start so consumers can reset per-stream state. */
  generation = 0;

  constructor(video: HTMLVideoElement) {
    this.video = video;
    video.playsInline = true;
    video.muted = true;
    video.autoplay = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('muted', '');
    video.addEventListener('resize', this.refreshSize);
    video.addEventListener('loadedmetadata', this.refreshSize);
  }

  get info(): CameraInfo {
    return this._info;
  }

  get facing(): FacingMode {
    return this._info.facing;
  }

  get mirrored(): boolean {
    return this._info.mirrored;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Must be called synchronously from a user gesture on first use. */
  start(facing: FacingMode = this.requested): Promise<CameraInfo> {
    this.requested = facing;
    this.stopTracks();
    if (!navigator.mediaDevices?.getUserMedia) {
      return Promise.reject(
        new Error('Camera API unavailable. Open the app over HTTPS (secure context).'),
      );
    }
    // Synchronous call: keep this before any await.
    const request = navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: facing },
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 60, max: 60 },
      },
    });
    return this.attach(request, facing);
  }

  flip(): Promise<CameraInfo> {
    return this.start(this.requested === 'user' ? 'environment' : 'user');
  }

  stop(): void {
    this.stopTracks();
    this.video.srcObject = null;
  }

  dispose(): void {
    this.stop();
    this.video.removeEventListener('resize', this.refreshSize);
    this.video.removeEventListener('loadedmetadata', this.refreshSize);
    this.listeners.clear();
  }

  private async attach(request: Promise<MediaStream>, facing: FacingMode): Promise<CameraInfo> {
    const stream = await request;
    // A newer start() may have raced us; drop this stream if superseded.
    if (this.requested !== facing) {
      stream.getTracks().forEach((t) => t.stop());
      return this._info;
    }
    this.stream = stream;
    this.video.srcObject = stream;
    await this.waitForMetadata();
    try {
      await this.video.play();
    } catch {
      // autoplay+muted+playsinline normally succeeds; a later tap would retry.
    }
    const track = stream.getVideoTracks()[0];
    const reported = track?.getSettings().facingMode;
    // Desktop webcams usually report no facingMode: trust what we asked for.
    const live: FacingMode =
      reported === 'user' || reported === 'environment' ? reported : facing;
    this.generation++;
    this._info = {
      facing: live,
      mirrored: live === 'user',
      width: this.video.videoWidth,
      height: this.video.videoHeight,
    };
    this.emit();
    return this._info;
  }

  private waitForMetadata(): Promise<void> {
    if (this.video.readyState >= HTMLMediaElement.HAVE_METADATA && this.video.videoWidth > 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const done = () => {
        this.video.removeEventListener('loadedmetadata', done);
        resolve();
      };
      this.video.addEventListener('loadedmetadata', done);
    });
  }

  private refreshSize = () => {
    const { videoWidth: w, videoHeight: h } = this.video;
    if (w === 0 || h === 0) return;
    if (w === this._info.width && h === this._info.height) return;
    this._info = { ...this._info, width: w, height: h };
    this.emit();
  };

  private stopTracks(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  private emit(): void {
    for (const fn of this.listeners) fn(this._info);
  }
}
