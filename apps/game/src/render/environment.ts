import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
import { CreateTorus } from '@babylonjs/core/Meshes/Builders/torusBuilder';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { ParticleSystem } from '@babylonjs/core/Particles/particleSystem';
import '@babylonjs/core/Meshes/instancedMesh';
import { ToonPlugin } from './toon';
import { PALETTE, type MatFactory } from './recipes';

/** Deterministic pseudo-random numbers, so the scenery is the same every time. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Gentle snow hills outside the play area; flat inside it. */
function groundHeight(x: number, z: number, flatRadius: number): number {
  const d = Math.hypot(x, z);
  const k = Math.min(1, Math.max(0, (d - flatRadius - 1) / 6));
  const n = Math.sin(x * 0.35) * Math.cos(z * 0.3) * 0.9 + Math.sin(x * 0.11 + z * 0.17) * 1.6;
  return k * k * Math.max(0, n + 1.2);
}

/**
 * Lights, sky, snowy ground, a ring of pines, falling snow and soft shadows.
 * In AR / camera modes only the lights and the snow stay: the real world
 * replaces the rest.
 */
export class Environment {
  readonly sun: DirectionalLight;
  private readonly hemi: HemisphericLight;
  private readonly defaults: { hemi: number; hemiColor: Color3; sun: number; sunColor: Color3; sunDir: Vector3 };
  private readonly sceneryMeshes: AbstractMesh[] = [];
  private readonly snow: ParticleSystem;
  private realWorld = false;

  constructor(
    private readonly scene: Scene,
    root: TransformNode,
    mat: MatFactory,
    radiusM: number,
  ) {
    scene.clearColor = new Color4(0.1, 0.13, 0.27, 1);
    scene.ambientColor = new Color3(0.32, 0.32, 0.4);
    const ip = scene.imageProcessingConfiguration;
    ip.contrast = 1.12;
    ip.exposure = 1.05;
    ip.vignetteEnabled = true;
    ip.vignetteWeight = 1.6;
    ip.vignetteColor = new Color4(0.08, 0.06, 0.2, 0);

    const hemi = new HemisphericLight('hemi', new Vector3(0.2, 1, -0.1), scene);
    hemi.intensity = 0.78;
    hemi.diffuse = Color3.FromHexString('#e6eeff');
    hemi.groundColor = Color3.FromHexString('#8f86ad');
    this.sun = new DirectionalLight('sun', new Vector3(-0.55, -1, 0.4), scene);
    this.sun.position = new Vector3(11, 20, -8);
    this.sun.intensity = 0.95;
    this.sun.diffuse = Color3.FromHexString('#fff0d8');
    this.hemi = hemi;
    this.defaults = {
      hemi: hemi.intensity,
      hemiColor: hemi.diffuse.clone(),
      sun: this.sun.intensity,
      sunColor: this.sun.diffuse.clone(),
      sunDir: this.sun.direction.clone(),
    };
    // No shadow map: soft blob shadows under items are cheaper on phones and
    // look the same in every mode (see ItemRenderer).

    // Sky: a vertical gradient from deep blue to a warm evening horizon.
    const skyTex = new DynamicTexture('sky-tex', { width: 4, height: 256 }, scene, false);
    const ctx = skyTex.getContext() as CanvasRenderingContext2D;
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, '#1c2a63');
    g.addColorStop(0.42, '#4b5fae');
    g.addColorStop(0.5, '#e7b2c8');
    g.addColorStop(0.56, '#f6d6c3');
    g.addColorStop(1, '#2a3060');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 4, 256);
    skyTex.update();
    const sky = CreateSphere('sky', { diameter: 300, segments: 24, sideOrientation: 1 }, scene);
    const skyMat = new StandardMaterial('sky-mat', scene);
    skyMat.emissiveTexture = skyTex;
    skyMat.disableLighting = true;
    skyMat.backFaceCulling = false;
    skyMat.fogEnabled = false;
    sky.material = skyMat;
    sky.infiniteDistance = true;
    sky.isPickable = false;
    this.sceneryMeshes.push(sky);

    // Snowy ground: flat inside the play area, rolling hills around it.
    const size = (radiusM + 22) * 2;
    const ground = CreateGround('ground', { width: size, height: size, subdivisions: 96, updatable: true }, scene);
    const pos = ground.getVerticesData(VertexBuffer.PositionKind)!;
    for (let i = 0; i < pos.length; i += 3) pos[i + 1] = groundHeight(pos[i]!, pos[i + 2]!, radiusM) - 0.003;
    ground.updateVerticesData(VertexBuffer.PositionKind, pos);
    ground.createNormals(true);
    const gm = new StandardMaterial('ground-mat', scene);
    gm.diffuseColor = Color3.FromHexString('#cddbef');
    gm.specularColor = new Color3(0.05, 0.05, 0.08);
    new ToonPlugin(gm);
    ground.material = gm;
    ground.isPickable = false;
    ground.parent = root;
    this.sceneryMeshes.push(ground);

    const ring = CreateTorus('boundary', { diameter: radiusM * 2, thickness: 0.05, tessellation: 128 }, scene);
    const rm = new StandardMaterial('boundary-mat', scene);
    rm.emissiveColor = Color3.FromHexString('#a9c4ee');
    rm.disableLighting = true;
    rm.alpha = 0.45;
    ring.material = rm;
    ring.isPickable = false;
    ring.parent = root;
    this.sceneryMeshes.push(ring);

    // A ring of snowy pines around the play area.
    const pine = this.buildPine(mat);
    const rand = rng(7);
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2 + rand() * 0.15;
      const d = radiusM + 3 + rand() * 12;
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      const inst = pine.createInstance(`pine-${i}`);
      inst.parent = root;
      inst.position.set(x, groundHeight(x, z, radiusM), z);
      inst.scaling.setAll(1.3 + rand() * 1.6);
      inst.rotation.y = rand() * Math.PI * 2;
      inst.isPickable = false;
      this.sceneryMeshes.push(inst);
    }
    this.sceneryMeshes.push(pine);

    // Falling snow around the active camera.
    const flake = new DynamicTexture('flake', { width: 32, height: 32 }, scene, false);
    const fctx = flake.getContext() as CanvasRenderingContext2D;
    const fg = fctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    fg.addColorStop(0, 'rgba(255,255,255,1)');
    fg.addColorStop(0.5, 'rgba(255,255,255,0.7)');
    fg.addColorStop(1, 'rgba(255,255,255,0)');
    fctx.fillStyle = fg;
    fctx.fillRect(0, 0, 32, 32);
    flake.hasAlpha = true;
    flake.update();
    const snow = new ParticleSystem('snow', 1600, scene);
    snow.particleTexture = flake as unknown as Texture;
    snow.emitter = new Vector3(0, 6, 0);
    snow.minEmitBox = new Vector3(-12, 0, -12);
    snow.maxEmitBox = new Vector3(12, 2, 12);
    snow.color1 = new Color4(1, 1, 1, 0.95);
    snow.color2 = new Color4(0.9, 0.94, 1, 0.8);
    snow.colorDead = new Color4(1, 1, 1, 0);
    snow.minSize = 0.03;
    snow.maxSize = 0.09;
    snow.minLifeTime = 6;
    snow.maxLifeTime = 9;
    snow.emitRate = 160;
    snow.direction1 = new Vector3(-0.25, -1, -0.15);
    snow.direction2 = new Vector3(0.25, -1, 0.2);
    snow.minEmitPower = 0.5;
    snow.maxEmitPower = 0.9;
    snow.updateSpeed = 0.016;
    snow.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    snow.start();
    this.snow = snow;
    scene.onBeforeRenderObservable.add(() => {
      const cam = scene.activeCamera;
      if (cam) (snow.emitter as Vector3).copyFromFloats(cam.globalPosition.x, cam.globalPosition.y + (this.realWorld ? 2.5 : 5), cam.globalPosition.z);
    });
  }

  private buildPine(mat: MatFactory): Mesh {
    const parts: Mesh[] = [];
    const trunk = CreateCylinder('pine-trunk', { height: 0.5, diameter: 0.18, tessellation: 8 }, this.scene);
    trunk.position.y = 0.25;
    trunk.material = mat(PALETTE.woodDark);
    parts.push(trunk);
    for (let i = 0; i < 3; i++) {
      const bottom = 0.35 + i * 0.55;
      const h = 1.1 - i * 0.15;
      const r = 0.85 - i * 0.22;
      const tier = CreateCylinder(`pine-t${i}`, { height: h, diameterTop: 0, diameterBottom: r * 2, tessellation: 9 }, this.scene);
      tier.position.y = bottom + h / 2;
      tier.material = mat(i % 2 ? '#2c7f55' : '#246b4a');
      parts.push(tier);
      const capH = h * 0.4;
      const cap = CreateCylinder(`pine-c${i}`, { height: capH, diameterTop: 0, diameterBottom: r * 2 * (capH / h) * 1.12, tessellation: 9 }, this.scene);
      cap.position.y = bottom + h - capH / 2 + 0.01;
      cap.material = mat(PALETTE.snow);
      parts.push(cap);
    }
    const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, true)!;
    merged.name = 'pine';
    merged.isVisible = false;
    merged.isPickable = false;
    return merged;
  }

  /**
   * Eases the lights towards the real surroundings (or back to the game's
   * evening light when there is no reading). Called every frame.
   */
  matchLight(reading: { color: Color3; brightness: number; direction?: Vector3 } | null, dt: number): void {
    const k = Math.min(1, dt * 2.5);
    const d = this.defaults;
    let hemi = d.hemi;
    let sun = d.sun;
    let hemiColor = d.hemiColor;
    let sunColor = d.sunColor;
    let dir = d.sunDir;
    if (this.realWorld && reading) {
      // Never fully dark: the items must stay visible at night.
      const b = Math.max(0.15, Math.min(1, reading.brightness));
      hemi = 0.35 + 0.6 * b;
      sun = 0.25 + 0.85 * b;
      hemiColor = Color3.White().scale(0.4).add(reading.color.scale(0.6));
      sunColor = reading.color;
      if (reading.direction && reading.direction.y < -0.1) dir = reading.direction;
    } else if (this.realWorld) {
      // Neutral daylight is a safer guess for a camera picture than our dusk.
      hemi = 0.85;
      sun = 0.8;
      hemiColor = Color3.White();
      sunColor = Color3.White();
    }
    this.hemi.intensity += (hemi - this.hemi.intensity) * k;
    this.sun.intensity += (sun - this.sun.intensity) * k;
    this.hemi.diffuse = Color3.Lerp(this.hemi.diffuse, hemiColor, k);
    this.sun.diffuse = Color3.Lerp(this.sun.diffuse, sunColor, k);
    this.sun.direction = Vector3.Lerp(this.sun.direction, dir, k).normalize();
  }

  /** Real-world modes hide the scenery; the snow stays, lighter. */
  setRealWorld(real: boolean): void {
    this.realWorld = real;
    const ip = this.scene.imageProcessingConfiguration;
    // Over a camera picture, punchy contrast looks fake.
    ip.contrast = real ? 1.0 : 1.12;
    ip.exposure = real ? 1.0 : 1.05;
    for (const m of this.sceneryMeshes) m.setEnabled(!real);
    this.scene.fogEnabled = !real;
    this.scene.imageProcessingConfiguration.vignetteEnabled = !real;
    // No snow falling inside the player's room.
    if (real) {
      this.snow.stop();
      this.snow.reset();
    } else {
      this.snow.start();
    }
    this.scene.clearColor = real ? new Color4(0, 0, 0, 0) : new Color4(0.1, 0.13, 0.27, 1);
  }

}

