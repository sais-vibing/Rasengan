import { useState } from 'react';
import { unlockAudio } from '../audio/audioContext';
import type { CameraManager } from '../tracking/cameraManager';
import { requestMotionPermission } from '../tracking/imuStabilizer';
import type { MotionPermission } from '../tracking/imuStabilizer';

export type ModelStatus = 'loading' | 'ready' | 'error';

interface Props {
  camera: CameraManager | null;
  modelStatus: ModelStatus;
  onEntered: (result: { motion: MotionPermission; audio: boolean }) => void;
}

/**
 * Permission gate. One tap must unlock camera, audio and (iOS) motion, so all
 * three native calls are made synchronously inside the click handler, before
 * any await; only then are their promises combined.
 */
export function StartOverlay({ camera, modelStatus, onEntered }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleEnter = () => {
    if (busy || !camera) return;
    setBusy(true);
    setError('');

    // --- all synchronous, inside the user gesture ---
    const motionP = requestMotionPermission(); // iOS DeviceMotionEvent.requestPermission()
    const audioP = unlockAudio(); // shared AudioContext create + resume()
    const cameraP = camera.start('user'); // getUserMedia
    // -------------------------------------------------

    Promise.allSettled([cameraP, audioP, motionP]).then(([cam, audio, motion]) => {
      if (cam.status === 'rejected') {
        setBusy(false);
        setError(describeCameraError(cam.reason));
        return;
      }
      onEntered({
        motion: motion.status === 'fulfilled' ? motion.value : 'denied',
        audio: audio.status === 'fulfilled',
      });
    });
  };

  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-[radial-gradient(120%_80%_at_50%_0%,#0b2a4a_0%,#04070d_60%,#000_100%)] px-6 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <div className="glass w-full max-w-sm rounded-[32px] px-7 pt-9 pb-7 text-center">
        <div className="mx-auto mb-5 h-16 w-16 rounded-full bg-[radial-gradient(circle,#fff_0%,#8cf0ff_35%,#00d4ff_60%,transparent_72%)] shadow-[0_0_40px_#00d4ff80]" />
        <h1 className="text-[28px] font-semibold tracking-[-0.02em]">Rasengan AR</h1>
        <p className="mt-2 text-[15px] leading-snug text-white/70">
          Open your palm, hover your other hand above it, and charge the chakra.
        </p>

        <button
          type="button"
          onClick={handleEnter}
          disabled={busy || !camera}
          className="glass-press mt-7 h-14 w-full rounded-full bg-white text-[17px] font-semibold text-black disabled:opacity-60"
        >
          {busy ? 'Starting…' : 'Enter AR'}
        </button>

        <p className="mt-4 min-h-5 text-[13px] text-white/55" aria-live="polite">
          {error ? (
            <span className="text-[#ff8a8a]">{error}</span>
          ) : modelStatus === 'loading' ? (
            'Loading hand model…'
          ) : modelStatus === 'error' ? (
            'Hand model failed to load. Check your connection.'
          ) : (
            'Camera and motion data stay on this device.'
          )}
        </p>
      </div>
    </div>
  );
}

function describeCameraError(reason: unknown): string {
  const name = reason instanceof DOMException ? reason.name : '';
  if (name === 'NotAllowedError') return 'Camera access was denied. Allow it in your browser settings.';
  if (name === 'NotFoundError') return 'No camera found on this device.';
  if (name === 'NotReadableError') return 'The camera is in use by another app.';
  return reason instanceof Error ? reason.message : 'Could not start the camera.';
}
