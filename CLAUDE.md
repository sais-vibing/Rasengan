# Rasengan AR — Permanent Rules

## Stack & Hard Constraints

- WebAR PWA: React 19 + TypeScript + Vite + Tailwind CSS + `@vitejs/plugin-basic-ssl` (`server.host = true` for mobile LAN HTTPS testing).
- 3D Engine: Three.js `WebGPURenderer` + TSL.
  - Import ALL Three.js modules strictly from `three/webgpu` and shader nodes from `three/tsl`. Never mix imports from `three` and `three/webgpu`.
  - Always `await renderer.init()` before starting the animation loop.
- Tracking: `@mediapipe/tasks-vision` (`HandLandmarker`, `numHands: 2`, `delegate: "GPU"`).
- Decoupled Loop: Inference runs on new video frames only; Three.js renders on native `requestAnimationFrame` (60-120 Hz) using One-Euro filtering + 200ms motion-blur grace window with IMU gyro compensation.
- Scope: No photo or video recording features until Milestone 4.

## Gesture Contract

- Modes: `two-hand` (default) and `one-hand`, toggled via Apple Liquid Glass segmented pill.
- `two-hand`: Hand A open (openness > 1.35) + Hand B hovering 0.6x-1.8x palmWidth above Hand A along its palm normal for 250ms -> CHARGING (0.65s) -> ACTIVE locked to Hand A.
- `one-hand`: Single hand opens (> 1.35) for 180ms -> CHARGING (0.35s) -> ACTIVE.
- Dismiss (both modes): Anchor palm closes into fist (< 0.85) for 100ms -> DISMISSING (0.25s) -> IDLE. Must re-perform gesture to spawn again.

## UI & Audio Non-Negotiables

- Full-bleed `100dvh` camera canvas following Apple Liquid Glass HIG (minimal translucent floating pills, zero clutter).
- Single "Enter AR" tap must unlock `getUserMedia`, `AudioContext`, and iOS `DeviceMotionEvent.requestPermission()`.
- Spatial audio must use Web Audio API `PannerNode` (`panningModel = 'HRTF'`) synced to Rasengan camera-space position (respecting front-cam mirroring).

## Memory Hygiene

- Treat `MEMORY.md` strictly as a 1-line-per-entry index under 150 lines / 20 KB. Put details into topic files in the same memory directory.
- Whenever a preference or bug fix becomes a permanent project rule, ask me before promoting it into `CLAUDE.md`.
