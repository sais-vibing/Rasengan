import { useCallback, useEffect, useRef, useState } from 'react';
import { ARSession } from './arSession';
import type { GestureMode } from './gesture/rasenganFSM';
import { CameraManager } from './tracking/cameraManager';
import { videoMirrorTransform } from './tracking/displayMapping';
import { HandTracker } from './tracking/handTracker';
import { LiquidGlassHUD } from './ui/LiquidGlassHUD';
import { StartOverlay } from './ui/StartOverlay';
import type { ModelStatus } from './ui/StartOverlay';

export default function App() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const [camera, setCamera] = useState<CameraManager | null>(null);
  const [mirrored, setMirrored] = useState(true);
  const [modelStatus, setModelStatus] = useState<ModelStatus>('loading');
  const [entered, setEntered] = useState(false);
  const [session, setSession] = useState<ARSession | null>(null);
  const [mode, setMode] = useState<GestureMode>('two-hand');
  const [debugOpen, setDebugOpen] = useState(false);
  const [flipping, setFlipping] = useState(false);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  // Camera manager + model preload (no permission needed to fetch the model).
  useEffect(() => {
    const cam = new CameraManager(videoRef.current!);
    setCamera(cam);
    const unsub = cam.subscribe((info) => setMirrored(info.mirrored));
    let alive = true;
    HandTracker.load().then(
      () => alive && setModelStatus('ready'),
      (err) => {
        console.error(err);
        if (alive) setModelStatus('error');
      },
    );
    return () => {
      alive = false;
      unsub();
      cam.dispose();
    };
  }, []);

  // AR session lifetime (idempotent under StrictMode double effects).
  useEffect(() => {
    const stage = stageRef.current;
    const overlay = overlayRef.current;
    if (!entered || !camera || !stage || !overlay) return;
    const s = new ARSession(camera, stage, overlay, modeRef.current);
    setSession(s);
    void s.start();
    return () => {
      s.dispose();
      setSession(null);
    };
  }, [entered, camera]);

  useEffect(() => session?.setMode(mode), [session, mode]);
  useEffect(() => session?.setDebug(debugOpen), [session, debugOpen]);

  const handleFlip = useCallback(() => {
    if (!camera || flipping) return;
    setFlipping(true);
    camera
      .flip()
      .catch((err) => console.error('Camera flip failed', err))
      .finally(() => setFlipping(false));
  }, [camera, flipping]);

  return (
    <div ref={stageRef} className="relative h-[100dvh] w-full overflow-hidden bg-black">
      <video
        ref={videoRef}
        className="ar-layer"
        style={{ transform: videoMirrorTransform(mirrored) }}
        playsInline
        muted
        autoPlay
      />
      {/* RasenganScene appends its transparent WebGPU canvas here. */}
      <div ref={overlayRef} className="ar-layer pointer-events-none" />

      {entered ? (
        <LiquidGlassHUD
          session={session}
          mode={mode}
          onModeChange={setMode}
          onFlip={handleFlip}
          flipping={flipping}
          debugOpen={debugOpen}
          onToggleDebug={() => setDebugOpen((v) => !v)}
        />
      ) : (
        <StartOverlay camera={camera} modelStatus={modelStatus} onEntered={() => setEntered(true)} />
      )}
    </div>
  );
}
