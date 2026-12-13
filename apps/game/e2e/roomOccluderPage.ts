/**
 * A red box at world z = 4. A real "sofa" (an obstacle of the room geometry)
 * stands in front of its left half; a real wall stands behind it. With the
 * room occluder working, the left half shows nothing (the camera picture of
 * the sofa would show) and the right half shows the box: the wall behind
 * does not hide it.
 */
import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { RoomGeometry } from '@ar-map/sdk-web';
import { RoomOccluder } from '../src/modes/roomOccluder';

const canvas = document.getElementById('c') as HTMLCanvasElement;
canvas.width = 400;
canvas.height = 300;
const engine = new Engine(canvas, true, { alpha: true, preserveDrawingBuffer: true });
const scene = new Scene(engine);
scene.clearColor = new Color4(0, 0, 0, 0);
const cam = new FreeCamera('cam', new Vector3(0, 1, 0), scene);
cam.setTarget(new Vector3(0, 1, 1));
cam.minZ = 0.05;
const box = CreateBox('b', { size: 3 }, scene);
box.position.set(0, 1, 4);
const m = new StandardMaterial('m', scene);
m.disableLighting = true;
m.emissiveColor = Color3.Red();
box.material = m;

// Map frame (ar-map): world z = −map z.
const g: RoomGeometry = {
  version: 'room-geometry-v0',
  points: { used: 200, total: 200 },
  floor: { y: 0, points: 100 },
  ceiling: { y: 2.6, points: 20 },
  walls: [{ normal: [0, 1], d: -6, from: [-5, -6], to: [5, -6], yMin: 0, yMax: 2.6, points: 80, rmsM: 0.01 }],
  obstacles: [{ min: [-4, 0, -2.5], max: [0, 3, -1.5], points: 60 }],
  grid: null,
};
const occ = new RoomOccluder(scene);
occ.update(g);
let frames = 0;
engine.runRenderLoop(() => {
  scene.render();
  if (++frames === 10) (window as unknown as { done: boolean }).done = true;
});
