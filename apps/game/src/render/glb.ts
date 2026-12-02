import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix } from '@babylonjs/core/Maths/math.vector';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { MultiMaterial } from '@babylonjs/core/Materials/multiMaterial';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import type { Material } from '@babylonjs/core/Materials/material';
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { LoadAssetContainerAsync } from '@babylonjs/core/Loading/sceneLoader';
import type { Scene } from '@babylonjs/core/scene';
import type { ItemDef } from '@vw/shared';
import { API_BASE } from '../data/remoteRepo';
import { ToonPlugin } from './toon';
import { outlineHull } from './recipes';

let loadersReady: Promise<void> | null = null;

/** Registers the glTF loader on first use; its code is split into a separate chunk. */
function ensureLoaders(): Promise<void> {
  loadersReady ??= import('@babylonjs/loaders/dynamic').then((m) => m.registerBuiltInLoaders());
  return loadersReady;
}

/** Asset URLs are stored as `/api/assets/...`; prefix the API host when it is elsewhere. */
export function resolveAssetUrl(url: string): string {
  if (url.startsWith('/api/') && /^https?:\/\//.test(API_BASE)) return API_BASE.replace(/\/api\/?$/, '') + url;
  return url;
}

/**
 * Turns a glTF PBR material into the game's toon StandardMaterial, so uploaded
 * models are shaded and lit exactly like the built-in ones.
 */
function toToon(src: Material, scene: Scene, cache: Map<Material, StandardMaterial>): Material {
  if (src instanceof MultiMaterial) {
    const mm = new MultiMaterial(`${src.name}-toon`, scene);
    mm.subMaterials = src.subMaterials.map((m) => (m ? toToon(m, scene, cache) : null));
    return mm;
  }
  const hit = cache.get(src);
  if (hit) return hit;
  const m = new StandardMaterial(`${src.name}-toon`, scene);
  m.specularColor = new Color3(0.08, 0.08, 0.08);
  if (src instanceof PBRMaterial) {
    const tex = src.albedoTexture as BaseTexture | null;
    // glTF colours are linear; StandardMaterial expects gamma space.
    m.diffuseColor = tex ? Color3.White() : src.albedoColor.toGammaSpace();
    if (tex) m.diffuseTexture = tex;
    if (src.emissiveTexture) m.emissiveTexture = src.emissiveTexture;
    m.emissiveColor = src.emissiveColor.toGammaSpace();
    m.alpha = src.alpha;
    if (src.alpha < 1 || src.transparencyMode) m.transparencyMode = src.transparencyMode;
    m.backFaceCulling = src.backFaceCulling;
  } else {
    m.diffuseColor = new Color3(0.8, 0.8, 0.8);
  }
  new ToonPlugin(m);
  cache.set(src, m);
  return m;
}

/**
 * Loads a GLB as one mesh: materials converted to toon, transforms baked,
 * scaled and turned as the item says, standing on y = 0 and centred, with an
 * outline around it. The result can be instanced like a procedural model.
 */
export async function loadGlbModel(def: ItemDef, scene: Scene): Promise<Mesh> {
  if (def.visual.kind !== 'glb') throw new Error('not a glb item');
  const v = def.visual;
  await ensureLoaders();
  const container = await LoadAssetContainerAsync(resolveAssetUrl(v.url), scene, { pluginExtension: '.glb' });
  container.addAllToScene();
  const cache = new Map<Material, StandardMaterial>();
  const meshes = container.meshes.filter((m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0);
  if (!meshes.length) {
    container.dispose();
    throw new Error(`${def.id}: model has no geometry`);
  }
  for (const m of meshes) {
    m.computeWorldMatrix(true);
    if (m.material) m.material = toToon(m.material, scene, cache);
  }
  let merged = Mesh.MergeMeshes(meshes, false, true, undefined, false, true);
  if (!merged) throw new Error(`${def.id}: could not merge the model`);
  // Everything else from the file (root nodes, original materials) is no longer needed.
  for (const m of meshes) m.dispose(false, false);
  for (const n of container.transformNodes) n.dispose();
  for (const r of container.meshes) if (!r.isDisposed()) r.dispose(false, false);
  for (const mat of container.materials) mat.dispose(false, false);

  const s = v.scale ?? 1;
  merged.bakeTransformIntoVertices(Matrix.RotationY(((v.yawDeg ?? 0) * Math.PI) / 180).multiply(Matrix.Scaling(s, s, s)));
  merged.refreshBoundingInfo();
  const bb = merged.getBoundingInfo().boundingBox;
  const c = bb.center;
  merged.bakeTransformIntoVertices(Matrix.Translation(-c.x, -bb.minimum.y, -c.z));
  merged.refreshBoundingInfo();
  if (!merged.getVerticesData('normal')) merged.createNormals(true);

  const size = merged.getBoundingInfo().boundingBox.extendSize.length() * 2;
  const outline = v.outline ?? Math.min(0.02, Math.max(0.004, size * 0.012));
  if (outline > 0) {
    const hull = outlineHull(merged, outline, scene);
    merged = Mesh.MergeMeshes([merged, hull], true, true, undefined, false, true)!;
  }
  merged.name = `base-${def.id}`;
  return merged;
}
