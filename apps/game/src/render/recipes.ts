/**
 * Procedural meshes for prototyping without 3D assets. Each recipe builds the
 * item standing on its origin (bottom centre), facing +z. Real models (GLB)
 * will replace these through ItemDef.visual without touching game code.
 */
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
import { CreateTorus } from '@babylonjs/core/Meshes/Builders/torusBuilder';
import type { Scene } from '@babylonjs/core/scene';
import type { ItemDef } from '@vw/shared';
import { TREE } from '@vw/module-newyear';

type MatFactory = (hex: string, opts?: { emissive?: boolean; alpha?: number }) => StandardMaterial;

export function makeMaterialFactory(scene: Scene): MatFactory {
  const cache = new Map<string, StandardMaterial>();
  return (hex, opts = {}) => {
    const key = `${hex}|${opts.emissive ? 1 : 0}|${opts.alpha ?? 1}`;
    let m = cache.get(key);
    if (!m) {
      m = new StandardMaterial(`mat-${key}`, scene);
      const c = Color3.FromHexString(hex);
      m.diffuseColor = c;
      m.specularColor = new Color3(0.15, 0.15, 0.15);
      if (opts.emissive) m.emissiveColor = c;
      if (opts.alpha !== undefined) m.alpha = opts.alpha;
      cache.set(key, m);
    }
    return m;
  };
}

function part(mesh: Mesh, mat: StandardMaterial, pos?: Vector3, rot?: Vector3): Mesh {
  mesh.material = mat;
  if (pos) mesh.position.copyFrom(pos);
  if (rot) mesh.rotation.copyFrom(rot);
  return mesh;
}

/** Builds one merged multi-material mesh for an item definition. */
export function buildRecipe(def: ItemDef, scene: Scene, mat: MatFactory): Mesh {
  if (def.visual.kind !== 'procedural') {
    // GLB loading is added together with the first real assets.
    return fallbackBox(def, scene, mat);
  }
  const color = def.visual.color ?? '#cccccc';
  const p = def.visual.params ?? {};
  const glow = def.components?.light !== undefined;
  const parts: Mesh[] = [];
  const name = `base-${def.id}`;

  switch (def.visual.recipe) {
    case 'tree': {
      const trunkH = TREE.trunkHeight + 0.1;
      parts.push(part(CreateCylinder(`${name}-trunk`, { height: trunkH, diameter: 0.16, tessellation: 10 }, scene), mat('#5b3a1e'), new Vector3(0, trunkH / 2, 0)));
      const tiers = 4;
      const crownH = TREE.height - TREE.trunkHeight;
      for (let i = 0; i < tiers; i++) {
        const t0 = i / tiers;
        const bottomY = TREE.trunkHeight + t0 * crownH * 0.82;
        const topY = TREE.height - (i < tiers - 1 ? crownH * (0.45 - i * 0.12) : 0);
        const h = topY - bottomY;
        const radius = TREE.baseRadius * (1 - t0 * 0.78);
        parts.push(part(CreateCylinder(`${name}-tier${i}`, { height: h, diameterTop: 0, diameterBottom: radius * 2, tessellation: 18 }, scene), mat(i % 2 ? '#22773f' : color), new Vector3(0, bottomY + h / 2, 0)));
      }
      break;
    }
    case 'ball': {
      const r = p.radius ?? 0.055;
      parts.push(part(CreateSphere(`${name}-ball`, { diameter: r * 2, segments: 12 }, scene), mat(color, { emissive: glow })));
      parts.push(part(CreateCylinder(`${name}-cap`, { height: r * 0.35, diameter: r * 0.5, tessellation: 8 }, scene), mat('#c9a227'), new Vector3(0, r, 0)));
      break;
    }
    case 'star': {
      const m = mat(color, { emissive: true });
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        const ray = CreateCylinder(`${name}-ray${i}`, { height: 0.11, diameterTop: 0, diameterBottom: 0.07, tessellation: 4 }, scene);
        // Rays lie in the vertical XY plane, pointing outwards from the centre.
        parts.push(part(ray, m, new Vector3(Math.sin(a) * 0.07, 0.12 + Math.cos(a) * 0.07, 0), new Vector3(0, 0, -a)));
      }
      parts.push(part(CreateSphere(`${name}-core`, { diameter: 0.09, segments: 8 }, scene), m, new Vector3(0, 0.12, 0)));
      break;
    }
    case 'gift': {
      const s = p.size ?? 0.3;
      parts.push(part(CreateBox(`${name}-box`, { size: s }, scene), mat(color), new Vector3(0, s / 2, 0)));
      const ribbon = mat('#f2c94c');
      parts.push(part(CreateBox(`${name}-r1`, { width: s * 1.02, height: s * 1.02, depth: s * 0.14 }, scene), ribbon, new Vector3(0, s / 2, 0)));
      parts.push(part(CreateBox(`${name}-r2`, { width: s * 0.14, height: s * 1.02, depth: s * 1.02 }, scene), ribbon, new Vector3(0, s / 2, 0)));
      parts.push(part(CreateTorus(`${name}-bow`, { diameter: s * 0.3, thickness: s * 0.07, tessellation: 12 }, scene), ribbon, new Vector3(0, s + s * 0.05, 0), new Vector3(Math.PI / 2, 0, 0)));
      break;
    }
    case 'snowman': {
      const white = mat('#f4f7fb');
      parts.push(part(CreateSphere(`${name}-b1`, { diameter: 0.6, segments: 14 }, scene), white, new Vector3(0, 0.28, 0)));
      parts.push(part(CreateSphere(`${name}-b2`, { diameter: 0.42, segments: 14 }, scene), white, new Vector3(0, 0.68, 0)));
      parts.push(part(CreateSphere(`${name}-b3`, { diameter: 0.3, segments: 14 }, scene), white, new Vector3(0, 0.95, 0)));
      parts.push(part(CreateCylinder(`${name}-nose`, { height: 0.14, diameterTop: 0, diameterBottom: 0.04, tessellation: 8 }, scene), mat('#f28c28'), new Vector3(0, 0.95, 0.2), new Vector3(Math.PI / 2, 0, 0)));
      const black = mat('#1d1d1f');
      parts.push(part(CreateSphere(`${name}-e1`, { diameter: 0.035 }, scene), black, new Vector3(-0.05, 1.0, 0.13)));
      parts.push(part(CreateSphere(`${name}-e2`, { diameter: 0.035 }, scene), black, new Vector3(0.05, 1.0, 0.13)));
      parts.push(part(CreateCylinder(`${name}-hat`, { height: 0.16, diameter: 0.2, tessellation: 14 }, scene), black, new Vector3(0, 1.13, 0)));
      parts.push(part(CreateCylinder(`${name}-brim`, { height: 0.02, diameter: 0.3, tessellation: 14 }, scene), black, new Vector3(0, 1.05, 0)));
      break;
    }
    case 'table': {
      const wood = mat(color);
      const top = def.surface?.height ?? 0.75;
      const sx = def.surface?.size.x ?? 0.9;
      const sz = def.surface?.size.z ?? 0.55;
      parts.push(part(CreateBox(`${name}-top`, { width: sx, height: 0.05, depth: sz }, scene), wood, new Vector3(0, top - 0.025, 0)));
      for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
        parts.push(part(CreateBox(`${name}-leg${lx}${lz}`, { width: 0.05, height: top - 0.05, depth: 0.05 }, scene), wood, new Vector3(lx * (sx / 2 - 0.05), (top - 0.05) / 2, lz * (sz / 2 - 0.05))));
      }
      break;
    }
    case 'lantern': {
      parts.push(part(CreateBox(`${name}-base`, { width: 0.14, height: 0.03, depth: 0.14 }, scene), mat('#2b2b2b'), new Vector3(0, 0.015, 0)));
      parts.push(part(CreateBox(`${name}-glass`, { width: 0.11, height: 0.16, depth: 0.11 }, scene), mat(color, { emissive: true }), new Vector3(0, 0.11, 0)));
      parts.push(part(CreateCylinder(`${name}-roof`, { height: 0.05, diameterTop: 0, diameterBottom: 0.17, tessellation: 4 }, scene), mat('#2b2b2b'), new Vector3(0, 0.215, 0), new Vector3(0, Math.PI / 4, 0)));
      break;
    }
    default:
      return fallbackBox(def, scene, mat);
  }

  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, true);
  if (!merged) throw new Error(`Failed to build ${def.id}`);
  merged.name = name;
  return merged;
}

function fallbackBox(def: ItemDef, scene: Scene, mat: MatFactory): Mesh {
  const c = def.collider;
  const size = c.shape === 'box' ? c.size : { x: c.radius * 2, y: c.height, z: c.radius * 2 };
  const box = CreateBox(`base-${def.id}`, { width: size.x, height: size.y, depth: size.z }, scene);
  box.bakeTransformIntoVertices(Matrix.Translation(0, size.y / 2, 0));
  box.material = mat('#999999');
  return box;
}
