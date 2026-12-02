import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase';
import type { Material } from '@babylonjs/core/Materials/material';

/**
 * Cartoon shading for StandardMaterial: light is reduced to three soft bands
 * and a rim light outlines the silhouette from the inside. Implemented as a
 * material plugin, so instances, shadows, glow and the rest keep working.
 */
export class ToonPlugin extends MaterialPluginBase {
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

  override getCustomCode(shaderType: string): Record<string, string> | null {
    if (shaderType !== 'fragment') return null;
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `
        vec3 toonShade(vec3 light, vec3 n, vec3 v) {
          float l = max(max(light.r, light.g), light.b);
          vec3 tint = l > 0.0001 ? light / l : vec3(1.0);
          float a = smoothstep(0.18, 0.26, l);
          float b = smoothstep(0.52, 0.6, l);
          float level = mix(0.52, mix(0.8, 1.0, b), a);
          float rim = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 3.0);
          return tint * level + vec3(rim * 0.22);
        }
      `,
      // Right before the diffuse term is composed, replace the smooth lighting
      // with the banded one.
      '!vec3 finalDiffuse=clamp\\(diffuseBase\\*diffuseColor\\+emissiveColor\\+vAmbientColor':
        'diffuseBase=toonShade(diffuseBase,normalW,viewDirectionW);vec3 finalDiffuse=clamp(diffuseBase*diffuseColor+emissiveColor+vAmbientColor',
    };
  }
}
