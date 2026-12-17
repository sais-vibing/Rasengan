import { AdditiveBlending, DoubleSide, MeshBasicNodeMaterial } from 'three/webgpu';
import type { Material, Texture } from 'three/webgpu';
import { abs, color, float, mix, normalView, smoothstep, texture, uniform } from 'three/tsl';

/** Naruto chakra palette (CLAUDE / VFX playbook). */
export const CHAKRA = {
  WHITE: 0xffffff,
  CYAN: 0x00d4ff,
  BLUE: 0x1a66ff,
  CORE_TINT: 0x8cf0ff,
} as const;

/**
 * Total additive budget shared by all shells: the GLB stacks 9 near-full
 * double-sided spheres (~18 layers), so per-shell gain = SHELL_BUDGET / count
 * keeps the swirl readable instead of clipping to a flat white disc.
 */
const SHELL_BUDGET = 1.6;

/** Shared, per-frame-driven uniforms (set `.value`, never re-create). */
export function createChakraUniforms() {
  return {
    /** Overall chakra brightness (CHARGING ramps it up). */
    intensity: uniform(1),
    /** Additive white flash (DISMISSING micro-flash). */
    flash: uniform(0),
    /** Overall fade. */
    opacity: uniform(1),
    /** 0..1 core tint pulse #FFFFFF -> #8CF0FF. */
    corePulse: uniform(0),
  };
}
export type ChakraUniforms = ReturnType<typeof createChakraUniforms>;

/**
 * Fresnel for our orthographic camera: the view direction is constant +Z in
 * view space, so 1 - |n.z| is exact everywhere on screen (a perspective
 * positionViewDirection would skew off-centre). 0 = facing, 1 = rim.
 */
function fresnel() {
  return float(1).sub(abs(normalView.z));
}

interface ArtistMaps {
  map?: Texture | null;
  alphaMap?: Texture | null;
  opacity?: number;
  transparent?: boolean;
}

/**
 * Glowing anime chakra shell built on the artist's material:
 * - keeps any baked swirl `map` (multiplied into the bands) and `alphaMap`
 *   (+ map alpha) instead of replacing them with flat colour;
 * - hard-edged cel bands driven by Fresnel: facing = #FFFFFF core glow,
 *   mid = #00D4FF, rim = #1A66FF;
 * - additive blending, no depth write, double-sided.
 */
export function createShellMaterial(
  src: Material,
  u: ChakraUniforms,
  shellCount: number,
): MeshBasicNodeMaterial {
  const art = src as Material & ArtistMaps;
  const f = fresnel();
  // Narrow smoothstep = crisp cel edge without shimmering aliasing.
  const toCyan = smoothstep(0.3, 0.34, f);
  const toBlue = smoothstep(0.64, 0.68, f);
  let rgb = mix(mix(color(CHAKRA.WHITE), color(CHAKRA.CYAN), toCyan), color(CHAKRA.BLUE), toBlue);

  let alpha = float(art.opacity ?? 1).mul(SHELL_BUDGET / Math.max(1, shellCount));
  if (art.map) {
    const swirl = texture(art.map);
    rgb = rgb.mul(swirl.rgb);
    if (art.transparent) alpha = alpha.mul(swirl.a);
  }
  if (art.alphaMap) alpha = alpha.mul(texture(art.alphaMap).g);
  // Rims read as bright swirl strokes; facing areas stay nearly clear so the
  // stacked shells don't flood the centre (the core sphere supplies it).
  alpha = alpha.mul(mix(float(0.08), float(1), smoothstep(0.12, 0.85, f)));

  const m = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
  });
  m.name = `chakra:${src.name}`;
  m.colorNode = rgb.mul(u.intensity).add(u.flash);
  m.opacityNode = alpha.mul(u.opacity);
  return m;
}

/** White-hot core: #FFFFFF pulsing to #8CF0FF with a sharp Fresnel rim falloff. */
export function createCoreMaterial(u: ChakraUniforms): MeshBasicNodeMaterial {
  const f = fresnel();
  const rgb = mix(color(CHAKRA.WHITE), color(CHAKRA.CORE_TINT), u.corePulse);
  const falloff = float(1).sub(smoothstep(0.5, 0.72, f));
  const m = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  });
  m.name = 'chakra:core';
  m.colorNode = rgb.mul(u.intensity).add(u.flash);
  m.opacityNode = falloff.mul(u.opacity);
  return m;
}
