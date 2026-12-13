/**
 * The depth-only mesh of the real room (walls, furniture) from the ar-map
 * room geometry: drawn first in rendering group 0, it hides the decorations
 * behind real things, and the camera picture of those things shows through.
 */
import type { Scene } from '@babylonjs/core/scene';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { RenderingGroup } from '@babylonjs/core/Rendering/renderingGroup';
import type { SubMesh } from '@babylonjs/core/Meshes/subMesh';
import { roomOccluderMesh, type RoomGeometry } from '@ar-map/sdk-web';

export class RoomOccluder {
  readonly mesh: Mesh;
  /** Walls and boxes in the mesh now. */
  walls = 0;
  boxes = 0;

  constructor(private readonly scene: Scene) {
    const mesh = new Mesh('roomOccluder', scene);
    const mat = new StandardMaterial('roomOccluder', scene);
    // Depth only: where nothing else is drawn, the camera picture stays visible.
    mat.disableColorWrite = true;
    mat.disableLighting = true;
    mat.backFaceCulling = false;
    mesh.material = mat;
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.setEnabled(false);
    this.mesh = mesh;
    // Drawn before the decorations, so the ones behind it fail the depth test.
    scene.setRenderingOrder(
      0,
      (a: SubMesh, b: SubMesh) => (a.getMesh() === mesh ? -1 : b.getMesh() === mesh ? 1 : RenderingGroup.PainterSortCompare(a, b)),
      null,
      null,
    );
  }

  update(g: RoomGeometry): void {
    // The game's world is left-handed: the map's z is flipped (poseToEngine).
    const m = roomOccluderMesh(g, { handedness: 'lh' });
    this.walls = m.walls;
    this.boxes = m.boxes;
    if (!m.indices.length) {
      this.mesh.setEnabled(false);
      return;
    }
    const vd = new VertexData();
    vd.positions = m.positions;
    vd.indices = m.indices;
    vd.applyToMesh(this.mesh, true);
    this.mesh.setEnabled(true);
  }

  dispose(): void {
    this.mesh.material?.dispose();
    this.mesh.dispose();
    this.scene.setRenderingOrder(0, null, null, null);
  }
}
