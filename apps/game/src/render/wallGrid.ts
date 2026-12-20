/**
 * A faint grid on the real wall under the aim while something is being hung:
 * the player sees that the phone knows the wall, and where it thinks it stands.
 */
import type { Scene } from '@babylonjs/core/scene';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';

const SIZE_M = 1.6;

export class WallGrid {
  private mesh: Mesh | null = null;

  constructor(private readonly scene: Scene) {}

  show(at: { point: Vector3; normal: Vector3 } | null): void {
    if (!at) {
      this.mesh?.setEnabled(false);
      return;
    }
    const m = (this.mesh ??= this.build());
    m.position.copyFrom(at.point).addInPlace(at.normal.scale(0.01));
    m.rotation.y = Math.atan2(at.normal.x, at.normal.z);
    m.setEnabled(true);
  }

  private build(): Mesh {
    const px = 256;
    const tex = new DynamicTexture('wall-grid', { width: px, height: px }, this.scene, true);
    const c = tex.getContext() as CanvasRenderingContext2D;
    c.clearRect(0, 0, px, px);
    c.strokeStyle = '#ffffff';
    c.lineWidth = 3;
    for (let i = 0; i <= 8; i++) {
      const v = (i * px) / 8;
      c.beginPath();
      c.moveTo(v, 0);
      c.lineTo(v, px);
      c.moveTo(0, v);
      c.lineTo(px, v);
      c.stroke();
    }
    // Fades out to the sides: it marks a place on the wall, not its edge.
    const g = c.createRadialGradient(px / 2, px / 2, px * 0.1, px / 2, px / 2, px / 2);
    g.addColorStop(0, 'rgba(0,0,0,1)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    c.globalCompositeOperation = 'destination-in';
    c.fillStyle = g;
    c.fillRect(0, 0, px, px);
    tex.hasAlpha = true;
    tex.update();
    const mat = new StandardMaterial('wall-grid', this.scene);
    mat.diffuseTexture = tex;
    mat.useAlphaFromDiffuseTexture = true;
    mat.emissiveColor = Color3.FromHexString('#ffe2a0');
    mat.disableLighting = true;
    mat.backFaceCulling = false;
    mat.disableDepthWrite = true;
    mat.alpha = 0.85;
    const m = CreatePlane('wall-grid', { size: SIZE_M }, this.scene);
    m.material = mat;
    m.isPickable = false;
    return m;
  }
}
