import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

/**
 * Helpers for the meshopt-compressed Meshy models (public/models/…): loading
 * them, and drawing many copies as instanced meshes. Compressed files keep
 * positions as normalized 16-bit numbers, which clamp to ±1 if a transform is
 * baked into them — so geometry is turned into plain floats first.
 */

const cache = new Map<string, Promise<THREE.Object3D | null>>();

/** A GLB's scene, loaded once per URL (null if it failed). */
export function loadModel(url: string): Promise<THREE.Object3D | null> {
  let p = cache.get(url);
  if (!p) {
    p = (async () => {
      const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
      await MeshoptDecoder.ready;
      return (await loader.loadAsync(url)).scene;
    })().catch((err) => {
      console.error(err);
      return null;
    });
    cache.set(url, p);
  }
  return p;
}

type AnyAttr = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;

function component(a: AnyAttr, i: number, k: number): number {
  return k === 0 ? a.getX(i) : k === 1 ? a.getY(i) : k === 2 ? a.getZ(i) : a.getW(i);
}

/** A copy of `g` with every attribute as plain floats. */
export function floatGeometry(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  if (g.index) out.setIndex(g.index.clone());
  for (const [name, attr] of Object.entries(g.attributes) as [string, AnyAttr][]) {
    const n = attr.count * attr.itemSize;
    const arr = new Float32Array(n);
    for (let i = 0; i < attr.count; i++) for (let k = 0; k < attr.itemSize; k++) arr[i * attr.itemSize + k] = component(attr, i, k);
    out.setAttribute(name, new THREE.BufferAttribute(arr, attr.itemSize));
  }
  for (const grp of g.groups) out.addGroup(grp.start, grp.count, grp.materialIndex);
  return out;
}

/** The model's size and how to sit it centered on the ground: a matrix to bake into it. */
export function groundFit(model: THREE.Object3D): { size: THREE.Vector3; center: THREE.Matrix4 } {
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model, true);
  const size = box.getSize(new THREE.Vector3());
  const center = new THREE.Matrix4().makeTranslation(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
  return { size, center };
}

/**
 * Many copies of a model, one InstancedMesh per part: `base` is baked into the
 * geometry (centering, scale), each matrix of `at` places one copy. Returns
 * the group and what it allocated, to dispose of later.
 */
export function instancedModel(
  model: THREE.Object3D,
  at: THREE.Matrix4[],
  base: THREE.Matrix4,
  { shadows = true, tint }: { shadows?: boolean; tint?: (name: string, color: THREE.Color) => void } = {},
): { group: THREE.Group; dispose: () => void } {
  const group = new THREE.Group();
  const owned: { dispose: () => void }[] = [];
  model.updateMatrixWorld(true);
  model.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const g = floatGeometry(mesh.geometry);
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(base, mesh.matrixWorld));
    g.computeBoundingSphere();
    let mat = mesh.material as THREE.MeshStandardMaterial;
    if (tint) {
      mat = mat.clone();
      tint(mat.name, mat.color);
      owned.push(mat);
    }
    const inst = new THREE.InstancedMesh(g, mat, at.length);
    at.forEach((m, i) => inst.setMatrixAt(i, m));
    inst.castShadow = shadows;
    inst.receiveShadow = shadows;
    inst.computeBoundingSphere();
    owned.push(g, inst);
    group.add(inst);
  });
  return { group, dispose: () => owned.forEach((d) => d.dispose()) };
}
