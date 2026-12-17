---
name: mobile-ar-verify
description: Run build verification, TypeScript checks, mobile HTTPS LAN readiness checks, and front/rear camera mirroring audits before finishing any Rasengan AR milestone.
---

# Mobile AR Verification Checklist

Run these steps in order before declaring a task complete:

1. **Static & Build Checks:**
   - Run `npx tsc --noEmit` and confirm zero TypeScript errors.
   - Run `npm run build` and confirm Vite bundles cleanly with zero mixed `three` / `three/webgpu` warnings.
2. **Code Audit:**
   - Verify no `new THREE.Vector3()` or object allocations occur inside `requestAnimationFrame`.
   - Verify front-camera (`facingMode: 'user'`) horizontal mirroring is applied consistently across the video element, palm normal sign, Rasengan screen X-coordinate, and Web Audio `PannerNode` X-coordinate.
   - Verify `StartOverlay` requests `getUserMedia`, resumes `AudioContext`, and calls `DeviceMotionEvent.requestPermission()` (when present on iOS) inside the same user click handler.
3. **LAN Test Output:**
   - Confirm `vite.config.ts` has `@vitejs/plugin-basic-ssl` and `server.host = true`.
   - Report the exact `npm run dev` command and remind the user which local `https://<LAN-IP>:5173` URL to open on iPhone/Android.
