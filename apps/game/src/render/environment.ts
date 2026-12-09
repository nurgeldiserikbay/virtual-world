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
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent';
import { ShadowOnlyMaterial } from '@babylonjs/materials/shadowOnly/shadowOnlyMaterial';
import { Scene as SceneClass } from '@babylonjs/core/scene';
import { Quality, type Tier } from './quality';
import { TransformNode as TransformNodeClass } from '@babylonjs/core/Meshes/transformNode';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import '@babylonjs/core/Meshes/instancedMesh';
import { ToonPlugin } from './toon';
import { PALETTE, type MatFactory } from './recipes';
import { buildFir } from './fir';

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
 * A winter night: deep sky with stars, moonlit snow, a ring of pines, falling
 * snow, and the warm light of the tree. Real shadows from the moon where the
 * device can afford them (soft blobs under items everywhere else).
 *
 * In AR / camera modes only the lights stay: the real world replaces the
 * rest, and an invisible "shadow catcher" lays the items' shadows onto the
 * real floor.
 */
export class Environment {
  readonly sun: DirectionalLight;
  private readonly hemi: HemisphericLight;
  private readonly defaults: { hemi: number; hemiColor: Color3; sun: number; sunColor: Color3; sunDir: Vector3 };
  private readonly sceneryMeshes: AbstractMesh[] = [];
  private realWorld = false;
  /** Warm light of the tree's garlands, in the 3D world only. */
  private readonly treeGlow: PointLight;
  private shadows: ShadowGenerator | null = null;
  private shadowFreshUntil = 0;
  private lastSunDir = new Vector3();
  private readonly casters = new Set<AbstractMesh>();
  private readonly ground: Mesh;
  private readonly pines: AbstractMesh[] = [];
  private snowBumpTex: Texture | null = null;
  /** Invisible floor that only shows shadows (AR / camera). */
  private readonly catcher: Mesh;

  constructor(
    private readonly scene: Scene,
    private readonly root: TransformNode,
    mat: MatFactory,
    radiusM: number,
  ) {
    scene.clearColor = NIGHT.clone();
    scene.ambientColor = new Color3(0.16, 0.18, 0.28);
    const ip = scene.imageProcessingConfiguration;
    ip.contrast = 1.08;
    ip.exposure = 1.0;
    ip.vignetteEnabled = true;
    ip.vignetteWeight = 2.2;
    ip.vignetteColor = new Color4(0.01, 0.02, 0.08, 0);
    // Depth: far pines fade into the blue night.
    scene.fogMode = SceneClass.FOGMODE_EXP2;
    scene.fogDensity = 0.03;
    scene.fogColor = Color3.FromHexString('#0d1534');

    // Moonlight from the sky, a cool rim from the moon, a little bounce from the snow.
    const hemi = new HemisphericLight('hemi', new Vector3(0.2, 1, -0.1), scene);
    hemi.intensity = 0.32;
    hemi.diffuse = Color3.FromHexString('#8ea6e6');
    hemi.groundColor = Color3.FromHexString('#2a3258');
    this.sun = new DirectionalLight('sun', new Vector3(-0.45, -1, 0.55), scene);
    this.sun.position = new Vector3(9, 20, -11);
    this.sun.intensity = 0.62;
    this.sun.diffuse = Color3.FromHexString('#c4d4ff');
    this.sun.specular = Color3.FromHexString('#dfe8ff');
    this.hemi = hemi;
    this.defaults = {
      hemi: hemi.intensity,
      hemiColor: hemi.diffuse.clone(),
      sun: this.sun.intensity,
      sunColor: this.sun.diffuse.clone(),
      sunDir: this.sun.direction.clone(),
    };

    // The garlands light the snow and the presents around the tree.
    this.treeGlow = new PointLight('tree-glow', new Vector3(0, 1.0, 0), scene);
    this.treeGlow.diffuse = Color3.FromHexString('#ffb86b');
    this.treeGlow.specular = Color3.FromHexString('#ffcf96');
    this.treeGlow.intensity = 1.1;
    this.treeGlow.range = 4.5;
    this.treeGlow.parent = root;
    const t0 = performance.now();
    scene.onBeforeRenderObservable.add(() => {
      if (this.realWorld) return;
      const t = (performance.now() - t0) / 1000;
      this.treeGlow.intensity = 1.1 * (0.92 + 0.05 * Math.sin(t * 1.7) + 0.03 * Math.sin(t * 5.3));
    });

    // Night sky: deep blue to a soft glow at the horizon, with stars.
    const skyTex = new DynamicTexture('sky-tex', { width: 1024, height: 512 }, scene, false);
    const ctx = skyTex.getContext() as CanvasRenderingContext2D;
    const g = ctx.createLinearGradient(0, 0, 0, 512);
    g.addColorStop(0, '#03060f');
    g.addColorStop(0.3, '#0a1230');
    g.addColorStop(0.46, '#1b2a5e');
    g.addColorStop(0.5, '#3a4a86');
    g.addColorStop(0.53, '#1d2a55');
    g.addColorStop(1, '#0b1128');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 1024, 512);
    const srand = rng(99);
    for (let i = 0; i < 900; i++) {
      const y = Math.pow(srand(), 1.6) * 240;
      const x = srand() * 1024;
      const b = srand();
      const r = b > 0.97 ? 1.6 : b > 0.85 ? 1.1 : 0.7;
      ctx.fillStyle = `rgba(${220 + Math.round(srand() * 35)},${225 + Math.round(srand() * 30)},255,${0.35 + 0.65 * b * (1 - y / 300)})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // A faint band of the Milky Way.
    for (let i = 0; i < 2200; i++) {
      const u = srand();
      const x = u * 1024;
      const y = 60 + Math.sin(u * Math.PI * 2) * 50 + (srand() - 0.5) * 50;
      ctx.fillStyle = `rgba(200,210,255,${0.05 + srand() * 0.12})`;
      ctx.fillRect(x, y, 1, 1);
    }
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

    // The moon, with a soft halo.
    const moonTex = new DynamicTexture('moon-tex', { width: 256, height: 256 }, scene, false);
    const mctx = moonTex.getContext() as CanvasRenderingContext2D;
    const halo = mctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    halo.addColorStop(0, 'rgba(255,252,240,1)');
    halo.addColorStop(0.16, 'rgba(245,242,230,1)');
    halo.addColorStop(0.19, 'rgba(190,205,255,0.35)');
    halo.addColorStop(0.45, 'rgba(120,145,230,0.1)');
    halo.addColorStop(1, 'rgba(60,80,180,0)');
    mctx.fillStyle = halo;
    mctx.fillRect(0, 0, 256, 256);
    moonTex.hasAlpha = true;
    moonTex.update();
    const moon = CreateGround('moon', { width: 26, height: 26 }, scene);
    const moonMat = new StandardMaterial('moon-mat', scene);
    moonMat.emissiveTexture = moonTex;
    moonMat.opacityTexture = moonTex;
    moonMat.disableLighting = true;
    moonMat.fogEnabled = false;
    moon.material = moonMat;
    moon.billboardMode = Mesh.BILLBOARDMODE_ALL;
    moon.rotation.x = -Math.PI / 2;
    moon.position = this.sun.direction.scale(-120);
    moon.isPickable = false;
    moon.infiniteDistance = true;
    this.sceneryMeshes.push(moon);

    // Snowy ground: flat inside the play area, rolling hills around it.
    const size = (radiusM + 22) * 2;
    const ground = CreateGround('ground', { width: size, height: size, subdivisions: 64, updatable: true }, scene);
    const pos = ground.getVerticesData(VertexBuffer.PositionKind)!;
    for (let i = 0; i < pos.length; i += 3) pos[i + 1] = groundHeight(pos[i]!, pos[i + 2]!, radiusM) - 0.003;
    ground.updateVerticesData(VertexBuffer.PositionKind, pos);
    ground.createNormals(true);
    const gm = new StandardMaterial('ground-mat', scene);
    gm.diffuseColor = Color3.FromHexString('#a7b5d6');
    // Snow glitters a little in the moonlight.
    gm.specularColor = new Color3(0.1, 0.11, 0.15);
    gm.specularPower = 48;
    this.snowBumpTex = snowBump(scene);
    gm.bumpTexture = this.snowBumpTex;
    new ToonPlugin(gm);
    ground.material = gm;
    ground.isPickable = false;
    ground.parent = root;
    ground.receiveShadows = true;
    this.ground = ground;
    this.sceneryMeshes.push(ground);

    // Over the camera: an invisible floor that only takes the items' shadows.
    const catcher = CreateGround('shadow-catcher', { width: 8, height: 8 }, scene);
    const cm = new ShadowOnlyMaterial('shadow-catcher-mat', scene);
    cm.activeLight = this.sun;
    cm.shadowColor = Color3.FromHexString('#05060c');
    cm.alpha = 0.55;
    catcher.material = cm;
    catcher.receiveShadows = true;
    catcher.isPickable = false;
    catcher.position.y = 0.002;
    catcher.parent = root;
    catcher.setEnabled(false);
    this.catcher = catcher;

    // A flat band on the snow: 256 triangles instead of a 33 000-triangle torus.
    const ring = flatRing(scene, 'boundary', radiusM, 0.05, 128);
    const rm = new StandardMaterial('boundary-mat', scene);
    rm.emissiveColor = Color3.FromHexString('#7f9be0');
    rm.disableLighting = true;
    rm.alpha = 0.22;
    rm.backFaceCulling = false;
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
      this.pines.push(inst);
      inst.parent = root;
      inst.position.set(x, groundHeight(x, z, radiusM), z);
      inst.scaling.setAll(1.3 + rand() * 1.6);
      inst.rotation.y = rand() * Math.PI * 2;
      inst.isPickable = false;
      this.sceneryMeshes.push(inst);
    }
    this.sceneryMeshes.push(pine);


    this.applyTier(Quality.tier);
    Quality.onChange((t) => this.applyTier(t));
  }

  private buildPine(_mat: MatFactory): Mesh {
    const pine = buildFir(this.scene, 'pine', { type: 'snowy', height: 2.6, radius: 0.95, seed: 4242 });
    pine.isVisible = false;
    pine.isPickable = false;
    return pine;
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
    // Redraw the shadow map while the window is open, or when the light has turned noticeably.
    if (this.shadows) {
      const turned = Vector3.Dot(this.sun.direction, this.lastSunDir) < 0.9995;
      if (turned || performance.now() < this.shadowFreshUntil) {
        this.lastSunDir.copyFrom(this.sun.direction);
        this.shadows.getShadowMap()?.resetRefreshCounter();
      }
    }
  }

  /** Real-world modes hide the scenery; the snow stays, lighter. */
  setRealWorld(real: boolean): void {
    this.realWorld = real;
    const ip = this.scene.imageProcessingConfiguration;
    // Over a camera picture, punchy contrast looks fake.
    ip.contrast = real ? 1.0 : 1.12;
    ip.exposure = real ? 1.0 : 1.05;
    for (const m of this.sceneryMeshes) m.setEnabled(!real && !m.metadata?.hiddenByTier);
    this.skySnow?.setEnabled(!real);
    this.treeGlow.setEnabled(!real && this.treeGlowAllowed);
    this.shadowsDirty(300);
    this.catcher.setEnabled(real && !!this.shadows);
    this.scene.fogEnabled = !real;
    this.scene.imageProcessingConfiguration.vignetteEnabled = !real;
    this.scene.clearColor = real ? new Color4(0, 0, 0, 0) : NIGHT.clone();
  }


  private skySnow: TransformNode | null = null;

  /**
   * Falling snow over the scene, drawn by the GPU snowfall (see MagicFx): no
   * work for the phone's processor. Called once the effects exist; hidden
   * over the camera (no snow inside the player's room).
   */
  useSnow(attach: (node: TransformNode) => void): void {
    const node = new TransformNodeClass('sky-snow', this.scene);
    node.parent = this.root;
    this.skySnow = node;
    attach(node);
    node.setEnabled(!this.realWorld);
  }

  /** Items and trees cast real shadows where the device can afford them. */
  castShadow(mesh: AbstractMesh): void {
    // Invisible markers (magic effects) cast nothing.
    if ((mesh.material?.alpha ?? 1) < 0.05) return;
    this.casters.add(mesh);
    mesh.onDisposeObservable.add(() => {
      this.casters.delete(mesh);
      this.shadows?.removeShadowCaster(mesh, false);
      this.shadowsDirty(600);
    });
    this.shadows?.addShadowCaster(mesh, false);
    // New items pop in for a moment: keep the shadow map fresh meanwhile.
    this.shadowsDirty(600);
  }

  /**
   * The shadow map is drawn only when something changed (items added, moved,
   * the light turned), not every frame: the scene is still most of the time,
   * and drawing every tree twice per frame is what slows phones down.
   */
  shadowsDirty(forMs = 0): void {
    this.shadowFreshUntil = Math.max(this.shadowFreshUntil, performance.now() + forMs);
    this.shadows?.getShadowMap()?.resetRefreshCounter();
  }

  /** True when real shadows are drawn (blob shadows can then step back). */
  get realShadows(): boolean {
    return !!this.shadows;
  }

  private applyTier(tier: Tier): void {
    this.shadows?.dispose();
    this.shadows = null;
    if (tier >= 1) {
      const size = tier === 2 ? 2048 : 1024;
      const sg = new ShadowGenerator(size, this.sun, true);
      const webgl2 = this.scene.getEngine().version >= 2;
      if (webgl2) {
        sg.usePercentageCloserFiltering = true;
        sg.filteringQuality = tier === 2 ? ShadowGenerator.QUALITY_MEDIUM : ShadowGenerator.QUALITY_LOW;
      } else {
        sg.useBlurExponentialShadowMap = true;
        sg.blurKernel = 16;
      }
      // Drawn once, then again only when shadowsDirty() asks for it.
      sg.getShadowMap()!.refreshRate = 0;
      sg.bias = 0.0012;
      sg.normalBias = 0.012;
      sg.darkness = 0.35;
      sg.transparencyShadow = true;
      sg.enableSoftTransparentShadow = true;
      // Only what is near the scene: keeps the shadow map sharp.
      this.sun.autoUpdateExtends = true;
      this.sun.autoCalcShadowZBounds = true;
      for (const m of this.casters) sg.addShadowCaster(m, false);
      this.shadows = sg;
    }
    this.catcher.setEnabled(this.realWorld && !!this.shadows);
    // The garlands' own light and the glittering snow cost a light and a
    // texture lookup on every pixel: only where the device has room for it.
    this.treeGlowAllowed = tier >= 2;
    // Foliage with see-through needles is the most expensive thing to fill on a
    // phone: fewer background pines on lighter tiers (every n-th one stays).
    const keepEvery = tier === 0 ? 3 : tier === 1 ? 2 : 1;
    this.pines.forEach((p, i) => (p.metadata = { ...(p.metadata ?? {}), hiddenByTier: i % keepEvery !== 0 }));
    for (const p of this.pines) p.setEnabled(!this.realWorld && !p.metadata.hiddenByTier);
    this.treeGlow.setEnabled(this.treeGlowAllowed && !this.realWorld);
    (this.ground.material as StandardMaterial).bumpTexture = tier >= 2 ? this.snowBumpTex : null;
    this.shadowsDirty(300);
  }
  private treeGlowAllowed = true;
}

const NIGHT = new Color4(0.03, 0.05, 0.12, 1);

/** Fine bumps that make snow catch the light in little sparkles. */
function snowBump(scene: Scene): Texture {
  const t = new DynamicTexture('snow-bump', { width: 256, height: 256 }, scene, true);
  const ctx = t.getContext() as CanvasRenderingContext2D;
  ctx.fillStyle = 'rgb(128,128,255)';
  ctx.fillRect(0, 0, 256, 256);
  const r = rng(31);
  for (let i = 0; i < 5000; i++) {
    const nx = Math.round(128 + (r() - 0.5) * 140);
    const ny = Math.round(128 + (r() - 0.5) * 140);
    ctx.fillStyle = `rgb(${nx},${ny},255)`;
    ctx.fillRect(Math.floor(r() * 256), Math.floor(r() * 256), 1 + Math.floor(r() * 2), 1 + Math.floor(r() * 2));
  }
  t.update();
  t.uScale = 40;
  t.vScale = 40;
  t.level = 0.35;
  return t as unknown as Texture;
}

/** A flat band lying on the floor: radius `r`, width `w`. */
function flatRing(scene: Scene, name: string, r: number, w: number, segments: number): Mesh {
  const pos: number[] = [];
  const idx: number[] = [];
  const nor: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    pos.push(c * (r - w / 2), 0.004, s * (r - w / 2), c * (r + w / 2), 0.004, s * (r + w / 2));
    nor.push(0, 1, 0, 0, 1, 0);
    if (i < segments) {
      const k = i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = pos;
  vd.indices = idx;
  vd.normals = nor;
  vd.applyToMesh(mesh);
  return mesh;
}
