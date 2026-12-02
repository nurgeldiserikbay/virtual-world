import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { rotateY } from '@vw/shared';

describe('Babylon convention', () => {
  it('rotation.y of a node matches shared rotateY()', () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const root = new TransformNode('root', scene);
    root.rotation.y = 0.7;
    root.position.set(1, 2, 3);
    const child = new TransformNode('child', scene);
    child.parent = root;
    child.position.set(2, 0.5, -1);
    child.computeWorldMatrix(true);
    const w = child.getAbsolutePosition();
    const expected = rotateY({ x: 2, y: 0.5, z: -1 }, 0.7);
    expect(w.x).toBeCloseTo(expected.x + 1, 6);
    expect(w.y).toBeCloseTo(expected.y + 2, 6);
    expect(w.z).toBeCloseTo(expected.z + 3, 6);
    scene.dispose();
    engine.dispose();
  });
});
