import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine';
import { Scene } from '@babylonjs/core/scene';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { CreateScreenshotUsingRenderTargetAsync } from '@babylonjs/core/Misc/screenshotTools';
// Shaders the screenshot pass needs; with ES modules they must be imported explicitly.
import '@babylonjs/core/Shaders/postprocess.vertex';
import '@babylonjs/core/Shaders/pass.fragment';
import type { ItemDef } from '@vw/shared';
import { buildRecipe, makeMaterialFactory } from './recipes';

/**
 * Renders a small picture of every catalogue item with the same models and
 * shading as the game, for the shop cards. Runs once, in a hidden scene.
 */
export async function renderThumbnails(
  engine: AbstractEngine,
  defs: ItemDef[],
  size = 160,
  onEach?: (id: string, url: string) => void,
): Promise<Map<string, string>> {
  const scene = new Scene(engine, { virtual: true });
  scene.clearColor = new Color4(0, 0, 0, 0);
  scene.ambientColor = new Color3(0.35, 0.35, 0.42);
  scene.imageProcessingConfiguration.contrast = 1.12;
  const hemi = new HemisphericLight('t-hemi', new Vector3(0.2, 1, -0.3), scene);
  hemi.intensity = 0.85;
  hemi.groundColor = Color3.FromHexString('#8f86ad');
  const sun = new DirectionalLight('t-sun', new Vector3(-0.5, -0.8, 0.6), scene);
  sun.intensity = 0.9;
  const cam = new ArcRotateCamera('t-cam', -Math.PI / 2 + 0.55, 1.18, 3, Vector3.Zero(), scene);
  cam.fov = 0.6;
  cam.minZ = 0.01;
  scene.activeCamera = cam;
  const mat = makeMaterialFactory(scene);
  const out = new Map<string, string>();

  for (const def of defs) {
    let mesh;
    try {
      mesh = def.visual.kind === 'glb' ? await (await import('./glb')).loadGlbModel(def, scene) : buildRecipe(def, scene, mat);
    } catch (e) {
      console.warn('thumbnail model failed', def.id, e);
      continue;
    }
    mesh.computeWorldMatrix(true);
    const bb = mesh.getBoundingInfo().boundingSphere;
    cam.target.copyFrom(bb.centerWorld);
    cam.radius = (bb.radiusWorld / Math.sin(cam.fov / 2)) * 0.82;
    try {
      const url = await CreateScreenshotUsingRenderTargetAsync(engine, cam, size, 'image/png', 4, false);
      out.set(def.id, url);
      onEach?.(def.id, url);
    } catch (e) {
      console.warn('thumbnail failed', def.id, e);
    }
    mesh.dispose(false, false);
  }
  scene.dispose();
  return out;
}
