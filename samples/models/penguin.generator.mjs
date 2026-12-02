// Builds a small cartoon penguin and exports it as GLB (PBR materials, metres, faces +z).
import { NullEngine } from '@babylonjs/core/Engines/nullEngine.js';
import { Scene } from '@babylonjs/core/scene.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial.js';
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder.js';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder.js';
import { CreateTorus } from '@babylonjs/core/Meshes/Builders/torusBuilder.js';
import { GLTF2Export } from '@babylonjs/serializers/glTF/2.0/index.js';
import { writeFileSync } from 'node:fs';

const engine = new NullEngine();
const scene = new Scene(engine);
const mat = (name, hex) => {
  const m = new PBRMaterial(name, scene);
  m.albedoColor = Color3.FromHexString(hex);
  m.metallic = 0;
  m.roughness = 0.8;
  return m;
};
const black = mat('black', '#23262f');
const white = mat('white', '#f6f7fb');
const orange = mat('orange', '#f29a2e');
const red = mat('red', '#e0463e');
const pink = mat('pink', '#ff9fb0');

const parts = [];
const add = (mesh, m, pos, rot, scale) => {
  mesh.material = m;
  if (pos) mesh.position.set(...pos);
  if (rot) mesh.rotation.set(...rot);
  if (scale) mesh.scaling.set(...scale);
  parts.push(mesh);
  return mesh;
};
add(CreateSphere('body', { diameter: 0.5, segments: 24 }, scene), black, [0, 0.27, 0], null, [1, 1.15, 0.9]);
add(CreateSphere('belly', { diameter: 0.42, segments: 24 }, scene), white, [0, 0.25, 0.07], null, [0.9, 1.05, 0.75]);
add(CreateSphere('head', { diameter: 0.34, segments: 24 }, scene), black, [0, 0.6, 0.01]);
add(CreateSphere('face', { diameter: 0.27, segments: 20 }, scene), white, [0, 0.58, 0.07], null, [1, 0.85, 0.7]);
for (const x of [-0.055, 0.055]) {
  add(CreateSphere('eye', { diameter: 0.045, segments: 10 }, scene), black, [x, 0.63, 0.18]);
  add(CreateSphere('cheek', { diameter: 0.045, segments: 10 }, scene), pink, [x * 1.7, 0.57, 0.165], null, [1, 0.6, 0.4]);
}
add(CreateCylinder('beak', { height: 0.08, diameterTop: 0, diameterBottom: 0.06, tessellation: 12 }, scene), orange, [0, 0.58, 0.215], [Math.PI / 2, 0, 0]);
for (const side of [-1, 1]) {
  add(CreateSphere('wing', { diameter: 0.22, segments: 16 }, scene), black, [side * 0.24, 0.3, 0], [0, 0, side * 0.35], [0.35, 1, 0.7]);
  add(CreateSphere('foot', { diameter: 0.12, segments: 12 }, scene), orange, [side * 0.09, 0.02, 0.08], null, [1, 0.35, 1.4]);
}
add(CreateTorus('scarf', { diameter: 0.3, thickness: 0.07, tessellation: 24 }, scene), red, [0, 0.47, 0.01], null, [1, 1, 0.95]);
add(CreateCylinder('hat', { height: 0.14, diameterTop: 0.02, diameterBottom: 0.2, tessellation: 18 }, scene), red, [0, 0.8, -0.01], [-0.15, 0, 0]);
add(CreateSphere('pompom', { diameter: 0.06, segments: 10 }, scene), white, [0, 0.88, -0.03]);
const penguin = Mesh.MergeMeshes(parts, true, true, undefined, false, true);
penguin.name = 'penguin';
// glTF assets face +Z. Babylon's exporter mirrors Z when converting to the
// right-handed glTF system, so turn the model around before exporting.
penguin.rotation.y = Math.PI;
penguin.bakeCurrentTransformIntoVertices();

const data = await GLTF2Export.GLBAsync(scene, 'penguin');
const blob = data.files['penguin.glb'];
const buf = Buffer.from(await blob.arrayBuffer());
writeFileSync(process.argv[2] ?? 'penguin.glb', buf);
console.log('written', buf.length, 'bytes');
