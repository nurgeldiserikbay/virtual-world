import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase';
import type { Material } from '@babylonjs/core/Materials/material';
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer';

/**
 * Stylised shading for StandardMaterial: light is reduced to soft bands and a
 * rim light lifts the silhouette. `ToonPlugin.realism` blends towards plain
 * smooth lighting, so items look a little cartoonish in 3D and sit naturally
 * in the camera picture in AR. Implemented as a material plugin, so instances,
 * glow and the rest keep working.
 */
export class ToonPlugin extends MaterialPluginBase {
  /** 0 = fully banded cartoon, 1 = smooth lighting. Read every frame. */
  static realism = 0.3;

  constructor(material: Material) {
    super(material, 'Toon', 200, { TOON: false });
    this._enable(true);
  }

  override prepareDefines(defines: Record<string, unknown>): void {
    defines.TOON = true;
  }

  override getClassName(): string {
    return 'ToonPlugin';
  }

  override getUniforms(): { ubo: { name: string; size: number; type: string }[]; fragment: string } {
    return { ubo: [{ name: 'toonReal', size: 1, type: 'float' }], fragment: 'uniform float toonReal;' };
  }

  override bindForSubMesh(ubo: UniformBuffer): void {
    ubo.updateFloat('toonReal', ToonPlugin.realism);
  }

  override getCustomCode(shaderType: string): Record<string, string> | null {
    if (shaderType !== 'fragment') return null;
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `
        vec3 toonShade(vec3 light, vec3 n, vec3 v) {
          float l = max(max(light.r, light.g), light.b);
          vec3 tint = l > 0.0001 ? light / l : vec3(1.0);
          float a = smoothstep(0.18, 0.26, l);
          float b = smoothstep(0.52, 0.6, l);
          float banded = mix(0.52, mix(0.8, 1.0, b), a);
          float smoothL = clamp(l * 0.9 + 0.1, 0.25, 1.25);
          float level = mix(banded, smoothL, toonReal);
          float rim = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 3.0);
          return tint * level + vec3(rim * 0.22 * (1.0 - 0.7 * toonReal));
        }
      `,
      // Right before the diffuse term is composed, replace the smooth lighting
      // with the banded one.
      '!vec3 finalDiffuse=clamp\\(diffuseBase\\*diffuseColor\\+emissiveColor\\+vAmbientColor':
        'diffuseBase=toonShade(diffuseBase,normalW,viewDirectionW);vec3 finalDiffuse=clamp(diffuseBase*diffuseColor+emissiveColor+vAmbientColor',
    };
  }
}
