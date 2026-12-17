import { AnimationMixer, Box3, Group, Mesh, SphereGeometry, Vector3 } from 'three/webgpu';
import type { AnimationClip, BufferAttribute, Material, MeshBasicNodeMaterial, Object3D } from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { FSMState } from '../gesture/rasenganFSM';
import { createChakraUniforms, createCoreMaterial, createShellMaterial } from './chakraMaterial';

export const RASENGAN_URL = `${import.meta.env.BASE_URL}models/rasengan.glb`;

export type ModelStatus = 'loading' | 'ready' | 'error';

/** Rad/s of the counter-rotating shell groups while ACTIVE. */
const SPIN_ACTIVE = 2.2;
const CORE_SCALE = 0.34;

/**
 * The cleaned Blender export (public/models/rasengan.glb) wrapped so that:
 * - `root` is centred at (0,0,0) with a bounding DIAMETER of exactly 1.0
 *   (measured over base and morph-target vertex positions), so the scene's
 *   palmWidth scaling and palm-normal anchoring stay exact;
 * - all embedded clips play through one AnimationMixer;
 * - the shell meshes are split into two counter-rotating groups when the
 *   model has no rotation animation of its own;
 * - materials become TSL chakra node materials (artist maps preserved).
 * update() allocates nothing.
 */
export class RasenganModel {
  readonly root = new Group();
  status: ModelStatus = 'loading';
  readonly uniforms = createChakraUniforms();

  private readonly core: Mesh;
  private readonly coreGeo = new SphereGeometry(0.5, 48, 24);
  private readonly coreMat: MeshBasicNodeMaterial;
  private readonly spinA = new Group();
  private readonly spinB = new Group();
  private readonly shells = new Group();
  private gltfScene: Object3D | null = null;
  private mixer: AnimationMixer | null = null;
  private readonly nodeMaterials: Material[] = [];
  private hasBuiltInSpin = false;
  private spin = 0;
  private disposed = false;

  constructor() {
    this.coreMat = createCoreMaterial(this.uniforms);
    this.core = new Mesh(this.coreGeo, this.coreMat);
    this.core.scale.setScalar(CORE_SCALE);
    this.core.renderOrder = 1;
    this.root.add(this.shells, this.core);
  }

  async load(url = RASENGAN_URL): Promise<void> {
    try {
      const gltf = await new GLTFLoader().loadAsync(url);
      if (this.disposed) {
        disposeTree(gltf.scene);
        return;
      }
      this.install(gltf.scene, gltf.animations);
      this.status = 'ready';
    } catch (err) {
      console.error('[RasenganModel] failed to load', url, err);
      this.status = 'error';
    }
  }

  private install(model: Object3D, clips: AnimationClip[]): void {
    // 1. Materials -> chakra node materials (one per unique source material).
    const byMaterial = new Map<Material, MeshBasicNodeMaterial>();
    const meshes: Mesh[] = [];
    model.traverse((o) => {
      if ((o as Mesh).isMesh) meshes.push(o as Mesh);
    });
    for (const mesh of meshes) {
      mesh.frustumCulled = false; // morphs move vertices outside the bind-pose bounds
      const src = mesh.material as Material;
      let mat = byMaterial.get(src);
      if (!mat) {
        mat = createShellMaterial(src, this.uniforms, meshes.length);
        byMaterial.set(src, mat);
        this.nodeMaterials.push(mat);
      }
      src.dispose();
      mesh.material = mat;
    }

    // 2. Animation: drop translation tracks so the effect can't drift off the
    //    palm anchor (the export's root only bobs ~6% of its size), keep the
    //    morph-target swirl and anything else.
    for (const clip of clips) {
      clip.tracks = clip.tracks.filter((t) => !t.name.endsWith('.position'));
      if (clip.tracks.some((t) => t.name.endsWith('.quaternion'))) this.hasBuiltInSpin = true;
    }

    // 3. Normalize: centre + bounding diameter 1.0.
    model.updateMatrixWorld(true);
    const centre = new Box3().setFromObject(model, true).getCenter(new Vector3());
    const radius = maxRadius(meshes, centre);

    // 4. Counter-rotation: split shells between two pivots at the centre.
    //    attach() preserves world transforms, so the rest pose is unchanged.
    if (!this.hasBuiltInSpin) {
      this.spinA.position.copy(centre);
      this.spinB.position.copy(centre);
      model.add(this.spinA, this.spinB);
      model.updateMatrixWorld(true);
      meshes.forEach((m, i) => (i % 2 === 0 ? this.spinA : this.spinB).attach(m));
    }

    model.position.sub(centre);
    this.shells.scale.setScalar(0.5 / radius);
    this.shells.add(model);
    this.gltfScene = model;

    this.mixer = new AnimationMixer(model);
    for (const clip of clips) this.mixer.clipAction(clip).play();
  }

  /**
   * Drive the look for the current FSM state. Returns the scale multiplier
   * (relative to a diameter of palmWidth) for the anchor group.
   */
  update(state: FSMState, p: number, dt: number, t: number): number {
    const u = this.uniforms;
    let scale = 1;
    let spinRate = SPIN_ACTIVE;
    let animSpeed = 1;
    let coreScale = CORE_SCALE;
    let shellsVisible = true;
    u.flash.value = 0;
    u.opacity.value = 1;

    if (state === 'CHARGING') {
      // Scale-in (easeOutBack) + spin-up + rising brightness.
      const c1 = 1.70158;
      const q = p - 1;
      scale = Math.max(0.05, 1 + (c1 + 1) * q * q * q + c1 * q * q);
      spinRate = SPIN_ACTIVE * (0.3 + 1.7 * p);
      animSpeed = 0.5 + 1.5 * p;
      u.intensity.value = 0.35 + 0.8 * p;
      u.opacity.value = 0.4 + 0.6 * p;
      u.corePulse.value = 1 - p;
    } else if (state === 'ACTIVE') {
      // Tight 3–5% energy pulse.
      scale = 1 + 0.035 * Math.sin(t * 26) + 0.012 * Math.sin(t * 61);
      u.intensity.value = 1 + 0.08 * Math.sin(t * 13);
      u.corePulse.value = 0.5 + 0.5 * Math.sin(t * 9);
    } else if (state === 'DISMISSING') {
      // 250 ms: tight inward collapse (first 70%), then a crisp micro-flash.
      spinRate = SPIN_ACTIVE * 4;
      animSpeed = 3;
      if (p < 0.7) {
        const k = p / 0.7;
        scale = 1 - k * k * k;
        u.intensity.value = 1 + 0.6 * k;
      } else {
        const k = (p - 0.7) / 0.3; // 0..1
        scale = 0.18 * (1 - k);
        shellsVisible = false;
        coreScale = 0.6;
        u.flash.value = 2.5 * Math.sin(Math.PI * Math.min(1, k * 1.4));
        u.opacity.value = 1 - k;
      }
    } else {
      u.intensity.value = 0;
      u.opacity.value = 0;
    }

    this.shells.visible = shellsVisible;
    this.core.scale.setScalar(coreScale);
    if (!this.hasBuiltInSpin) {
      this.spin += dt * spinRate;
      this.spinA.rotation.y = this.spin;
      this.spinB.rotation.y = -this.spin * 0.7;
    }
    if (this.mixer) this.mixer.update(dt * animSpeed);
    return scale;
  }

  dispose(): void {
    this.disposed = true;
    this.mixer?.stopAllAction();
    if (this.gltfScene && this.mixer) this.mixer.uncacheRoot(this.gltfScene);
    if (this.gltfScene) disposeTree(this.gltfScene);
    for (const m of this.nodeMaterials) m.dispose();
    this.coreGeo.dispose();
    this.coreMat.dispose();
  }
}

/** Largest distance from `centre` over base and morph-target vertex positions. */
function maxRadius(meshes: Mesh[], centre: Vector3): number {
  const v = new Vector3();
  const base = new Vector3();
  let r2 = 0;
  for (const mesh of meshes) {
    const pos = mesh.geometry.getAttribute('position') as BufferAttribute;
    const morphs = (mesh.geometry.morphAttributes.position ?? []) as BufferAttribute[];
    const relative = mesh.geometry.morphTargetsRelative;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      r2 = Math.max(r2, v.distanceToSquared(centre));
      for (const m of morphs) {
        v.fromBufferAttribute(m, i);
        if (relative) v.add(base.fromBufferAttribute(pos, i));
        v.applyMatrix4(mesh.matrixWorld);
        r2 = Math.max(r2, v.distanceToSquared(centre));
      }
    }
  }
  return Math.max(Math.sqrt(r2), 1e-6);
}

function disposeTree(obj: Object3D): void {
  obj.traverse((o) => {
    const mesh = o as Mesh;
    if (mesh.isMesh) mesh.geometry.dispose();
  });
}
