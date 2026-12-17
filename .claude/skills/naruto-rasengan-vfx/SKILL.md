---
name: naruto-rasengan-vfx
description: Build, edit, or tune the authentic Naruto anime Rasengan 3D visual effect using Three.js WebGPURenderer and TSL shaders, chakra ribbons, wind arcs, and charge/dismiss animations.
---

# Authentic Naruto Rasengan VFX Playbook

Follow these exact steps when implementing or modifying `src/vfx/`:

1. **Import Audit:** Confirm every file in `src/vfx/` imports strictly from `three/webgpu` and `three/tsl`. Zero imports from plain `three`.
2. **Visual Style Target:** Match crisp 2D/3D _Naruto_ anime cel-shaded chakra—NOT realistic fire, smoke, or soft plasma clouds.
3. **Build the 4-Layer Hierarchy inside a single `RasenganGroup` anchored at `palmCentre + palmNormal * (palmWidth * 0.65)`:**
   - **Layer 1 — White-Hot Core:** Inner sphere pulsing `#FFFFFF` to `#8CF0FF` with sharp Fresnel rim falloff.
   - **Layer 2 — Cel-Shaded Swirl Shells:** Two nested counter-rotating transparent spheres using procedural turbulent swirl noise quantized with hard `step()` bands into 3 exact colours: `#FFFFFF`, `#00D4FF`, and `#1A66FF`.
   - **Layer 3 — Orbiting Chakra Ribbons:** 8 thin tapered arc/ribbon meshes tilted across distinct orbital axes, rotating at high staggered speeds tightly hugging the core.
   - **Layer 4 — Wind Arcs & Palm Glow:** Sparse fast-spinning pale cyan outer wind streaks plus a soft additive cyan halo sprite.
4. **State-Driven Animation Curves:**
   - `CHARGING`: Rapid scale-in with inward spiraling ribbons and rising core brightness.
   - `ACTIVE`: High-frequency subtle scale jitter (3-5%) + constant counter-spin; scale dynamically tracks `palmWidth`.
   - `DISMISSING`: 250ms tight inward collapse followed by a crisp bright micro-flash and zero-opacity reset.
5. **Performance Guard:** Keep geometry instanced or pre-allocated on startup—never allocate geometries, materials, or `Vector3` objects inside the per-frame render loop.
