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
import { magicSpecOf, magicThumbnail } from './magic';

/** Raise to throw away every cached picture (when the look of items changes). */
const THUMB_VERSION = 4;
const CACHE = `thumbs-v${THUMB_VERSION}`;

/** A key that changes whenever the item's look does. */
function thumbKey(def: ItemDef, size: number): string {
  const text = JSON.stringify([def.visual, size]);
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return `/__thumbs/${encodeURIComponent(def.id)}-${(h >>> 0).toString(36)}`;
}

async function openCache(): Promise<Cache | null> {
  try {
    if (!('caches' in window)) return null;
    // Old versions go: they only take space.
    for (const k of await caches.keys()) if (k.startsWith('thumbs-') && k !== CACHE) void caches.delete(k);
    return await caches.open(CACHE);
  } catch {
    return null;
  }
}

/** Lets the page breathe between two pictures, so the menu stays smooth. */
const breathe = (): Promise<void> =>
  new Promise((r) => ('requestIdleCallback' in window ? (window as Window & { requestIdleCallback(cb: () => void, o?: { timeout: number }): number }).requestIdleCallback(() => r(), { timeout: 300 }) : setTimeout(r, 16)));

/**
 * Pictures of catalogue items for the shop cards, drawn with the same models
 * and shading as the game in a hidden scene. Pictures already drawn on an
 * earlier visit come from the browser's cache; only new ones are rendered.
 */
export async function renderThumbnails(
  engine: AbstractEngine,
  defs: ItemDef[],
  size = 160,
  onEach?: (id: string, url: string) => void,
): Promise<Map<string, string>> {
  const cache = await openCache();
  const todo: ItemDef[] = [];
  for (const def of defs) {
    const hit = await cache?.match(thumbKey(def, size)).catch(() => undefined);
    if (hit) {
      const url = URL.createObjectURL(await hit.blob());
      onEach?.(def.id, url);
    } else {
      todo.push(def);
    }
  }
  const out = new Map<string, string>();
  if (todo.length === 0) return out;
  // Effects are drawn in 2D in a blink: they go first.
  todo.sort((a, b) => Number(!!magicSpecOf(b)) - Number(!!magicSpecOf(a)));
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

  for (const def of todo) {
    await breathe();
    const spec = magicSpecOf(def);
    if (spec) {
      // Effects have no model: their picture is drawn in 2D.
      const blob = await magicThumbnail(spec, size);
      if (blob) {
        const url = URL.createObjectURL(blob);
        out.set(def.id, url);
        onEach?.(def.id, url);
        void cache?.put(thumbKey(def, size), new Response(blob, { headers: { 'content-type': blob.type } })).catch(() => undefined);
      }
      continue;
    }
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
      const data = await CreateScreenshotUsingRenderTargetAsync(engine, cam, size, 'image/webp', 4, false, undefined, false, false, false, 0.85);
      const blob = await (await fetch(data)).blob();
      const url = URL.createObjectURL(blob);
      out.set(def.id, url);
      onEach?.(def.id, url);
      void cache?.put(thumbKey(def, size), new Response(blob, { headers: { 'content-type': blob.type } })).catch(() => undefined);
    } catch (e) {
      console.warn('thumbnail failed', def.id, e);
    }
    mesh.dispose(false, false);
  }
  scene.dispose();
  return out;
}
