/**
 * A red box behind where a "hand" (the left half of the view) is. With the
 * occluder working, the left half shows nothing (the camera picture would
 * show through) and the right half shows the box.
 */
import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { HandOccluder } from '../src/modes/handOccluder';

const canvas = document.getElementById('c') as HTMLCanvasElement;
canvas.width = 400;
canvas.height = 300;
const engine = new Engine(canvas, true, { alpha: true, preserveDrawingBuffer: true });
const scene = new Scene(engine);
scene.clearColor = new Color4(0, 0, 0, 0);
const cam = new FreeCamera('cam', new Vector3(0, 0, 0), scene);
cam.setTarget(new Vector3(0, 0, 1));
cam.minZ = Number(new URLSearchParams(location.search).get('minZ') ?? 0.05);
new HemisphericLight('l', new Vector3(0, 1, -1), scene);
const box = CreateBox('b', { size: 3 }, scene);
box.position.z = 4;
const m = new StandardMaterial('m', scene);
m.diffuseColor = Color3.Red();
m.emissiveColor = Color3.Red();
box.material = m;

type Testable = { worker: Worker | null; ready: boolean; onMessage(m: unknown): void };
const occ = new HandOccluder(scene, { camera: cam, grabSmall: async () => null }, 100_000) as unknown as Testable;
// No network here: feed the mask by hand.
occ.worker?.terminate();
occ.worker = null;
occ.ready = true;
const w = 64;
const h = 48;
const mask = new Uint8Array(w * h);
for (let y = 0; y < h; y++) for (let x = 0; x < w / 2; x++) mask[y * w + x] = 1;
occ.onMessage({ type: 'mask', w, h, data: mask.buffer });
let frames = 0;
engine.runRenderLoop(() => {
  scene.render();
  if (++frames === 10) (window as unknown as { done: boolean }).done = true;
});
