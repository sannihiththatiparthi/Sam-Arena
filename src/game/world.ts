// Multi-zone arena: sunken central combat pit, flanking lanes, raised overwatch
// ledges with proper ramps, perimeter battlements, colonnades, obelisks and
// theme-built landmarks. All surfaces use procedural PBR canvas maps.
import * as THREE from 'three';
import { ARENA_HALF, ARENA_SIZE, PLAYER_EYE, WALL_HEIGHT, clamp } from './types.ts';
import { THEMES, resolveTheme, type ThemeId } from './theme.ts';
import { skyTexture, tex } from './textures.ts';

export type MapId = 'sunken_ruins_v2' | 'orbital_foundry' | 'ash_catacombs';
export type VisualPreset = ThemeId;
export type DestructibleDrop = 'health' | 'ammo' | 'overcharge' | 'explosive';

export interface CollisionBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  minY?: number;
  destructible?: boolean;
  id?: number;
}

export interface JumpPad {
  x: number;
  z: number;
  radius: number;
  force: number;
  cooldown: number;
  mesh: THREE.Mesh;
}

export interface DashLane {
  x: number;
  z: number;
  halfX: number;
  halfZ: number;
  dirX: number;
  dirZ: number;
  boost: number;
  cooldown: number;
  mesh: THREE.Mesh;
}

export interface ElevatedPlatform {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  rampSide: 'north' | 'south' | 'east' | 'west';
  rampLen: number;
}

export interface DestructibleCrate {
  id: number;
  x: number;
  z: number;
  size: number;
  rotY: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  shape: 'crate' | 'barrel';
  drop: DestructibleDrop;
  colliderIndex: number;
  instanceIndex: number;
}

export interface DestructionEvent {
  x: number;
  z: number;
  drop: DestructibleDrop;
  explosive: boolean;
}

export interface MapConfig {
  id: MapId;
  seed: number;
  preset: VisualPreset;
}

interface Zone { minX: number; maxX: number; minZ: number; maxZ: number; }

// Arena geometry constants (shared by visuals, collision and ground lookup).
const PIT_R = 15.0;
const PIT_FLAT = 13.0;
const PIT_DEPTH = 1.5;
const COLONNADE_R = 20;
const SPAWN_Z = 16;

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), t | 1);
    r ^= r + Math.imul(r ^ (r >>> 7), r | 61);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function mapIdFor(preset: VisualPreset): MapId {
  if (preset === 'foundry') return 'orbital_foundry';
  if (preset === 'horror') return 'ash_catacombs';
  return 'sunken_ruins_v2';
}

export function resolveMapConfig(seed?: number | string, preset?: unknown): MapConfig {
  const n = typeof seed === 'number' ? seed : typeof seed === 'string' ? hashSeed(seed) : 1337;
  const theme = resolveTheme(preset);
  return { id: mapIdFor(theme), seed: n >>> 0, preset: theme };
}

/** Height of the sunken pit bowl (0 outside the rim, -PIT_DEPTH on the floor). */
function pitHeightAt(x: number, z: number): number {
  const r = Math.hypot(x, z);
  if (r >= PIT_R) return 0;
  if (r <= PIT_FLAT) return -PIT_DEPTH;
  const t = (r - PIT_FLAT) / (PIT_R - PIT_FLAT);
  return -PIT_DEPTH * (1 - t * t * (3 - 2 * t));
}

// ---------------------------------------------------------------- texture helpers
interface PbrOpts {
  color?: number;
  bump?: string;
  bumpScale?: number;
  rough?: number;
  roughMap?: string;
  metal?: number;
  emissive?: number;
  emissiveMap?: string;
  emissiveIntensity?: number;
  flat?: boolean;
  side?: THREE.Side;
  env?: number;
  transparent?: boolean;
  opacity?: number;
  vertexColors?: boolean;
  depthWrite?: boolean;
}

function pbr(mapName: string | null, o: PbrOpts = {}): THREE.MeshStandardMaterial {
  const params: THREE.MeshStandardMaterialParameters = {
    color: o.color ?? 0xffffff,
    roughness: o.rough ?? 0.88,
    metalness: o.metal ?? 0.04,
    envMapIntensity: o.env ?? 0.65,
  };
  if (mapName) params.map = tex(mapName);
  if (o.bump) { params.bumpMap = tex(o.bump); params.bumpScale = o.bumpScale ?? 0.5; }
  if (o.roughMap) params.roughnessMap = tex(o.roughMap);
  if (o.emissive !== undefined) {
    params.emissive = o.emissive;
    params.emissiveIntensity = o.emissiveIntensity ?? 1;
    if (o.emissiveMap) params.emissiveMap = tex(o.emissiveMap);
  }
  if (o.flat) params.flatShading = true;
  if (o.side !== undefined) params.side = o.side;
  if (o.transparent) { params.transparent = true; params.opacity = o.opacity ?? 1; }
  if (o.vertexColors) params.vertexColors = true;
  if (o.depthWrite === false) params.depthWrite = false;
  return new THREE.MeshStandardMaterial(params);
}

/**
 * Emissive accent material (lit base + strong emissive). Cached because identical
 * glow parameters recur across builders; pulse fixtures clone before animating.
 */
const glowCache = new Map<string, THREE.MeshStandardMaterial>();
function glowMat(color: number, intensity = 1.4, mapName: string | null = null): THREE.MeshStandardMaterial {
  const key = `${color}|${intensity}|${mapName ?? ''}`;
  const hit = glowCache.get(key);
  if (hit) return hit;
  const mat = pbr(mapName, { color: 0x202020, emissive: color, emissiveIntensity: intensity, rough: 0.4, metal: 0.25, env: 0.7 });
  glowCache.set(key, mat);
  return mat;
}

/** Concatenate pre-transformed geometries into one non-indexed position/normal/uv buffer. */
function mergeNonIndexedGeos(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let total = 0;
  for (const g of geos) total += (g.attributes.position as THREE.BufferAttribute | undefined)?.count ?? 0;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  let cursor = 0;
  for (const g of geos) {
    const p = g.attributes.position as THREE.BufferAttribute | undefined;
    if (!p) continue;
    pos.set(p.array as Float32Array, cursor * 3);
    const n = g.attributes.normal as THREE.BufferAttribute | undefined;
    if (n) nor.set(n.array as Float32Array, cursor * 3);
    const u = g.attributes.uv as THREE.BufferAttribute | undefined;
    if (u) uv.set(u.array as Float32Array, cursor * 2);
    cursor += p.count;
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  merged.computeBoundingSphere();
  merged.computeBoundingBox();
  return merged;
}

export type QualityLevel = 'high' | 'medium' | 'low';
const PIXEL_RATIO_CAPS: Record<QualityLevel, number> = { high: 1.5, medium: 1.0, low: 0.75 };
const MAX_WORLD_LIGHTS = 1;
const MAX_RIM_LIGHTS = 1;

/** Box geometry with UVs scaled to metres so textures never stretch on big shapes. */
function boxGeo(w: number, h: number, d: number, tile = 2.4): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const dims: Array<[number, number]> = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) {
    const su = dims[f][0] / tile, sv = dims[f][1] / tile;
    for (let k = 0; k < 4; k++) {
      const i = f * 4 + k;
      uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

/** Cylinder geometry with UVs scaled by circumference/height (metres). */
function cylGeo(rTop: number, rBot: number, h: number, seg = 12, tile = 2.4, open = false): THREE.CylinderGeometry {
  const geo = new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const circ = Math.PI * (rTop + rBot);
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (circ / tile), uv.getY(i) * (h / tile));
  uv.needsUpdate = true;
  return geo;
}

interface Look {
  wallMap: string; wallBump: string; wallTint: number; wallRough: number; wallMetal: number;
  pillarMap: string; pillarBump: string; pillarTint: number; pillarRough: number; pillarMetal: number;
  coverMap: string; coverBump: string; coverTint: number; coverRough: number;
  groundMap: string; groundBump: string; groundRoughMap: string | null; groundRough: number; groundMetal: number; groundUv: number;
  crateMap: string; crateBump: string; crateTint: number;
  accent: number; secondary: number; glowHot: number;
  env: number; flat: boolean;
}

const LOOK: Record<ThemeId, Look> = {
  desert: {
    wallMap: 'sandstone', wallBump: 'ashlar_bump', wallTint: 0xfff2dc, wallRough: 0.96, wallMetal: 0.02,
    pillarMap: 'sandstone', pillarBump: 'ashlar_bump', pillarTint: 0xf4e6d0, pillarRough: 0.95, pillarMetal: 0.02,
    coverMap: 'rock', coverBump: 'rock_bump', coverTint: 0xf0dcc0, coverRough: 0.98,
    groundMap: 'sand', groundBump: 'sand_bump', groundRoughMap: 'sand_rough', groundRough: 1.0, groundMetal: 0.02, groundUv: 6.5,
    crateMap: 'crateWood', crateBump: 'crateWood_bump', crateTint: 0xffffff,
    accent: 0xffb347, secondary: 0xff7a2a, glowHot: 0xffd27a, env: 0.7, flat: false,
  },
  foundry: {
    wallMap: 'metal_wall', wallBump: 'metal_wall_bump', wallTint: 0xe6f0fc, wallRough: 0.55, wallMetal: 0.6,
    pillarMap: 'metal', pillarBump: 'metal_bump', pillarTint: 0xd6e4f0, pillarRough: 0.5, pillarMetal: 0.65,
    coverMap: 'metal', coverBump: 'metal_bump', coverTint: 0xc2d4e2, coverRough: 0.5,
    groundMap: 'metal', groundBump: 'metal_bump', groundRoughMap: 'metal_rough', groundRough: 1.0, groundMetal: 0.5, groundUv: 5.5,
    crateMap: 'crateMetal', crateBump: 'crateMetal_bump', crateTint: 0xffffff,
    accent: 0x4fd6ff, secondary: 0xff8a3a, glowHot: 0x9fe8ff, env: 1.0, flat: true,
  },
  horror: {
    wallMap: 'stoneDark', wallBump: 'dark_bump', wallTint: 0xf2e8de, wallRough: 0.95, wallMetal: 0.03,
    pillarMap: 'stoneDark', pillarBump: 'dark_bump', pillarTint: 0xe8dccd, pillarRough: 0.95, pillarMetal: 0.03,
    coverMap: 'rock', coverBump: 'rock_bump', coverTint: 0xb0a090, coverRough: 0.98,
    groundMap: 'ash', groundBump: 'ash_bump', groundRoughMap: null, groundRough: 0.95, groundMetal: 0.02, groundUv: 6.5,
    crateMap: 'crateWood', crateBump: 'crateWood_bump', crateTint: 0x8c8680,
    accent: 0xff5a2a, secondary: 0xffa23a, glowHot: 0xff8a5a, env: 0.42, flat: true,
  },
};

export class World {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly colliders: CollisionBox[] = [];
  readonly rayTargets: THREE.Object3D[] = [];
  readonly jumpPads: JumpPad[] = [];
  readonly dashLanes: DashLane[] = [];
  readonly platforms: ElevatedPlatform[] = [];
  readonly crates: DestructibleCrate[] = [];
  readonly map: MapConfig;

  private mapGroup = new THREE.Group();
  private ambient!: THREE.AmbientLight;
  private hemi!: THREE.HemisphereLight;
  private sun!: THREE.DirectionalLight;
  private fill!: THREE.DirectionalLight;
  private readFill!: THREE.PointLight;
  private rimLights: THREE.PointLight[] = [];
  private worldLights: Array<{ light: THREE.PointLight; base: number; amp: number; speed: number; phase: number }> = [];
  private pulseMeshes: THREE.Mesh[] = [];
  private sky: THREE.Mesh | null = null;
  private dust: THREE.Points | null = null;
  private dustPos: Float32Array | null = null;
  private dustVel: Float32Array | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private padSpin = 0;
  private pulseTime = 0;
  private crateMesh: THREE.InstancedMesh | null = null;
  private barrelMesh: THREE.InstancedMesh | null = null;
  private dummy = new THREE.Object3D();
  private readonly baseFogColor = new THREE.Color();
  private readonly destructionEvents: DestructionEvent[] = [];
  private vignetteEl: HTMLDivElement | null = null;
  private bloomEl: HTMLDivElement | null = null;
  private grainEl: HTMLDivElement | null = null;
  private readability = true;
  private builtPreset: VisualPreset | null = null;
  private builtSeed = -1;
  private ownedTextures: THREE.Texture[] = [];
  private occupied: Array<{ x: number; z: number; r: number }> = [];
  private clearZones: Zone[] = [];
  private qualityLevel: QualityLevel = 'high';
  private fixedQuality: QualityLevel | null = null;
  private frameEma = 0;
  private slowTime = 0;

  constructor(canvas: HTMLCanvasElement, map: MapConfig = resolveMapConfig()) {
    this.map = map;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(THEMES[map.preset].background);

    this.camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 260);
    this.camera.position.set(0, 1.7, SPAWN_Z);

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // The map is static after batching, so the sun shadow map is rendered once and
    // refreshed only when the map rebuilds or an instanced crate is destroyed.
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;

    const qualityParam = new URLSearchParams(window.location.search).get('quality');
    if (qualityParam === 'high' || qualityParam === 'medium' || qualityParam === 'low') {
      this.fixedQuality = qualityParam;
    }

    this.buildLights();
    this.scene.add(this.mapGroup);
    this.ensureOverlays();
    this.applyPreset(map.preset);
    this.applyQualityLevel(this.fixedQuality ?? 'high');

    window.addEventListener('resize', () => this.onResize());
  }

  /** Rebuild the shared map/seed without recreating the WebGL context or scene managers. */
  loadMap(map: MapConfig): void {
    this.map.seed = map.seed >>> 0;
    this.map.preset = resolveTheme(map.preset);
    this.map.id = mapIdFor(this.map.preset);
    this.applyPreset(this.map.preset);
    this.applyReadability(this.readability);
  }

  private clearMap(): void {
    while (this.mapGroup.children.length > 0) {
      const obj = this.mapGroup.children[0];
      this.mapGroup.remove(obj);
      obj.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (mesh.isMesh || (child as THREE.Points).isPoints) {
          mesh.geometry?.dispose();
          const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else mat?.dispose();
        }
      });
    }
    for (const t of this.ownedTextures) t.dispose();
    this.ownedTextures.length = 0;
    for (const wl of this.worldLights) { this.scene.remove(wl.light); wl.light.dispose(); }
    this.worldLights = [];
    this.rimLights.forEach((l) => { this.scene.remove(l); l.dispose(); });
    this.rimLights = [];
    this.pulseMeshes = [];
    this.sky = null;
    this.dust = null;
    this.dustPos = null;
    this.dustVel = null;
    this.colliders.length = 0;
    this.rayTargets.length = 0;
    this.jumpPads.length = 0;
    this.dashLanes.length = 0;
    this.platforms.length = 0;
    this.crates.length = 0;
    this.destructionEvents.length = 0;
    this.occupied = [];
    this.clearZones = [];
    this.crateMesh = null;
    this.barrelMesh = null;
    for (const mat of glowCache.values()) mat.dispose();
    glowCache.clear();
  }

  private buildMap(): void {
    this.clearMap();
    this.builtPreset = this.map.preset;
    this.builtSeed = this.map.seed;
    this.buildArena();
  }

  private ensureOverlays(): void {
    this.vignetteEl = document.getElementById('fx-vignette') as HTMLDivElement | null;
    this.bloomEl = document.getElementById('fx-bloom') as HTMLDivElement | null;
    this.grainEl = document.getElementById('fx-grain') as HTMLDivElement | null;
  }

  private buildLights(): void {
    this.ambient = new THREE.AmbientLight(0xffe6b8, 0.62);
    this.scene.add(this.ambient);

    this.hemi = new THREE.HemisphereLight(0xcfe6ff, 0x8a6a44, 0.3);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xffd28a, 1.35);
    this.sun.position.set(42, 78, 26);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    const d = 62;
    this.sun.shadow.camera.left = -d;
    this.sun.shadow.camera.right = d;
    this.sun.shadow.camera.top = d;
    this.sun.shadow.camera.bottom = -d;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 190;
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.02;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    this.fill = new THREE.DirectionalLight(0x9fb4d8, 0.38);
    this.fill.position.set(-45, 34, -30);
    this.scene.add(this.fill);

    // Camera-following fill used by Readability Mode (R).
    this.readFill = new THREE.PointLight(0xdcecff, 0, 34, 1.6);
    this.readFill.position.set(0, 4, 16);
    this.scene.add(this.readFill);
  }

  applyPreset(preset: unknown): void {
    const theme = resolveTheme(preset);
    this.map.preset = theme;
    this.map.id = mapIdFor(theme);
    if (this.builtPreset !== theme || this.builtSeed !== this.map.seed) this.buildMap();

    const cfg = THEMES[theme];
    document.title = cfg.title;
    this.scene.background = new THREE.Color(cfg.background);
    this.scene.fog = cfg.fogType === 'exp2'
      ? new THREE.FogExp2(cfg.fogColor, cfg.fogDensity)
      : new THREE.Fog(cfg.fogColor, cfg.fogNear, cfg.fogFar);
    this.baseFogColor.copy(this.scene.fog.color);

    this.ambient.color.setHex(cfg.ambientColor);
    this.hemi.color.setHex(theme === 'desert' ? 0xcfe6ff : theme === 'foundry' ? 0x8fd0ff : 0x6c84ac);
    this.hemi.groundColor.setHex(theme === 'desert' ? 0xb08a58 : theme === 'foundry' ? 0x26323e : 0x281a14);
    this.sun.color.setHex(cfg.sunColor);
    this.sun.position.set(...cfg.sunPos);
    this.fill.color.setHex(cfg.fillColor);
    this.fill.intensity = cfg.fillIntensity;

    for (const l of this.rimLights) { this.scene.remove(l); l.dispose(); }
    this.rimLights = [];
    for (const r of cfg.rimLights.slice(0, MAX_RIM_LIGHTS)) {
      const light = new THREE.PointLight(r.color, r.intensity, r.distance, 2);
      light.position.set(...r.pos);
      light.userData.baseIntensity = r.intensity;
      light.userData.phase = this.rimLights.length * 1.7;
      this.rimLights.push(light);
      this.scene.add(light);
    }

    this.applyEnvironment(theme);
    this.applyReadability(this.readability);
  }

  /** Small procedural IBL environment built from the sky texture via PMREM. */
  private applyEnvironment(theme: ThemeId): void {
    try {
      const envScene = new THREE.Scene();
      const skyTex = skyTexture(theme).clone();
      skyTex.mapping = THREE.EquirectangularReflectionMapping;
      skyTex.needsUpdate = true;
      envScene.background = skyTex;

      const hot = new THREE.Mesh(
        new THREE.PlaneGeometry(46, 46),
        new THREE.MeshBasicMaterial({ color: theme === 'desert' ? 0xffe2b0 : theme === 'foundry' ? 0xa8e4ff : 0xff7a48 }),
      );
      hot.position.set(32, 46, -24);
      hot.lookAt(0, 0, 0);
      envScene.add(hot);
      const cool = new THREE.Mesh(
        new THREE.PlaneGeometry(60, 22),
        new THREE.MeshBasicMaterial({ color: theme === 'horror' ? 0x5a7ea8 : theme === 'foundry' ? 0xff8a3a : 0xffd9a8 }),
      );
      cool.position.set(-36, 16, 28);
      cool.lookAt(0, 0, 0);
      envScene.add(cool);

      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const rt = pmrem.fromScene(envScene, 0.045);
      pmrem.dispose();
      hot.geometry.dispose();
      (hot.material as THREE.Material).dispose();
      cool.geometry.dispose();
      (cool.material as THREE.Material).dispose();
      skyTex.dispose();

      this.envRT?.dispose();
      this.envRT = rt;
      this.scene.environment = rt.texture;
      this.scene.environmentIntensity = THEMES[theme].envIntensity;
    } catch (err) {
      console.warn('[world] environment map unavailable', err);
    }
  }

  setReadability(enabled: boolean): void {
    this.readability = enabled;
    this.applyReadability(enabled);
  }

  get readabilityOn(): boolean {
    return this.readability;
  }

  /** Readability Mode (R) lifts fog/exposure/ambient, boosts rim lights and player fill. */
  private applyReadability(enabled: boolean): void {
    const cfg = THEMES[this.map.preset];
    document.body.classList.toggle('readability-on', enabled);
    if (this.vignetteEl) this.vignetteEl.style.opacity = String(cfg.vignette * (enabled ? 0.82 : 1));
    if (this.bloomEl) this.bloomEl.style.opacity = String(cfg.bloom * (enabled ? 1.15 : 0.8));
    if (this.grainEl) this.grainEl.style.opacity = String(cfg.grain * (enabled ? 0.6 : 1));
    this.renderer.toneMappingExposure = enabled ? cfg.exposureReadable : cfg.exposure;
    this.ambient.intensity = enabled ? cfg.ambientIntensityReadable : cfg.ambientIntensity;
    this.sun.intensity = enabled ? cfg.sunIntensityReadable : cfg.sunIntensity;
    this.hemi.intensity = (enabled ? 0.34 : 0.22) * (this.map.preset === 'desert' ? 1.15 : 1);
    this.fill.intensity = cfg.fillIntensity * (enabled ? 1.3 : 1);
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.density = enabled ? cfg.fogDensityReadable : cfg.fogDensity;
    } else if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.copy(this.baseFogColor);
    }
    this.scene.environmentIntensity = cfg.envIntensity * (enabled ? 1.15 : 0.9);
    this.readFill.visible = enabled;
    this.readFill.intensity = enabled ? (this.map.preset === 'horror' ? 2.8 : 1.1) : 0;
    for (const l of this.rimLights) {
      const base = (l.userData.baseIntensity as number | undefined) ?? 1;
      l.intensity = base * (enabled ? 1.9 : 1.0);
    }
  }

  private tileClone(name: string, rx: number, ry: number): THREE.Texture {
    const t = tex(name).clone();
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx, ry);
    t.needsUpdate = true;
    this.ownedTextures.push(t);
    return t;
  }

  // ---------------------------------------------------------------- primitive helpers
  private addMesh(geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = this.mapGroup, cast = true, recv = true): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = cast;
    mesh.receiveShadow = recv;
    parent.add(mesh);
    return mesh;
  }

  private addBox(w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, tile = 2.4, ry = 0, parent: THREE.Object3D = this.mapGroup, cast = true): THREE.Mesh {
    const mesh = this.addMesh(boxGeo(w, h, d, tile), mat, x, y, z, parent, cast, true);
    mesh.rotation.y = ry;
    return mesh;
  }

  private addCyl(rTop: number, rBot: number, h: number, seg: number, mat: THREE.Material, x: number, y: number, z: number, tile = 2.4, parent: THREE.Object3D = this.mapGroup, cast = true): THREE.Mesh {
    return this.addMesh(cylGeo(rTop, rBot, h, seg, tile), mat, x, y, z, parent, cast, true);
  }

  private addTorus(R: number, tube: number, mat: THREE.Material, x: number, y: number, z: number, radial = 8, tubular = 48, parent: THREE.Object3D = this.mapGroup, cast = false): THREE.Mesh {
    return this.addMesh(new THREE.TorusGeometry(R, tube, radial, tubular), mat, x, y, z, parent, cast, false);
  }

  private addLight(color: number, intensity: number, distance: number, x: number, y: number, z: number, amp = 0.16, speed = 2.2): THREE.PointLight {
    const light = new THREE.PointLight(color, intensity, distance, 2);
    light.position.set(x, y, z);
    // Forward shading evaluates every PointLight per fragment. Only the most recent
    // registration (the central monument, built last) stays a real light; sconces and
    // beacons remain strong emissive fixtures, which reads the same at a fraction of cost.
    if (this.worldLights.length >= MAX_WORLD_LIGHTS) {
      const prev = this.worldLights.shift();
      if (prev) { this.scene.remove(prev.light); prev.light.dispose(); }
    }
    this.scene.add(light);
    this.worldLights.push({ light, base: intensity, amp, speed, phase: Math.random() * 6.28 });
    return light;
  }

  private addPulse(mesh: THREE.Mesh, base = 1.3, speed = 2.2): THREE.Mesh {
    // Pulsing animates material.emissiveIntensity, so each fixture gets its own clone
    // even when its base glow material is shared from the cache.
    const src = mesh.material;
    if (src && !Array.isArray(src) && (src as THREE.Material).isMaterial) {
      const clone = (src as THREE.MeshStandardMaterial).clone();
      clone.userData = {};
      mesh.material = clone;
    }
    mesh.userData.pulseBase = base;
    mesh.userData.pulseSpeed = speed;
    mesh.userData.pulsePhase = Math.random() * 6.28;
    this.pulseMeshes.push(mesh);
    return mesh;
  }

  private addCollider(minX: number, maxX: number, minZ: number, maxZ: number, height: number, destructible = false, id?: number, minY = 0): number {
    const idx = this.colliders.length;
    this.colliders.push({ minX, maxX, minZ, maxZ, height, minY, destructible, id });
    return idx;
  }

  private addZone(x: number, z: number, sx: number, sz: number): void {
    this.clearZones.push({ minX: x - sx / 2, maxX: x + sx / 2, minZ: z - sz / 2, maxZ: z + sz / 2 });
  }

  private isClear(x: number, z: number, r: number): boolean {
    if (Math.abs(x) > 51 - r || Math.abs(z) > 51 - r) return false;
    const d = Math.hypot(x, z);
    if (d < 17.2 + r) return false;
    if (Math.hypot(x, z - SPAWN_Z) < 4.2 + r) return false;
    for (const p of this.platforms) {
      if (x > p.minX - r - 1.4 && x < p.maxX + r + 1.4 && z > p.minZ - r - 1.4 && z < p.maxZ + r + 1.4) return false;
    }
    for (const l of this.dashLanes) {
      if (Math.abs(x - l.x) < l.halfX + r + 0.6 && Math.abs(z - l.z) < l.halfZ + r + 0.6) return false;
    }
    for (const zn of this.clearZones) {
      if (x > zn.minX - r && x < zn.maxX + r && z > zn.minZ - r && z < zn.maxZ + r) return false;
    }
    for (const o of this.occupied) {
      if (Math.hypot(x - o.x, z - o.z) < o.r + r) return false;
    }
    return true;
  }

  private findClear(rng: () => number, minR: number, maxR: number, r: number, attempts = 48): { x: number; z: number } | null {
    for (let i = 0; i < attempts; i++) {
      const a = rng() * Math.PI * 2;
      const rad = minR + rng() * (maxR - minR);
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;
      if (this.isClear(x, z, r)) return { x, z };
    }
    return null;
  }

  private buildArena(): void {
    const look = LOOK[this.map.preset];
    this.buildGround(look);
    this.buildSky(look);
    this.buildWalls(look);
    this.buildColonnade(look);
    this.buildCentralMonument(look);
    if (this.map.preset === 'foundry') this.buildFoundryLandmarks(look);
    else if (this.map.preset === 'horror') this.buildHorrorLandmarks(look);
    else this.buildDesertLandmarks(look);
    this.buildElevationAndDashLanes(look);
    this.buildPillarsAndCover(look);
    this.buildDestructibles(look);
    this.buildJumpPads(look);
    this.buildAtmosphere();
    this.batchStaticMap();
  }

  /**
   * Merge the static arena meshes by (material, shadow flags) into a handful of draw
   * calls. Live/animated objects (ground ray target, sky dome, dust, jump pads, dash
   * lanes, destructible instances, pulsing emissive fixtures) are kept separate.
   */
  private batchStaticMap(): void {
    this.mapGroup.updateMatrixWorld(true);
    const excluded = new Set<THREE.Object3D>();
    const excludeTree = (obj: THREE.Object3D | null | undefined): void => {
      if (!obj) return;
      obj.traverse((c) => excluded.add(c));
    };
    for (const t of this.rayTargets) excludeTree(t);
    excludeTree(this.sky);
    excludeTree(this.dust);
    for (const p of this.jumpPads) excludeTree(p.mesh);
    for (const l of this.dashLanes) excludeTree(l.mesh);
    excludeTree(this.crateMesh);
    excludeTree(this.barrelMesh);
    for (const m of this.pulseMeshes) excludeTree(m);

    interface Bucket { mat: THREE.Material; cast: boolean; recv: boolean; geos: THREE.BufferGeometry[]; sources: THREE.Mesh[]; }
    const buckets = new Map<string, Bucket>();
    const visit = (obj: THREE.Object3D): void => {
      for (const child of obj.children.slice()) {
        if (excluded.has(child)) continue;
        const mesh = child as THREE.Mesh;
        if (mesh.isMesh && !(child as THREE.InstancedMesh).isInstancedMesh && !Array.isArray(mesh.material) && mesh.visible) {
          const mat = mesh.material as THREE.Material;
          const key = `${mat.uuid}|${mesh.castShadow ? 1 : 0}|${mesh.receiveShadow ? 1 : 0}`;
          let bucket = buckets.get(key);
          if (!bucket) {
            bucket = { mat, cast: mesh.castShadow, recv: mesh.receiveShadow, geos: [], sources: [] };
            buckets.set(key, bucket);
          }
          const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
          g.applyMatrix4(mesh.matrixWorld);
          bucket.geos.push(g);
          bucket.sources.push(mesh);
        }
        visit(child);
      }
    };
    visit(this.mapGroup);

    for (const bucket of buckets.values()) {
      const merged = mergeNonIndexedGeos(bucket.geos);
      for (const g of bucket.geos) g.dispose();
      for (const mesh of bucket.sources) {
        mesh.parent?.remove(mesh);
        mesh.geometry.dispose();
      }
      const batch = new THREE.Mesh(merged, bucket.mat);
      batch.castShadow = bucket.cast;
      batch.receiveShadow = bucket.recv;
      batch.matrixAutoUpdate = false;
      this.mapGroup.add(batch);
    }

    // Drop now-empty transform groups left behind by the builders.
    const prune = (obj: THREE.Object3D): void => {
      for (let i = obj.children.length - 1; i >= 0; i--) {
        const child = obj.children[i];
        if (!(child as THREE.Mesh).isMesh && !(child as THREE.Points).isPoints && !(child as THREE.Light).isLight) {
          prune(child);
          if (child.children.length === 0) obj.remove(child);
        }
      }
    };
    prune(this.mapGroup);
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** Merge direct child meshes of a live prop (pad/lane) by material, keeping its animation. */
  private mergeChildMeshes(root: THREE.Mesh): void {
    const children = root.children.filter((c): c is THREE.Mesh => (c as THREE.Mesh).isMesh && !Array.isArray((c as THREE.Mesh).material));
    if (children.length === 0) return;
    const buckets = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[]; meshes: THREE.Mesh[] }>();
    for (const child of children) {
      const mat = child.material as THREE.Material;
      let bucket = buckets.get(mat.uuid);
      if (!bucket) { bucket = { mat, geos: [], meshes: [] }; buckets.set(mat.uuid, bucket); }
      child.updateMatrix();
      const g = child.geometry.index ? child.geometry.toNonIndexed() : child.geometry.clone();
      g.applyMatrix4(child.matrix);
      bucket.geos.push(g);
      bucket.meshes.push(child);
    }
    for (const bucket of buckets.values()) {
      const merged = mergeNonIndexedGeos(bucket.geos);
      for (const g of bucket.geos) g.dispose();
      for (const m of bucket.meshes) {
        root.remove(m);
        m.geometry.dispose();
      }
      const mesh = new THREE.Mesh(merged, bucket.mat);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      root.add(mesh);
    }
  }

  // ---------------------------------------------------------------- runtime API
  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Real-time pacing monitor (called from the main loop with the raw frame delta):
   * if the device sustains under ~38 fps, step quality down once per threshold.
   * Disabled when ?quality=high|medium|low pins a tier.
   */
  observeFrame(rawDt: number): void {
    if (this.fixedQuality) return;
    if (!(rawDt > 0.004) || rawDt > 0.25 || document.hidden) return;
    this.frameEma = this.frameEma === 0 ? rawDt : this.frameEma + (rawDt - this.frameEma) * 0.05;
    if (this.frameEma > 0.026) this.slowTime += rawDt;
    else this.slowTime = Math.max(0, this.slowTime - rawDt * 0.75);
    if (this.slowTime >= 2.4) {
      this.slowTime = 0;
      this.frameEma = 0.02;
      if (this.qualityLevel === 'high') this.applyQualityLevel('medium');
      else if (this.qualityLevel === 'medium') this.applyQualityLevel('low');
    }
  }

  get quality(): QualityLevel {
    return this.qualityLevel;
  }

  get qualityPinned(): boolean {
    return this.fixedQuality !== null;
  }

  /** Manually pin a render-quality tier (also disables auto-throttle). */
  setQuality(level: QualityLevel): void {
    this.fixedQuality = level;
    this.applyQualityLevel(level);
  }

  private applyQualityLevel(level: QualityLevel): void {
    this.qualityLevel = level;
    const cap = PIXEL_RATIO_CAPS[level];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cap));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    const shadows = level !== 'low';
    const shadowChanged = this.renderer.shadowMap.enabled !== shadows;
    this.renderer.shadowMap.enabled = shadows;
    this.sun.castShadow = shadows;
    if (shadowChanged) {
      this.scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) if (m) (m as THREE.Material).needsUpdate = true;
      });
    }
    if (shadows) this.renderer.shadowMap.needsUpdate = true;
    if (this.dust) this.dust.visible = level !== 'low';
    if (this.bloomEl) this.bloomEl.style.display = level === 'low' ? 'none' : '';
    if (this.grainEl) this.grainEl.style.display = level === 'low' ? 'none' : '';
    if (document.body) document.body.dataset.quality = level;
  }

  onResize(): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const cap = PIXEL_RATIO_CAPS[this.qualityLevel];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cap));
    this.renderer.setSize(w, h);
  }

  /** Walkable floor height: sunken pit bowl, raised ledges and their ramps. */
  groundHeightAt(x: number, z: number): number {
    let h = pitHeightAt(x, z);
    for (const p of this.platforms) {
      if (x >= p.minX && x <= p.maxX && z >= p.minZ && z <= p.maxZ) {
        if (p.height > h) h = p.height;
        continue;
      }
      const rh = rampHeightAt(p, x, z);
      if (rh > h) h = rh;
    }
    return h;
  }

  /** Bounded circle-vs-AABB resolution + hard "max-snap" arena bounds. */
  resolveCircle(pos: THREE.Vector3, radius: number): void {
    const r = Math.max(0.05, radius);
    const feetY = pos.y - PLAYER_EYE;
    for (let pass = 0; pass < 2; pass++) {
      for (const c of this.colliders) {
        if (c.height <= 0) continue;
        if (feetY >= c.height - 0.05) continue;
        if (pos.x + r <= c.minX || pos.x - r >= c.maxX || pos.z + r <= c.minZ || pos.z - r >= c.maxZ) continue;
        const nx = clamp(pos.x, c.minX, c.maxX);
        const nz = clamp(pos.z, c.minZ, c.maxZ);
        const dx = pos.x - nx;
        const dz = pos.z - nz;
        const d2 = dx * dx + dz * dz;
        if (d2 > 1e-9) {
          if (d2 >= r * r) continue;
          const d = Math.sqrt(d2);
          const push = r - d;
          pos.x += (dx / d) * push;
          pos.z += (dz / d) * push;
        } else {
          // Center is inside the box: exit through the nearest face.
          const left = pos.x - c.minX;
          const right = c.maxX - pos.x;
          const back = pos.z - c.minZ;
          const front = c.maxZ - pos.z;
          const m = Math.min(left, right, back, front);
          if (m === left) pos.x = c.minX - r;
          else if (m === right) pos.x = c.maxX + r;
          else if (m === back) pos.z = c.minZ - r;
          else pos.z = c.maxZ + r;
        }
      }
    }
    const bound = Math.max(1, PLAY_BOUND - r);
    pos.x = clamp(Number.isFinite(pos.x) ? pos.x : 0, -bound, bound);
    pos.z = clamp(Number.isFinite(pos.z) ? pos.z : 0, -bound, bound);
  }

  tryJumpPad(x: number, z: number, radius: number): number {
    for (const pad of this.jumpPads) {
      if (pad.cooldown > 0) continue;
      const dx = x - pad.x;
      const dz = z - pad.z;
      const rr = pad.radius + radius;
      if (dx * dx + dz * dz > rr * rr) continue;
      pad.cooldown = 1.1;
      return pad.force;
    }
    return 0;
  }

  tryDashLane(x: number, z: number, vx: number, vz: number): { x: number; z: number } | null {
    for (const lane of this.dashLanes) {
      if (lane.cooldown > 0) continue;
      if (Math.abs(x - lane.x) > lane.halfX || Math.abs(z - lane.z) > lane.halfZ) continue;
      // Only boosts movement that is not strongly opposing the lane direction.
      if (vx * lane.dirX + vz * lane.dirZ < -1.5) continue;
      lane.cooldown = 1.5;
      return { x: lane.dirX * lane.boost, z: lane.dirZ * lane.boost };
    }
    return null;
  }

  damageCrateAt(point: THREE.Vector3, damage: number): boolean {
    let best: DestructibleCrate | null = null;
    let bestD = Infinity;
    for (const c of this.crates) {
      if (!c.alive) continue;
      const top = crateTop(c);
      if (point.y < 0 || point.y > top + 0.35) continue;
      const rad = crateRadius(c) + 0.18;
      const d = Math.hypot(point.x - c.x, point.z - c.z);
      if (d <= rad && d < bestD) {
        bestD = d;
        best = c;
      }
    }
    if (!best) return false;
    return this.hitCrate(best, damage);
  }

  explodeCrates(pos: THREE.Vector3, radius: number, damage: number): void {
    for (const c of this.crates) {
      if (!c.alive) continue;
      if (pos.y > crateTop(c) + 1.4) continue;
      const d = Math.hypot(c.x - pos.x, c.z - pos.z);
      const rr = radius + crateRadius(c);
      if (d > rr) continue;
      const falloff = clamp(1 - d / (rr + 0.01), 0.35, 1);
      this.hitCrate(c, Math.max(30, damage) * falloff + 12);
    }
  }

  popDestructionEvents(): DestructionEvent[] {
    return this.destructionEvents.splice(0, this.destructionEvents.length);
  }

  resetDestructibles(): void {
    this.destructionEvents.length = 0;
    for (const c of this.crates) {
      c.alive = true;
      c.hp = c.maxHp;
      const col = this.colliders[c.colliderIndex];
      if (col) col.height = crateTop(c);
      this.writeCrateInstance(c);
    }
    if (this.crateMesh) this.crateMesh.instanceMatrix.needsUpdate = true;
    if (this.barrelMesh) this.barrelMesh.instanceMatrix.needsUpdate = true;
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** Frame animation: sconce flicker, emissive pulses, pad spin, lane charges, dust. */
  tick(dt: number): void {
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    this.pulseTime += step;
    const t = this.pulseTime;

    for (const m of this.pulseMeshes) {
      const mat = m.material as THREE.MeshStandardMaterial | undefined;
      if (!mat || !mat.emissive) continue;
      const base = (m.userData.pulseBase as number | undefined) ?? 1.2;
      const speed = (m.userData.pulseSpeed as number | undefined) ?? 2;
      const phase = (m.userData.pulsePhase as number | undefined) ?? 0;
      mat.emissiveIntensity = base * (0.72 + 0.28 * Math.sin(t * speed + phase));
    }

    const flick = this.map.preset === 'horror' ? 1 : 0.3;
    for (const wl of this.worldLights) {
      const w1 = Math.sin(t * wl.speed * 2.1 + wl.phase);
      const w2 = Math.sin(t * wl.speed * 5.3 + wl.phase * 1.7);
      const dip = flick > 0.5 && Math.sin(t * 13.7 + wl.phase * 3.3) > 0.9 ? 0.55 : 1;
      wl.light.intensity = wl.base * Math.max(0.2, 1 + (w1 * 0.65 + w2 * 0.35) * wl.amp * flick * 2.2) * dip;
    }
    for (const l of this.rimLights) {
      const base = (l.userData.baseIntensity as number | undefined) ?? 1;
      const phase = (l.userData.phase as number | undefined) ?? 0;
      l.intensity = base * (this.readability ? 1.9 : 1) * (0.93 + 0.07 * Math.sin(t * 1.7 + phase));
    }
    if (this.readFill.intensity > 0) {
      this.readFill.position.set(this.camera.position.x, this.camera.position.y + 0.8, this.camera.position.z);
    }

    this.padSpin += step * 1.5;
    for (const pad of this.jumpPads) {
      pad.cooldown = Math.max(0, pad.cooldown - step);
      pad.mesh.rotation.y = this.padSpin;
      const glow = pad.mesh.userData.glowMats as THREE.MeshStandardMaterial[] | undefined;
      if (glow) {
        const k = pad.cooldown > 0 ? 0.35 : 0.8 + 0.2 * Math.sin(t * 4 + pad.x);
        for (const gm of glow) gm.emissiveIntensity = ((gm.userData.baseEmissive as number | undefined) ?? 1.5) * k;
      }
    }
    for (const lane of this.dashLanes) {
      lane.cooldown = Math.max(0, lane.cooldown - step);
      const glow = lane.mesh.userData.glowMats as THREE.MeshStandardMaterial[] | undefined;
      if (glow) {
        const k = lane.cooldown > 0 ? 0.28 : 0.72 + 0.28 * Math.sin(t * 3.4 + lane.x * 0.3);
        for (const gm of glow) gm.emissiveIntensity = ((gm.userData.baseEmissive as number | undefined) ?? 1.4) * k;
      }
    }

    if (this.dust && this.dust.visible && this.dustPos && this.dustVel) {
      const pos = this.dustPos;
      const vel = this.dustVel;
      const count = pos.length / 3;
      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        pos[i3] += (vel[i3] + Math.sin(t * 0.6 + i) * 0.08) * step;
        pos[i3 + 1] += (vel[i3 + 1] + Math.sin(t * 0.9 + i * 1.7) * 0.12) * step;
        pos[i3 + 2] += (vel[i3 + 2] + Math.cos(t * 0.5 + i * 0.7) * 0.08) * step;
        if (pos[i3] > 54) pos[i3] = -54;
        else if (pos[i3] < -54) pos[i3] = 54;
        if (pos[i3 + 2] > 54) pos[i3 + 2] = -54;
        else if (pos[i3 + 2] < -54) pos[i3 + 2] = 54;
        if (pos[i3 + 1] > 9.5) pos[i3 + 1] = 0.25;
        else if (pos[i3 + 1] < 0.1) pos[i3 + 1] = 9;
      }
      (this.dust.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
    if (this.sky) this.sky.rotation.y += step * 0.0035;
  }

  // ---------------------------------------------------------------- ground + sky
  private buildGround(look: Look): void {
    const theme = this.map.preset;
    const seg = 112;
    const geo = new THREE.PlaneGeometry(ARENA_SIZE, ARENA_SIZE, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      let y = pitHeightAt(x, z);
      const r = Math.hypot(x, z);
      if (r > 17.5 && theme !== 'foundry') {
        // Gentle dune / ash undulation outside the pit and structure footprints.
        y += (Math.sin(x * 0.21 + 1.3) * Math.cos(z * 0.17 - 0.4) + Math.sin(x * 0.07 - z * 0.09)) * 0.055;
      }
      pos.setY(i, y);
      uv.setXY(i, x / look.groundUv, z / look.groundUv);
    }
    geo.computeVertexNormals();

    const groundMat = pbr(look.groundMap, {
      color: theme === 'foundry' ? 0x9fb0c2 : theme === 'horror' ? 0x9a8c7a : 0xfff2e0,
      bump: look.groundBump,
      bumpScale: theme === 'foundry' ? 0.55 : 0.8,
      roughMap: look.groundRoughMap ?? undefined,
      rough: theme === 'foundry' ? 0.9 : look.groundRough,
      metal: look.groundMetal,
      env: look.env,
    });
    const ground = this.addMesh(geo, groundMat, 0, 0, 0, this.mapGroup, false, true);
    ground.name = 'ground';
    this.rayTargets.push(ground);

    // Rim copings around the sunken pit.
    const trimMat = pbr(theme === 'foundry' ? 'metal' : theme === 'horror' ? 'stoneDark' : 'sandstone', {
      color: look.pillarTint, bump: look.pillarBump, bumpScale: 0.5,
      rough: look.pillarRough, metal: look.pillarMetal, env: look.env,
    });
    const rim = this.addTorus(PIT_R + 0.12, 0.34, trimMat, 0, 0.06, 0, 8, 84, this.mapGroup, false);
    rim.rotation.x = -Math.PI / 2;
    rim.scale.z = 0.7;
    rim.receiveShadow = true;

    // Pit floor centrepiece (flat inset visuals sitting on the bowl floor).
    const fy = -PIT_DEPTH;
    const accentGlow = glowMat(look.accent, theme === 'horror' ? 1.15 : 1.35);
    const ring = this.addTorus(8.7, 0.085, accentGlow, 0, fy + 0.05, 0, 6, 84, this.mapGroup, false);
    ring.rotation.x = -Math.PI / 2;
    this.addPulse(ring, theme === 'horror' ? 1.1 : 1.35, 1.8);
    if (theme === 'foundry') {
      const discMat = pbr('grating', { color: 0x8fa2b4, bump: 'grating_bump', bumpScale: 0.9, rough: 0.48, metal: 0.72, env: look.env });
      discMat.map = this.tileClone('grating', 7, 7);
      const discGeo = new THREE.CircleGeometry(8.95, 56);
      discGeo.rotateX(-Math.PI / 2);
      this.addMesh(discGeo, discMat, 0, fy + 0.025, 0, this.mapGroup, false, true);
      // Hazard spokes framing the central reactor.
      const spokeMat = pbr(null, { color: 0xffffff, rough: 0.55, metal: 0.35, env: look.env });
      spokeMat.map = this.tileClone('hazard', 6, 1);
      for (let i = 0; i < 4; i++) {
        const a = i * Math.PI / 2 + Math.PI / 4;
        const spoke = this.addBox(1.1, 0.035, 5.6, spokeMat, Math.cos(a) * 5.6, fy + 0.05, Math.sin(a) * 5.6, ARENA_SIZE, a);
        spoke.castShadow = false;
      }
    } else if (theme === 'horror') {
      const discMat = pbr('stoneDark', { color: 0x9a8b7c, bump: 'dark_bump', bumpScale: 0.8, rough: 0.95, env: look.env });
      discMat.map = this.tileClone('stoneDark', 8, 8);
      const discGeo = new THREE.CircleGeometry(8.95, 56);
      discGeo.rotateX(-Math.PI / 2);
      this.addMesh(discGeo, discMat, 0, fy + 0.025, 0, this.mapGroup, false, true);
      const sigilMat = glowMat(look.secondary, 0.95);
      for (let i = 0; i < 3; i++) {
        const bar = this.addBox(12.4, 0.03, 0.16, sigilMat, 0, fy + 0.06, 0, 4, i * Math.PI / 3);
        bar.castShadow = false;
      }
      const ring2 = this.addTorus(5.4, 0.06, sigilMat, 0, fy + 0.055, 0, 6, 64, this.mapGroup, false);
      ring2.rotation.x = -Math.PI / 2;
    } else {
      const discMat = pbr('sandstone', { color: 0xf2dfc2, bump: 'ashlar_bump', bumpScale: 0.5, rough: 0.95, env: look.env });
      discMat.map = this.tileClone('sandstone', 9, 9);
      const discGeo = new THREE.CircleGeometry(8.95, 56);
      discGeo.rotateX(-Math.PI / 2);
      this.addMesh(discGeo, discMat, 0, fy + 0.025, 0, this.mapGroup, false, true);
      // Sun-ray mosaic.
      const rayMat = glowMat(look.accent, 0.85);
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const ray = this.addBox(0.16, 0.028, 2.1, rayMat, Math.cos(a) * 6.0, fy + 0.055, Math.sin(a) * 6.0, 3, -a + Math.PI / 2);
        ray.castShadow = false;
      }
    }
  }

  private buildSky(_look: Look): void {
    const theme = this.map.preset;
    const mat = new THREE.MeshBasicMaterial({
      map: skyTexture(theme),
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
      color: 0xffffff,
    });
    mat.toneMapped = false;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(205, 48, 24), mat);
    dome.rotation.y = theme === 'desert' ? 0.55 : theme === 'foundry' ? 2.3 : 1.2;
    dome.renderOrder = -10;
    dome.frustumCulled = false;
    this.mapGroup.add(dome);
    this.sky = dome;
  }

  // ---------------------------------------------------------------- walls / sconces
  /** Emissive sconce fixture; optionally registers a flickering point light. */
  private addSconce(
    parent: THREE.Object3D, x: number, y: number, z: number, color: number, intensity: number,
    distance = 18, size = 0.3, light = true, amp = 0.3, speed = 1.4,
  ): THREE.Mesh {
    const theme = this.map.preset;
    const mat = glowMat(color, 2.3);
    let geo: THREE.BufferGeometry;
    if (theme === 'horror') geo = new THREE.ConeGeometry(size * 0.72, size * 2.3, 6);
    else if (theme === 'foundry') geo = new THREE.OctahedronGeometry(size * 0.95, 0);
    else geo = new THREE.IcosahedronGeometry(size * 0.9, 0);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    this.addPulse(mesh, 2.3 * (theme === 'horror' ? 1.2 : 1), theme === 'horror' ? 5.2 : 2.2);
    if (light && intensity > 0) {
      const wp = new THREE.Vector3(x, y, z);
      if (parent !== this.mapGroup) {
        parent.updateMatrixWorld(true);
        parent.localToWorld(wp);
      }
      this.addLight(color, intensity, distance, wp.x, wp.y, wp.z, amp, speed);
    }
    return mesh;
  }

  private buildWalls(look: Look): void {
    const theme = this.map.preset;
    const cfg = THEMES[theme];
    const H = WALL_HEIGHT;
    const T = WALL_THICK;
    const rng = mulberry32((this.map.seed ^ 0x3a11ce) >>> 0);

    const wallMat = pbr(look.wallMap, {
      color: look.wallTint, bump: look.wallBump, bumpScale: 0.7,
      rough: look.wallRough, metal: look.wallMetal, env: look.env,
    });
    const trimMat = pbr(look.pillarMap, {
      color: look.pillarTint, bump: look.pillarBump, bumpScale: 0.55,
      rough: look.pillarRough, metal: look.pillarMetal, env: look.env, flat: look.flat,
    });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xc8994a, metalness: 0.85, roughness: 0.32, envMapIntensity: 1.1 });
    const reliefMat = theme === 'foundry'
      ? pbr('metal', { color: 0x92a4b6, bump: 'metal_bump', bumpScale: 0.6, rough: 0.42, metal: 0.78, env: look.env })
      : pbr('relief', theme === 'horror'
        ? { color: 0xa79a8c, bump: 'relief_bump', bumpScale: 0.85, rough: 0.92, env: look.env, emissive: look.secondary, emissiveMap: 'relief_emissive', emissiveIntensity: 0.65 }
        : { color: 0xf2dfc4, bump: 'relief_bump', bumpScale: 0.85, rough: 0.92, env: look.env });
    const hazardMat = pbr(null, { color: 0xffffff, rough: 0.55, metal: 0.35, env: look.env });
    hazardMat.map = this.tileClone('hazard', 28, 1);
    const bracketMat = pbr('metal', { color: 0x3a3f46, rough: 0.5, metal: 0.75, env: 0.7 });
    const sconceColor = theme === 'desert' ? 0xffb65a : cfg.sconceColor;
    const sconceBase = theme === 'desert' ? 1.5 : cfg.sconceIntensity;

    const walls: Array<{ name: 'north' | 'south' | 'east' | 'west'; px: number; pz: number; ry: number }> = [
      { name: 'north', px: 0, pz: -WALL_INNER, ry: Math.PI },
      { name: 'south', px: 0, pz: WALL_INNER, ry: 0 },
      { name: 'west', px: -WALL_INNER, pz: 0, ry: -Math.PI / 2 },
      { name: 'east', px: WALL_INNER, pz: 0, ry: Math.PI / 2 },
    ];

    for (const w of walls) {
      const g = new THREE.Group();
      g.position.set(w.px, 0, w.pz);
      g.rotation.y = w.ry;
      this.mapGroup.add(g);

      // Body + base course + top cornice (local -Z faces the arena interior).
      this.addBox(ARENA_SIZE + 1.2, H, T, wallMat, 0, H / 2, T / 2, 2.6, 0, g);
      this.addBox(ARENA_SIZE + 1.2, 0.72, 0.42, trimMat, 0, 0.36, -0.21, 2.2, 0, g);
      this.addBox(ARENA_SIZE + 1.8, 0.5, T + 0.84, trimMat, 0, H + 0.22, T / 2 - 0.22, 2.2, 0, g);

      // Buttress pilasters every 8 m.
      for (let x = -48; x <= 48; x += 8) {
        this.addBox(1.5, H + 0.15, 0.45, trimMat, x, H / 2 + 0.05, -0.2, 2.2, 0, g);
        this.addBox(1.86, 0.32, 0.82, trimMat, x, H + 0.52, -0.3, 2.2, 0, g);
        this.addBox(1.78, 0.3, 0.7, trimMat, x, 0.15, -0.3, 2.2, 0, g);
      }

      // Bays between pilasters.
      for (let k = 0; k < 12; k++) {
        const bx = -44 + k * 8;
        if (theme === 'foundry') {
          this.addBox(5.0, 2.7, 0.14, reliefMat, bx, 3.65, -0.07, 1.8, 0, g);
          this.addBox(5.2, 0.1, 0.2, trimMat, bx, 5.05, -0.1, 2, 0, g);
          this.addBox(5.2, 0.1, 0.2, trimMat, bx, 2.25, -0.1, 2, 0, g);
          if (k % 2 === 0) {
            const strip = this.addBox(0.09, 2.25, 0.09, glowMat(look.accent, 1.25), bx, 3.65, -0.17, 1, 0, g, false);
            this.addPulse(strip, 1.25, 2.0);
          }
        } else if (k % 2 === 0) {
          this.addBox(4.5, 2.3, 0.14, reliefMat, bx, 3.55, -0.08, 1.4, 0, g);
        } else {
          this.addBox(4.3, 0.78, 0.12, trimMat, bx, 5.4, -0.07, 2.0, 0, g);
          this.addBox(4.3, 0.5, 0.1, trimMat, bx, 2.05, -0.06, 2.0, 0, g);
        }
      }

      if (theme === 'foundry') {
        // Hazard stripe band at walking height.
        this.addBox(ARENA_SIZE + 1.2, 0.82, 0.16, hazardMat, 0, 0.95, -0.09, ARENA_SIZE + 1.2, 0, g);
        // Top rail + beacon lights on every second pilaster.
        this.addBox(ARENA_SIZE + 1.2, 0.12, 0.14, trimMat, 0, H + 0.98, -0.25, 2.2, 0, g);
        for (let x = -40; x <= 48; x += 16) {
          this.addBox(0.1, 0.62, 0.1, trimMat, x, H + 0.68, -0.25, 1, 0, g);
          this.addSconce(g, x, H + 1.15, -0.25, look.accent, 0, 14, 0.2, false);
        }
        for (let x = -28; x <= 44; x += 16) {
          this.addBox(0.14, 2.2, 0.14, trimMat, x, H + 1.55, T / 2, 1, 0, g);
          this.addSconce(g, x, H + 2.78, T / 2, look.secondary, 0, 12, 0.17, false);
        }
      } else if (theme === 'desert') {
        // Gilded frieze, crenellations, warm fire bowls.
        this.addBox(ARENA_SIZE + 1.2, 0.11, 0.14, goldMat, 0, 6.28, -0.08, 2, 0, g);
        for (let k = 0; k < 13; k++) {
          const cx = -48 + k * 8;
          this.addBox(3.1, 1.05, T + 0.3, wallMat, cx, H + 1.0, T / 2, 2.6, 0, g);
          this.addBox(3.4, 0.22, T + 0.56, trimMat, cx, H + 1.6, T / 2, 2.2, 0, g);
        }
        for (const x of [-48, -24, 0, 24, 48]) {
          this.addBox(0.46, 0.16, 0.62, bracketMat, x, 4.02, -0.46, 1, 0, g);
          this.addCyl(0.3, 0.16, 0.3, 10, trimMat, x, 4.22, -0.74, 1.2, g);
          const lit = w.name === 'north' ? Math.abs(x) === 24 : (w.name === 'east' || w.name === 'west') && x === 0;
          this.addSconce(g, x, 4.62, -0.74, sconceColor, lit ? sconceBase : 0, 19, 0.24, lit, 0.32, 1.3);
        }
      } else {
        // Broken parapets, pointed arches, flickering candles.
        for (let k = 0; k < 12; k++) {
          const bx = -44 + k * 8;
          const hh = 0.45 + rng() * 1.15;
          this.addBox(3.0 + rng() * 0.7, hh, T + 0.24, wallMat, bx + (rng() - 0.5) * 0.5, H + 0.45 + hh / 2, T / 2, 2.6, 0, g);
        }
        for (const bx of [-36, -12, 12, 36]) {
          for (const s of [-1, 1]) {
            const rib = this.addBox(0.42, 4.1, 0.42, trimMat, bx + s * 0.92, 3.55, -0.26, 2.0, 0, g);
            rib.rotation.z = s * 0.38;
          }
          this.addBox(0.5, 0.5, 0.5, trimMat, bx, 5.42, -0.26, 1.5, 0, g);
        }
        for (const x of [-40, -16, 8, 32]) {
          this.addBox(0.4, 0.14, 0.54, bracketMat, x, 3.86, -0.42, 1, 0, g);
          this.addCyl(0.24, 0.15, 0.24, 8, bracketMat, x, 4.04, -0.66, 1.2, g);
          const lit = w.name === 'north' && Math.abs(x) === 16;
          this.addSconce(g, x, 4.44, -0.66, sconceColor, lit ? sconceBase : 0, 17, 0.26, lit, 0.55, 2.1);
        }
      }
    }

    // Wall colliders (inner faces at ±WALL_INNER).
    const wTop = H + 1.6;
    this.addCollider(-ARENA_HALF, ARENA_HALF, -WALL_INNER - T, -WALL_INNER, wTop);
    this.addCollider(-ARENA_HALF, ARENA_HALF, WALL_INNER, WALL_INNER + T, wTop);
    this.addCollider(-WALL_INNER - T, -WALL_INNER, -ARENA_HALF, ARENA_HALF, wTop);
    this.addCollider(WALL_INNER, WALL_INNER + T, -ARENA_HALF, ARENA_HALF, wTop);
  }

  private buildColonnade(look: Look): void {
    const theme = this.map.preset;
    const rng = mulberry32((this.map.seed ^ 0x51f15e) >>> 0);
    const shaftMat = pbr(look.pillarMap, {
      color: look.pillarTint, bump: look.pillarBump, bumpScale: 0.6,
      rough: look.pillarRough, metal: look.pillarMetal, env: look.env, flat: look.flat,
    });
    const trimMat = pbr(theme === 'foundry' ? 'metal' : 'sandstone', {
      color: look.pillarTint, bump: theme === 'foundry' ? 'metal_bump' : 'ashlar_bump', bumpScale: 0.5,
      rough: look.pillarRough, metal: look.pillarMetal, env: look.env,
    });
    const reliefMat = theme === 'foundry'
      ? pbr('metal', { color: 0x9fb4c6, bump: 'metal_bump', bumpScale: 0.6, rough: 0.38, metal: 0.8, env: look.env })
      : pbr('relief', theme === 'horror'
        ? { color: 0x9a8d80, bump: 'relief_bump', bumpScale: 0.8, rough: 0.9, env: look.env, emissive: look.secondary, emissiveMap: 'relief_emissive', emissiveIntensity: 0.8 }
        : { color: 0xf0dcc0, bump: 'relief_bump', bumpScale: 0.8, rough: 0.9, env: look.env });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xc8994a, metalness: 0.85, roughness: 0.34, envMapIntensity: 1.1 });
    const hazardMat = pbr('hazard', { color: 0xffffff, rough: 0.55, metal: 0.35, env: look.env });
    const cfg = THEMES[theme];
    const sconceColor = theme === 'desert' ? 0xffb65a : cfg.sconceColor;
    const sconceBase = theme === 'desert' ? 1.6 : cfg.sconceIntensity;

    for (let k = 0; k < 12; k++) {
      const a = Math.PI / 12 + k * (Math.PI / 6);
      const x = Math.cos(a) * COLONNADE_R;
      const z = Math.sin(a) * COLONNADE_R;
      const inX = -Math.cos(a);
      const inZ = -Math.sin(a);
      const broken = theme === 'horror' ? 0.72 + rng() * 0.36 : 1;
      const shaftH = 5.9 * broken;
      const baseTop = 0.95;
      const topY = baseTop + shaftH;

      // Plinth + shaft.
      this.addBox(2.35, 0.55, 2.35, trimMat, x, 0.275, z, 2.0);
      this.addBox(1.95, 0.4, 1.95, trimMat, x, 0.75, z, 2.0);
      this.addCyl(0.62, 0.76, shaftH, 14, shaftMat, x, baseTop + shaftH / 2, z, 2.2);

      let colTop = topY;
      if (theme === 'horror' && broken < 0.93) {
        this.addCyl(0.48, 0.72, 0.6, 6, trimMat, x, topY + 0.24, z, 2.0);
        colTop = topY + 0.56;
      } else {
        this.addCyl(0.8, 0.7, 0.26, 14, trimMat, x, topY + 0.13, z, 2.0);
        this.addBox(1.86, 0.46, 1.86, trimMat, x, topY + 0.48, z, 2.0);
        this.addBox(2.14, 0.3, 2.14, trimMat, x, topY + 0.86, z, 2.0);
        colTop = topY + 1.0;
      }

      const faceRy = Math.atan2(inX, inZ);
      if (theme === 'foundry') {
        // Hazard collar, vertical light strips, beacon.
        this.addCyl(0.86, 0.86, 0.5, 14, hazardMat, x, 1.35, z, 0.5);
        for (let j = 0; j < 4; j++) {
          const sa = Math.PI / 4 + j * Math.PI / 2;
          const strip = this.addBox(0.07, shaftH * 0.62, 0.07, glowMat(look.accent, 1.4), x + Math.cos(sa) * 0.66, baseTop + shaftH * 0.52, z + Math.sin(sa) * 0.66, 1, 0, this.mapGroup, false);
          this.addPulse(strip, 1.4, 2.0);
        }
        if (colTop > topY + 0.9) {
          const orb = this.addSconce(this.mapGroup, x, colTop + 0.34, z, look.accent, 0, 14, 0.22, false);
          void orb;
        }
      } else if (theme === 'desert') {
        // Relief plaques on four faces + gilded band + sun bowl.
        for (let j = 0; j < 4; j++) {
          const fa = j * Math.PI / 2;
          const dx = Math.sin(fa), dz = Math.cos(fa);
          this.addBox(0.98, 0.95, 0.1, reliefMat, x + dx * 0.66, baseTop + shaftH * 0.72, z + dz * 0.66, 1.2, fa);
        }
        this.addCyl(0.79, 0.81, 0.2, 14, goldMat, x, baseTop + shaftH * 0.32, z, 2.0);
        this.addBox(0.96, 0.9, 0.1, reliefMat, x + inX * 0.68, baseTop + shaftH * 0.55, z + inZ * 0.68, 1.2, faceRy);
        if (broken === 1 && k % 3 === 0) {
          this.addCyl(0.44, 0.2, 0.34, 10, trimMat, x, topY + 1.2, z, 1.6);
          this.addSconce(this.mapGroup, x, topY + 1.52, z, sconceColor, 0, 14, 0.26, false);
        }
      } else {
        this.addBox(0.92, 1.15, 0.1, reliefMat, x + inX * 0.68, baseTop + shaftH * 0.52, z + inZ * 0.68, 1.2, faceRy);
        this.addBox(0.62, 0.62, 0.1, reliefMat, x + inX * 0.72, baseTop + shaftH * 0.84, z + inZ * 0.72, 1.2, faceRy);
      }

      // Lantern sconces on two columns flanking the northern approach.
      if (k === 2 || k === 7) {
        const lx = x + inX * 1.02;
        const lz = z + inZ * 1.02;
        this.addBox(0.5, 0.16, 0.86, trimMat, x + inX * 0.86, 3.72, z + inZ * 0.86, 1.4, faceRy);
        this.addSconce(this.mapGroup, lx, 3.98, lz, sconceColor, sconceBase, 21, 0.3, true, theme === 'horror' ? 0.55 : 0.25, theme === 'horror' ? 2.0 : 1.2);
      }

      this.addCollider(x - 0.95, x + 0.95, z - 0.95, z + 0.95, colTop);
      this.addZone(x, z, 3.3, 3.3);
      this.occupied.push({ x, z, r: 2.0 });
    }
  }

  // ---------------------------------------------------------------- central monument
  private buildCentralMonument(look: Look): void {
    const theme = this.map.preset;
    const by = -PIT_DEPTH;
    const stone = pbr(theme === 'horror' ? 'stoneDark' : theme === 'foundry' ? 'metal' : 'sandstone', {
      color: look.pillarTint,
      bump: theme === 'horror' ? 'dark_bump' : theme === 'foundry' ? 'metal_bump' : 'ashlar_bump',
      bumpScale: 0.6, rough: look.pillarRough, metal: look.pillarMetal, env: look.env, flat: theme !== 'desert',
    });
    const warm = pbr(theme === 'horror' ? 'stoneDark' : theme === 'foundry' ? 'metal' : 'sandstone', {
      color: look.wallTint, bump: theme === 'foundry' ? 'metal_bump' : theme === 'horror' ? 'dark_bump' : 'ashlar_bump',
      bumpScale: 0.6, rough: look.wallRough, metal: look.wallMetal, env: look.env,
    });

    if (theme === 'desert') {
      const gold = new THREE.MeshStandardMaterial({ color: 0xc8994a, metalness: 0.85, roughness: 0.32, envMapIntensity: 1.1 });
      const relief = pbr('relief', { color: 0xf2dfc4, bump: 'relief_bump', bumpScale: 0.85, rough: 0.92, env: look.env });
      this.addCyl(3.5, 3.7, 0.32, 20, warm, 0, by + 0.16, 0, 2.2);
      this.addCyl(2.8, 3.0, 0.34, 18, stone, 0, by + 0.48, 0, 2.2);
      this.addCyl(2.15, 2.3, 0.34, 16, stone, 0, by + 0.81, 0, 2.2);
      const ob = this.addCyl(0.52, 0.92, 4.7, 4, stone, 0, by + 1.0 + 2.35, 0, 2.4);
      ob.rotation.y = Math.PI / 4;
      const cap = this.addCyl(0.06, 0.66, 1.05, 4, gold, 0, by + 1.0 + 4.7 + 0.5, 0, 1.8);
      cap.rotation.y = Math.PI / 4;
      for (let j = 0; j < 4; j++) {
        const a = j * Math.PI / 2;
        const dx = Math.sin(a), dz = Math.cos(a);
        this.addBox(0.82, 1.55, 0.26, relief, dx * 0.62, by + 3.35, dz * 0.62, 1.3, a);
        this.addBox(0.98, 0.16, 0.32, gold, dx * 0.62, by + 4.25, dz * 0.62, 1.4, a);
        this.addBox(0.98, 0.16, 0.32, gold, dx * 0.72, by + 2.5, dz * 0.72, 1.4, a);
      }
      const band = this.addCyl(0.7, 0.74, 0.14, 4, glowMat(0xffb347, 1.15), 0, by + 5.25, 0, 1.2);
      band.rotation.y = Math.PI / 4;
      this.addPulse(band, 1.15, 1.6);
      const orb = this.addMesh(new THREE.SphereGeometry(0.3, 14, 10), glowMat(0xffc56a, 1.6), 0, by + 6.62, 0, this.mapGroup, false, false);
      this.addPulse(orb, 1.6, 1.9);
      for (let j = 0; j < 4; j++) {
        const a = Math.PI / 4 + j * Math.PI / 2;
        const bx = Math.cos(a) * 2.55, bz = Math.sin(a) * 2.55;
        this.addCyl(0.36, 0.2, 0.42, 10, warm, bx, by + 1.14, bz, 1.4);
        this.addSconce(this.mapGroup, bx, by + 1.5, bz, 0xffb65a, 0, 12, 0.22, false);
      }
      this.addLight(0xffb65a, 1.7, 26, 0, by + 5.8, 0, 0.28, 1.2);
      this.addCollider(-1.15, 1.15, -1.15, 1.15, 5.9);
      this.addZone(0, 0, 8.5, 8.5);
    } else if (theme === 'foundry') {
      const steel = pbr('metal', { color: 0xa8bccc, bump: 'metal_bump', bumpScale: 0.6, rough: 0.4, metal: 0.85, env: look.env });
      const hazard = pbr('hazard', { color: 0xffffff, rough: 0.55, metal: 0.35, env: look.env });
      const cyan = glowMat(0x4fd6ff, 1.7);
      this.addCyl(3.9, 4.2, 0.36, 8, steel, 0, by + 0.18, 0, 2.4);
      this.addCyl(3.1, 3.4, 0.36, 8, stone, 0, by + 0.54, 0, 2.4);
      const hz = this.addTorus(3.5, 0.13, hazard, 0, by + 0.38, 0, 6, 40, this.mapGroup, false);
      hz.rotation.x = -Math.PI / 2;
      this.addCyl(2.0, 2.25, 1.15, 12, stone, 0, by + 1.3, 0, 2.4);
      this.addCyl(0.9, 1.15, 2.6, 10, steel, 0, by + 3.15, 0, 2.2);
      const core = this.addCyl(0.46, 0.5, 2.95, 12, glowMat(0x5ce6ff, 2.0), 0, by + 3.15, 0, 1.2);
      this.addPulse(core, 2.0, 2.6);
      for (const ry of [by + 2.0, by + 3.15, by + 4.3]) {
        const ring = this.addTorus(1.38, 0.13, steel, 0, ry, 0, 8, 28, this.mapGroup, false);
        ring.rotation.x = -Math.PI / 2;
      }
      const halo = this.addTorus(1.85, 0.06, cyan, 0, by + 2.65, 0, 6, 36, this.mapGroup, false);
      halo.rotation.x = -Math.PI / 2;
      this.addPulse(halo, 1.7, 3.0);
      const funnel = this.addCyl(0.5, 0.95, 0.8, 8, steel, 0, by + 4.95, 0, 2.0);
      funnel.rotation.y = Math.PI / 8;
      this.addCyl(0.08, 0.08, 1.7, 8, steel, 0, by + 6.1, 0, 1.2);
      this.addSconce(this.mapGroup, 0, by + 7.1, 0, 0xff8a3a, 0, 12, 0.24, false);
      for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
        this.addCyl(0.17, 0.17, 2.1, 10, steel, sx * 1.28, by + 1.9, sz * 1.28, 1.4);
        this.addTorus(0.2, 0.05, cyan, sx * 1.28, by + 2.4, sz * 1.28, 6, 16, this.mapGroup, false);
      }
      this.addLight(0x4fd6ff, 2.1, 28, 0, by + 3.4, 0, 0.1, 1.0);
      this.addCollider(-2.15, 2.15, -2.15, 2.15, 5.2);
      this.addZone(0, 0, 9, 9);
    } else {
      const relief = pbr('relief', { color: 0x9a8c80, bump: 'relief_bump', bumpScale: 0.85, rough: 0.92, env: look.env, emissive: look.secondary, emissiveMap: 'relief_emissive', emissiveIntensity: 0.7 });
      this.addCyl(3.6, 4.0, 0.42, 8, stone, 0, by + 0.21, 0, 2.4);
      this.addCyl(2.6, 2.95, 0.42, 8, stone, 0, by + 0.63, 0, 2.4);
      const bloodRing = this.addTorus(2.25, 0.085, glowMat(0xff3a1a, 0.95), 0, by + 0.88, 0, 6, 44, this.mapGroup, false);
      bloodRing.rotation.x = -Math.PI / 2;
      this.addPulse(bloodRing, 0.95, 1.5);
      this.addBox(3.0, 0.5, 1.55, warm, 0, by + 1.1, 0.1, 2.0);
      this.addBox(3.3, 0.16, 1.85, stone, 0, by + 1.42, 0.1, 2.0);
      // Three jagged shards forming the altar spire.
      const sh1 = this.addCyl(0.22, 0.95, 4.8, 5, stone, 0, by + 1.5 + 2.4, -0.35, 2.4);
      sh1.rotation.y = 0.35;
      const sh2 = this.addCyl(0.16, 0.56, 3.0, 5, stone, 0.95, by + 1.5 + 1.45, -0.2, 2.0);
      sh2.rotation.set(0.05, 0.8, -0.14);
      const sh3 = this.addCyl(0.16, 0.56, 2.7, 5, stone, -0.98, by + 1.5 + 1.3, -0.25, 2.0);
      sh3.rotation.set(-0.04, 0.2, 0.16);
      this.addBox(0.85, 2.5, 0.14, relief, 0, by + 3.55, 0.42, 1.3);
      const sigil = this.addBox(0.18, 2.2, 0.08, glowMat(0xff5a2a, 1.5), 0, by + 3.6, 0.52, 1, 0, this.mapGroup, false);
      this.addPulse(sigil, 1.5, 2.4);
      const eye = this.addSconce(this.mapGroup, 0, by + 5.35, 0.35, 0xff7a3a, 0, 14, 0.3, false);
      void eye;
      for (const sx of [-1.45, 1.45]) for (const sz of [-0.75, 0.95]) {
        this.addCyl(0.16, 0.12, 0.5, 8, stone, sx, by + 1.5, sz, 1.2);
        this.addSconce(this.mapGroup, sx, by + 1.88, sz, 0xffa24a, 0, 10, 0.17, false);
      }
      this.addLight(0xff5a2a, 2.4, 28, 0, by + 3.7, 1.3, 0.55, 1.9);
      this.addCollider(-1.65, 1.65, -1.65, 1.65, 6.2);
      this.addZone(0, 0, 9, 9);
    }
  }

  // ---------------------------------------------------------------- Act I: desert ruins
  private buildDesertLandmarks(look: Look): void {
    const rng = mulberry32((this.map.seed ^ 0x51a7d0) >>> 0);
    const stone = pbr('sandstone', { color: 0xf1dfc4, bump: 'ashlar_bump', bumpScale: 0.6, rough: 0.94, env: look.env });
    const warm = pbr('sandstone', { color: 0xd9b98c, bump: 'ashlar_bump', bumpScale: 0.6, rough: 0.95, env: look.env });
    const gold = new THREE.MeshStandardMaterial({ color: 0xc8994a, metalness: 0.85, roughness: 0.32, envMapIntensity: 1.1 });
    const relief = pbr('relief', { color: 0xf2dfc4, bump: 'relief_bump', bumpScale: 0.85, rough: 0.92, env: look.env });
    const sunGlow = glowMat(0xffb347, 1.15);

    // 1. Broken sun gate on the northern wall (backdrop behind the overwatch ledge).
    const gateZ = -50.4;
    for (const sx of [-1, 1]) {
      const px = sx * 7.8;
      this.addBox(3.0, 0.9, 3.0, warm, px, 0.45, gateZ, 2.0);
      this.addBox(2.4, 8.2, 2.4, stone, px, 4.0, gateZ, 2.2);
      this.addBox(2.9, 0.5, 2.9, warm, px, 8.38, gateZ, 2.0);
      this.addBox(2.7, 0.4, 2.7, gold, px, 8.8, gateZ, 2.0);
      this.addBox(1.35, 3.1, 0.34, relief, px, 4.35, gateZ + 1.12, 1.2);
      this.addBox(1.7, 0.4, 0.36, gold, px, 2.3, gateZ + 1.14, 1.6);
      this.addCollider(px - 1.2, px + 1.2, gateZ - 1.2, gateZ + 1.2, 9.0);
      this.addZone(px, gateZ, 4.4, 4.4);
      this.occupied.push({ x: px, z: gateZ, r: 2.6 });
    }
    this.addBox(8.2, 1.25, 2.5, stone, -6.0, 9.65, gateZ, 2.2);
    this.addBox(8.2, 1.25, 2.5, stone, 6.0, 9.65, gateZ, 2.2);
    this.addBox(8.6, 0.3, 2.8, gold, -6.0, 10.42, gateZ, 2.0);
    this.addBox(8.6, 0.3, 2.8, gold, 6.0, 10.42, gateZ, 2.0);
    const sunDisc = this.addMesh(new THREE.SphereGeometry(0.78, 16, 12), sunGlow, 0, 9.6, gateZ + 0.3, this.mapGroup, false, false);
    this.addPulse(sunDisc, 1.15, 1.5);
    const sunHalo = this.addTorus(1.35, 0.07, gold, 0, 9.6, gateZ + 0.3, 6, 36, this.mapGroup, false);
    void sunHalo;

    // 2. Corner sun obelisks.
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const x = sx * 37, z = sz * 37;
      this.addBox(3.8, 0.8, 3.8, warm, x, 0.4, z, 2.0);
      this.addBox(3.0, 0.6, 3.0, warm, x, 1.1, z, 2.0);
      this.addBox(2.6, 0.35, 2.6, gold, x, 1.57, z, 2.0);
      const shaft = this.addCyl(0.56, 1.02, 7.4, 4, stone, x, 1.75 + 3.7, z, 2.4);
      shaft.rotation.y = Math.PI / 4;
      const tip = this.addCyl(0.05, 0.66, 1.15, 4, gold, x, 1.75 + 7.4 + 0.56, z, 1.8);
      tip.rotation.y = Math.PI / 4;
      const band = this.addCyl(0.68, 0.74, 0.16, 4, glowMat(0xffb347, 1.05), x, 7.1, z, 1.4);
      band.rotation.y = Math.PI / 4;
      this.addPulse(band, 1.05, 1.6);
      const ry = Math.atan2(-x, -z);
      this.addBox(1.0, 1.9, 0.34, relief, x + Math.sin(ry) * 0.68, 5.2, z + Math.cos(ry) * 0.68, 1.3, ry);
      this.addCollider(x - 1.5, x + 1.5, z - 1.5, z + 1.5, 10.6);
      this.addZone(x, z, 5.2, 5.2);
      this.occupied.push({ x, z, r: 3.0 });
    }

    // 3. Fallen column clusters.
    const rubble: Array<[number, number, number]> = [[27, 25, 0.5], [-24, -30, -0.3], [28, -25, 1.9]];
    for (const [rx, rz, ra] of rubble) {
      const g = new THREE.Group();
      g.position.set(rx, 0, rz);
      g.rotation.y = ra;
      this.mapGroup.add(g);
      for (let i = 0; i < 3; i++) {
        const off = (i - 1) * 2.25;
        const drum = this.addCyl(0.68, 0.68, 2.05, 12, i === 1 ? warm : stone, off, 0.66, i === 1 ? 0.5 : 0, 2.0, g);
        drum.rotation.set(0, i * 0.35, Math.PI / 2);
      }
      this.addCyl(0.82, 0.88, 0.42, 12, warm, -2.2, 0.4, 1.5, 2.0, g);
      this.addCollider(rx - 2.7, rx + 2.7, rz - 2.7, rz + 2.7, 1.3);
      this.addZone(rx, rz, 6.2, 6.2);
      this.occupied.push({ x: rx, z: rz, r: 2.4 });
    }

    // 4. Scattered sandstone boulders (decorative).
    const boulderMat = pbr('rock', { color: 0xd9bd92, bump: 'rock_bump', bumpScale: 0.8, rough: 0.97, env: 0.4, flat: true });
    for (let i = 0; i < 12; i++) {
      const a = rng() * Math.PI * 2;
      const rad = 41 + rng() * 8;
      const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      const r = 0.6 + rng() * 1.1;
      const rock = this.addMesh(new THREE.DodecahedronGeometry(r, 0), boulderMat, x, r * 0.45, z, this.mapGroup, true, true);
      rock.scale.set(1, 0.72, 1);
      rock.rotation.set(rng() * 0.6, rng() * 6, rng() * 0.6);
    }

    // 5. Distant mesa silhouettes beyond the arena walls.
    const mesaMat = pbr('rock', { color: 0xb58c60, rough: 1, metal: 0, env: 0.35, flat: true });
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + 0.3 + rng() * 0.3;
      const rad = 76 + rng() * 16;
      const r = 9 + rng() * 9, h = 17 + rng() * 11;
      const mesa = this.addMesh(new THREE.CylinderGeometry(r * 0.52, r, h, 6, 1), mesaMat, Math.cos(a) * rad, h / 2 - 1, Math.sin(a) * rad, this.mapGroup, false, false);
      mesa.rotation.y = rng() * 1.2;
    }
  }

  // ---------------------------------------------------------------- Act II: foundry
  /** Overhead gantry deck with railings, hazard kick-plates and glow strips. */
  private addCatwalk(cx: number, cy: number, cz: number, length: number, width: number, alongX: boolean): THREE.Group {
    const steel = pbr('metal', { color: 0x7f93a8, bump: 'metal_bump', bumpScale: 0.55, rough: 0.44, metal: 0.8, env: 0.8 });
    const deck = pbr('grating', { color: 0x8c9cac, bump: 'grating_bump', bumpScale: 0.8, rough: 0.5, metal: 0.75, env: 0.8 });
    const hazard = pbr(null, { color: 0xffffff, rough: 0.55, metal: 0.35, env: 0.8 });
    hazard.map = this.tileClone('hazard', Math.max(2, Math.round(length / 9)), 1);
    const glow = glowMat(0x4fd6ff, 1.3);
    const g = new THREE.Group();
    g.position.set(cx, cy, cz);
    if (!alongX) g.rotation.y = Math.PI / 2;
    this.mapGroup.add(g);
    const L = length, W = width;
    this.addBox(L, 0.24, W, deck, 0, 0, 0, 2.2, 0, g);
    for (const s of [-1, 1]) {
      this.addBox(L, 0.1, 0.1, steel, 0, 1.08, s * (W / 2 - 0.08), 2, 0, g);
      this.addBox(L, 0.08, 0.08, steel, 0, 0.56, s * (W / 2 - 0.08), 2, 0, g);
      this.addBox(L, 0.26, 0.07, steel, 0, 0.16, s * (W / 2 - 0.02), 2, 0, g);
      for (let x = -L / 2 + 1; x <= L / 2 - 1; x += 4) {
        this.addBox(0.09, 1.08, 0.09, steel, x, 0.56, s * (W / 2 - 0.08), 1, 0, g);
      }
      const strip = this.addBox(L - 4, 0.07, 0.06, glow, 0, -0.16, s * (W / 2 + 0.02), 1, 0, g, false);
      this.addPulse(strip, 1.3, 1.6);
      this.addBox(L, 0.2, 0.05, hazard, 0, 0.36, s * (W / 2 + 0.04), Math.max(4, L / 8), 0, g);
    }
    for (let x = -L / 2 + 2; x <= L / 2 - 2; x += 6) {
      this.addBox(0.18, 0.3, W + 0.3, steel, x, -0.26, 0, 2, 0, g);
    }
    return g;
  }

  private buildFoundryLandmarks(look: Look): void {
    const rng = mulberry32((this.map.seed ^ 0x77aa11) >>> 0);
    const steel = pbr('metal', { color: 0x7f93a8, bump: 'metal_bump', bumpScale: 0.6, rough: 0.42, metal: 0.82, env: look.env });
    const darkSteel = pbr('metal_wall', { color: 0x5b6a7a, bump: 'metal_wall_bump', bumpScale: 0.6, rough: 0.55, metal: 0.7, env: look.env });
    const hazard = pbr(null, { color: 0xffffff, rough: 0.55, metal: 0.35, env: look.env });
    hazard.map = this.tileClone('hazard', 12, 1);
    const cyan = look.accent;
    const orange = look.secondary;

    // 1. Overhead gantries (one across the north, two flanking catwalks).
    this.addCatwalk(0, 9.6, -30, 104, 2.6, true);
    this.addCatwalk(-39, 8.8, 0, 104, 2.4, false);
    this.addCatwalk(39, 8.8, 0, 104, 2.4, false);
    const legs: Array<[number, number, number]> = [
      [-48, -30, 9.6], [48, -30, 9.6],
      [-39, 20, 8.8], [-39, -20, 8.8], [39, 20, 8.8], [39, -20, 8.8],
    ];
    for (const [lx, lz, lh] of legs) {
      this.addBox(0.55, lh, 0.55, steel, lx, lh / 2, lz, 2);
      this.addBox(1.15, 0.45, 1.15, darkSteel, lx, 0.225, lz, 2);
      this.addBox(0.09, 0.09, 0.09, steel, lx, lh - 0.6, lz, 1, 0, this.mapGroup, false);
      const strip = this.addBox(0.07, lh * 0.5, 0.07, glowMat(cyan, 1.2), lx, lh * 0.45, lz + 0.31, 1, 0, this.mapGroup, false);
      this.addPulse(strip, 1.2, 1.8);
      this.addCollider(lx - 0.5, lx + 0.5, lz - 0.5, lz + 0.5, lh);
      this.addZone(lx, lz, 2.4, 2.4);
      this.occupied.push({ x: lx, z: lz, r: 1.2 });
    }

    // 2. Coolant conduits hugging the perimeter walls.
    const pipeMat = pbr('metal', { color: 0x8fa6ba, bump: 'metal_bump', bumpScale: 0.5, rough: 0.4, metal: 0.82, env: look.env });
    const pipeGlow = glowMat(cyan, 1.4);
    const pipeDefs: Array<{ x: number; z: number; alongX: boolean }> = [
      { x: 0, z: -51.2, alongX: true }, { x: 0, z: 51.2, alongX: true },
      { x: -51.2, z: 0, alongX: false }, { x: 51.2, z: 0, alongX: false },
    ];
    for (const pd of pipeDefs) {
      const pipe = this.addCyl(0.42, 0.42, 101, 14, pipeMat, pd.x, 0.8, pd.z, 2.4);
      if (pd.alongX) pipe.rotation.z = Math.PI / 2;
      else pipe.rotation.x = Math.PI / 2;
      for (let s = -36; s <= 36; s += 12) {
        const px = pd.alongX ? pd.x + s : pd.x;
        const pz = pd.alongX ? pd.z : pd.z + s;
        const collar = this.addTorus(0.5, 0.11, steel, px, 0.8, pz, 8, 18, this.mapGroup, false);
        if (pd.alongX) collar.rotation.y = Math.PI / 2;
      }
      for (const s of [-24, 24]) {
        const px = pd.alongX ? pd.x + s : pd.x;
        const pz = pd.alongX ? pd.z : pd.z + s;
        const ring = this.addTorus(0.46, 0.055, pipeGlow, px, 0.8, pz, 6, 20, this.mapGroup, false);
        if (pd.alongX) ring.rotation.y = Math.PI / 2;
        this.addPulse(ring, 1.4, 2.2);
      }
      if (pd.alongX) this.addCollider(-52, 52, pd.z - 0.62, pd.z + 0.62, 1.42);
      else this.addCollider(pd.x - 0.62, pd.x + 0.62, -52, 52, 1.42);
    }

    // 3. Corner reactor silos.
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const x = sx * 44.5, z = sz * 44.5;
      this.addBox(6.0, 0.8, 6.0, darkSteel, x, 0.4, z, 2.2);
      this.addCyl(2.45, 2.65, 8.6, 18, steel, x, 5.1, z, 2.4);
      const dome = this.addMesh(new THREE.SphereGeometry(2.45, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), steel, x, 9.4, z, this.mapGroup, true, true);
      void dome;
      const hz = this.addTorus(2.68, 0.3, hazard, x, 1.7, z, 8, 30, this.mapGroup, false);
      hz.rotation.x = Math.PI / 2;
      for (const ry of [3.7, 6.2]) {
        const band = this.addTorus(2.57, 0.085, pipeGlow, x, ry, z, 6, 30, this.mapGroup, false);
        band.rotation.x = Math.PI / 2;
        this.addPulse(band, 1.45, 1.8);
      }
      this.addBox(0.14, 2.1, 0.14, steel, x, 12.3, z, 1);
      this.addSconce(this.mapGroup, x, 13.5, z, orange, 0, 12, 0.24, false);
      this.addCollider(x - 2.75, x + 2.75, z - 2.75, z + 2.75, 11.8);
      this.addZone(x, z, 7.2, 7.2);
      this.occupied.push({ x, z, r: 3.8 });
    }

    // 4. Distant orbital towers visible above the walls.
    const farMat = pbr('metal_wall', { color: 0x384656, bump: 'metal_wall_bump', bumpScale: 0.5, rough: 0.62, metal: 0.55, env: 0.5 });
    const farA = glowMat(cyan, 1.15);
    const farB = glowMat(orange, 1.25);
    const angles = [-118, -74, -36, 18, 62, 108, 152, 204];
    angles.forEach((deg, i) => {
      const a = deg * Math.PI / 180;
      const rad = 76 + rng() * 16;
      const w = 8 + rng() * 7, d = 8 + rng() * 7, h = 18 + rng() * 16;
      const bx = Math.cos(a) * rad, bz = Math.sin(a) * rad;
      this.addBox(w, h, d, farMat, bx, h / 2 - 0.5, bz, 3.0, 0, this.mapGroup, false);
      const lightMat = i % 2 === 0 ? farA : farB;
      for (let j = 0; j < 3; j++) {
        const wy = 5 + rng() * (h - 9);
        this.addBox(w * 0.92, 0.32, d + 0.24, lightMat, bx, wy, bz, 1, 0, this.mapGroup, false);
        this.addBox(w + 0.24, 0.32, d * 0.92, lightMat, bx, wy, bz, 1, 0, this.mapGroup, false);
      }
      this.addBox(w * 0.3, 5 + rng() * 4, d * 0.3, farMat, bx, h + 2.0, bz, 2.5, 0, this.mapGroup, false);
    });
  }

  // ---------------------------------------------------------------- Act III: catacombs
  private buildHorrorLandmarks(look: Look): void {
    const rng = mulberry32((this.map.seed ^ 0x0b0e1a) >>> 0);
    const dark = pbr('stoneDark', { color: 0x8d8074, bump: 'dark_bump', bumpScale: 0.95, rough: 0.96, metal: 0.02, env: look.env, flat: true });
    const darker = pbr('stoneDark', { color: 0x6c6056, bump: 'dark_bump', bumpScale: 0.9, rough: 0.97, metal: 0.02, env: look.env, flat: true });
    const bark = pbr('rock', { color: 0x4a3d35, bump: 'rock_bump', bumpScale: 0.6, rough: 0.96, metal: 0.0, env: 0.3 });
    const boneMat = new THREE.MeshStandardMaterial({ color: 0xbdb1a0, roughness: 0.88, metalness: 0.02, envMapIntensity: 0.3 });
    const relief = pbr('relief', { color: 0x9a8c80, bump: 'relief_bump', bumpScale: 0.85, rough: 0.92, env: look.env, emissive: look.secondary, emissiveMap: 'relief_emissive', emissiveIntensity: 0.7 });
    const ember = 0xff5a2a;

    // 1. Standing monoliths ringing the outer lanes (with flickering sconces on the north pair).
    const monoPos: Array<[number, number]> = [
      [20, -34], [-20, -34], [33, -19], [-33, -19], [33, 28], [-33, 28], [14, 42], [-14, 42],
    ];
    monoPos.forEach(([mx, mz], i) => {
      const g = new THREE.Group();
      g.position.set(mx, 0, mz);
      g.rotation.y = Math.atan2(-mx, -mz);
      this.mapGroup.add(g);
      const w = 2.3 + rng() * 0.6, t = 1.1 + rng() * 0.3, h = 6.4 + rng() * 2.8;
      this.addBox(w + 0.9, 0.6, t + 0.9, darker, 0, 0.3, 0, 2.0, 0, g);
      this.addBox(w + 0.3, 0.5, t + 0.3, dark, 0, 0.8, 0, 2.0, 0, g);
      const tilt = (rng() - 0.5) * 0.1;
      const shaft = this.addBox(w, h, t, dark, 0, 1.05 + h / 2, 0, 2.2, 0, g);
      shaft.rotation.z = tilt;
      const cap = this.addCyl(0.08, w * 0.62, 1.6, 4, dark, -Math.sin(tilt) * (h / 2), 1.05 + h + 0.72, 0, 2.0, g);
      cap.rotation.y = Math.PI / 4;
      const rune = this.addBox(0.2, h * 0.5, 0.08, glowMat(look.secondary, 1.15), 0, 1.05 + h * 0.55, t / 2 + 0.03, 1, 0, g, false);
      this.addPulse(rune, 1.15, 1.8);
      this.addBox(1.0, 0.95, 0.1, relief, 0, 1.05 + h * 0.24, t / 2 + 0.04, 1.3, 0, g);
      if (i < 2) {
        this.addBox(0.18, 0.18, 0.62, darker, 0, 1.88, t / 2 + 0.42, 1, 0, g);
        this.addSconce(g, 0, 2.14, t / 2 + 0.76, ember, 2.0, 17, 0.26, true, 0.55, 1.9);
      }
      const half = Math.max(w, t) * 0.5 + 0.45;
      this.addCollider(mx - half, mx + half, mz - half, mz + half, 1.05 + h + 1.4);
      this.addZone(mx, mz, half * 2 + 2.2, half * 2 + 2.2);
      this.occupied.push({ x: mx, z: mz, r: half + 0.6 });
      for (let b = 0; b < 4; b++) {
        this.addMesh(new THREE.SphereGeometry(0.11 + rng() * 0.1, 7, 6), boneMat, mx + (rng() - 0.5) * 3.0, 0.12, mz + (rng() - 0.5) * 3.0, this.mapGroup, false, true);
      }
    });

    // 2. Gnarled dead trees.
    const treePos: Array<[number, number]> = [[40, 24], [-40, 24], [42, -25], [-42, -25], [27, 44], [-27, 44]];
    for (const [tx, tz] of treePos) {
      const g = new THREE.Group();
      g.position.set(tx, 0, tz);
      g.rotation.y = rng() * Math.PI * 2;
      this.mapGroup.add(g);
      const trunk = this.addCyl(0.16, 0.42, 3.6, 6, bark, 0, 1.8, 0, 1.6, g);
      trunk.rotation.z = (rng() - 0.5) * 0.24;
      for (let b = 0; b < 5; b++) {
        const a = (b / 5) * Math.PI * 2 + rng() * 0.6;
        const by = 1.85 + b * 0.34;
        const bl = 1.6 + rng() * 1.3;
        const br = this.addCyl(0.045, 0.13, bl, 5, bark, Math.cos(a) * bl * 0.36, by + bl * 0.22, Math.sin(a) * bl * 0.36, 1.2, g);
        br.rotation.set(Math.sin(a) * 0.95, 0, -Math.cos(a) * 0.95);
        const tw = this.addCyl(0.02, 0.06, bl * 0.6, 4, bark, Math.cos(a) * bl * 0.78 + Math.cos(a + 1.2) * 0.3, by + bl * 0.52, Math.sin(a) * bl * 0.78 + Math.sin(a + 1.2) * 0.3, 1.0, g);
        tw.rotation.set(Math.sin(a + 1.2) * 1.1, 0, -Math.cos(a + 1.2) * 1.1);
      }
      this.addCollider(tx - 0.4, tx + 0.4, tz - 0.4, tz + 0.4, 3.4);
      this.addZone(tx, tz, 2.4, 2.4);
      this.occupied.push({ x: tx, z: tz, r: 1.0 });
    }

    // 3. Corner mausoleums with lit lancet windows.
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const x = sx * 48.4, z = sz * 48.4;
      this.addBox(4.6, 0.6, 4.6, darker, x, 0.3, z, 2.0);
      this.addBox(3.8, 9.6, 3.8, dark, x, 5.3, z, 2.2);
      const roof = this.addCyl(0.05, 3.3, 3.8, 4, darker, x, 12.0, z, 2.0);
      roof.rotation.y = Math.PI / 4;
      const ry = Math.atan2(-x, -z);
      const slit = this.addBox(0.42, 2.0, 0.16, glowMat(ember, 1.7), x + Math.sin(ry) * 1.95, 6.2, z + Math.cos(ry) * 1.95, 1, ry, this.mapGroup, false);
      this.addPulse(slit, 1.7, 1.4);
      this.addBox(0.7, 0.3, 0.5, darker, x + Math.sin(ry) * 2.05, 5.05, z + Math.cos(ry) * 2.05, 1, ry);
      this.addCollider(x - 2.4, x + 2.4, z - 2.4, z + 2.4, 13.6);
      this.addZone(x, z, 6.4, 6.4);
      this.occupied.push({ x, z, r: 3.6 });
    }

    // 4. Ember urns around the pit rim.
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + i * Math.PI / 2;
      const x = Math.cos(a) * 16.4, z = Math.sin(a) * 16.4;
      this.addCyl(0.44, 0.26, 0.72, 8, darker, x, 0.36, z, 1.4);
      this.addSconce(this.mapGroup, x, 0.98, z, 0xff7a3a, 0, 10, 0.24, false);
      this.addCollider(x - 0.45, x + 0.45, z - 0.45, z + 0.45, 0.9);
      this.addZone(x, z, 1.8, 1.8);
    }

    // 5. Distant cathedral skyline beyond the walls.
    const farMat = pbr('stoneDark', { color: 0x1f1b1c, bump: 'dark_bump', bumpScale: 0.4, rough: 1, metal: 0, env: 0.15 });
    const farGlow = glowMat(0xff5a2a, 1.3);
    const angles = [-130, -95, -55, -20, 25, 70, 115, 160, 200];
    angles.forEach((deg, i) => {
      const a = deg * Math.PI / 180;
      const rad = 78 + rng() * 16;
      const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      const w = 7 + rng() * 7, h = 16 + rng() * 14;
      this.addBox(w, h, w, farMat, x, h / 2, z, 4, 0, this.mapGroup, false);
      this.addCyl(0.1, w * 0.42, 10 + rng() * 8, 5, farMat, x, h + 5 + rng() * 3, z, 3, this.mapGroup, false);
      const ry = Math.atan2(-x, -z);
      this.addBox(0.5, 2.6, 0.25, i % 2 ? farGlow : relief, x + Math.sin(ry) * (w / 2 + 0.12), h * 0.55, z + Math.cos(ry) * (w / 2 + 0.12), 1, ry, this.mapGroup, false);
    });
  }

  // ---------------------------------------------------------------- elevation + lanes
  private buildElevationAndDashLanes(look: Look): void {
    const theme = this.map.preset;
    const stoneMat = pbr(look.pillarMap, {
      color: look.pillarTint, bump: look.pillarBump, bumpScale: 0.6,
      rough: look.pillarRough, metal: look.pillarMetal, env: look.env, flat: look.flat,
    });
    const darkMat = pbr(theme === 'foundry' ? 'metal_wall' : 'stoneDark', {
      color: look.wallTint, bump: theme === 'foundry' ? 'metal_wall_bump' : 'dark_bump', bumpScale: 0.6,
      rough: look.wallRough, metal: look.wallMetal, env: look.env,
    });
    const deckMat = theme === 'foundry'
      ? pbr('grating', { color: 0x92a4b6, bump: 'grating_bump', bumpScale: 0.9, rough: 0.48, metal: 0.75, env: look.env })
      : pbr(theme === 'horror' ? 'stoneDark' : 'sandstone', {
        color: theme === 'horror' ? 0x7e7268 : 0xe8d2b0,
        bump: theme === 'horror' ? 'dark_bump' : 'ashlar_bump', bumpScale: 0.55,
        rough: 0.92, metal: 0.03, env: look.env,
      });
    const trimMat = new THREE.MeshStandardMaterial({
      color: theme === 'foundry' ? 0x8ea4b8 : theme === 'desert' ? 0xc8994a : 0x6c6056,
      metalness: theme === 'foundry' ? 0.82 : theme === 'desert' ? 0.85 : 0.1,
      roughness: theme === 'desert' ? 0.34 : 0.46,
      envMapIntensity: 1.0,
    });
    const hazardMat = pbr('hazard', { color: 0xffffff, rough: 0.55, metal: 0.35, env: look.env });
    const edgeMat = theme === 'foundry' ? hazardMat : glowMat(theme === 'desert' ? look.accent : look.secondary, 0.95);
    const panelMat = theme === 'foundry'
      ? pbr('metal', { color: 0x9fb4c6, bump: 'metal_bump', bumpScale: 0.6, rough: 0.4, metal: 0.78, env: look.env })
      : pbr('relief', theme === 'horror'
        ? { color: 0x9a8c80, bump: 'relief_bump', bumpScale: 0.85, rough: 0.92, env: look.env, emissive: look.secondary, emissiveMap: 'relief_emissive', emissiveIntensity: 0.6 }
        : { color: 0xf0dcc0, bump: 'relief_bump', bumpScale: 0.85, rough: 0.92, env: look.env });
    const beaconMat = glowMat(look.accent, 1.35);

    for (const def of PLATFORM_DEFS) {
      const p: ElevatedPlatform = { ...def };
      this.platforms.push(p);
      const w = p.maxX - p.minX, d = p.maxZ - p.minZ;
      const cx = (p.minX + p.maxX) / 2, cz = (p.minZ + p.maxZ) / 2;

      // Solid base, deck slab, trim band under the deck.
      this.addBox(w, p.height - 0.3, d, darkMat, cx, (p.height - 0.3) / 2, cz, 2.4);
      this.addBox(w + 0.5, 0.3, d + 0.5, deckMat, cx, p.height - 0.15, cz, 2.2);
      this.addBox(w + 0.68, 0.18, d + 0.68, trimMat, cx, p.height - 0.34, cz, 2.0);

      // Corner pylons with themed beacons.
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const px = cx + sx * (w / 2 - 0.28), pz = cz + sz * (d / 2 - 0.28);
        this.addBox(0.46, 1.3, 0.46, trimMat, px, p.height + 0.65, pz, 1.6);
        if (theme === 'foundry') {
          const lamp = this.addBox(0.36, 0.36, 0.36, beaconMat, px, p.height + 1.48, pz, 1, 0, this.mapGroup, false);
          this.addPulse(lamp, 1.35, 1.7);
        } else if (theme === 'horror') {
          this.addSconce(this.mapGroup, px, p.height + 1.52, pz, 0xff7a3a, 0, 10, 0.2, false);
        } else {
          this.addBox(0.4, 0.24, 0.4, glowMat(look.accent, 1.05), px, p.height + 1.42, pz, 1, 0, this.mapGroup, false);
        }
      }

      // Carved / embossed panel on the inward face.
      const faceW = p.rampSide === 'east' || p.rampSide === 'west' ? d : w;
      const pw = Math.min(faceW * 0.46, 6.2);
      const ph = Math.min(p.height * 0.56, 1.5);
      const py = p.height * 0.58 - 0.12;
      if (p.rampSide === 'east') this.addBox(0.2, ph, pw, panelMat, p.maxX + 0.06, py, cz, 1.6);
      else if (p.rampSide === 'west') this.addBox(0.2, ph, pw, panelMat, p.minX - 0.06, py, cz, 1.6);
      else if (p.rampSide === 'south') this.addBox(pw, ph, 0.2, panelMat, cx, py, p.maxZ + 0.06, 1.6);
      else this.addBox(pw, ph, 0.2, panelMat, cx, py, p.minZ - 0.06, 1.6);

      // Ramp slab.
      const phi = Math.atan2(p.height, p.rampLen);
      const slope = Math.hypot(p.rampLen, p.height);
      const alongX = p.rampSide === 'east' || p.rampSide === 'west';
      const rampWidth = (alongX ? d : w) - 0.12;
      const thick = theme === 'foundry' ? 0.28 : 0.5;
      let rcx = cx, rcz = cz, rotX = 0, rotZ = 0;
      if (p.rampSide === 'east') { rcx = p.maxX + p.rampLen / 2; rotZ = -phi; }
      else if (p.rampSide === 'west') { rcx = p.minX - p.rampLen / 2; rotZ = phi; }
      else if (p.rampSide === 'south') { rcz = p.maxZ + p.rampLen / 2; rotX = phi; }
      else { rcz = p.minZ - p.rampLen / 2; rotX = -phi; }
      const slabCenterY = p.height / 2 - (thick / 2) * Math.cos(phi);
      const slab = this.addBox(alongX ? slope : rampWidth, thick, alongX ? rampWidth : slope, theme === 'foundry' ? deckMat : stoneMat, rcx, slabCenterY, rcz, 2.2);
      slab.rotation.set(rotX, 0, rotZ);

      // Emissive / hazard edge strips following the slope.
      const stripY = p.height / 2 + 0.03 * Math.cos(phi);
      for (const s of [-1, 1]) {
        const strip = alongX
          ? this.addBox(slope - 0.25, 0.07, 0.22, edgeMat, rcx, stripY, rcz + s * (rampWidth / 2 - 0.16), theme === 'foundry' ? 1.6 : 3.0, 0, this.mapGroup, false)
          : this.addBox(0.22, 0.07, slope - 0.25, edgeMat, rcx + s * (rampWidth / 2 - 0.16), stripY, rcz, theme === 'foundry' ? 1.6 : 3.0, 0, this.mapGroup, false);
        strip.rotation.set(rotX, 0, rotZ);
      }

      // Ramp underside supports (visual depth on the foundry deck).
      if (theme === 'foundry') {
        for (const s of [-0.32, 0.32]) {
          const frac = 0.5 + s;
          const bx = alongX ? (p.rampSide === 'east' ? p.maxX + p.rampLen * frac : p.minX - p.rampLen * frac) : rcx + s * (rampWidth * 0.7);
          const bz = alongX ? rcz + s * (rampWidth * 0.7) : (p.rampSide === 'south' ? p.maxZ + p.rampLen * frac : p.minZ - p.rampLen * frac);
          const legTop = p.height * (1 - frac);
          if (legTop > 0.35) this.addBox(0.22, legTop, 0.22, trimMat, bx, legTop / 2, bz, 1.5);
        }
      }

      this.addCollider(p.minX, p.maxX, p.minZ, p.maxZ, p.height);
    }

    // Jump-pad clearings (pads are built later).
    for (const pp of PAD_POSITIONS) {
      this.addZone(pp.x, pp.z, 4.4, 4.4);
      this.occupied.push({ x: pp.x, z: pp.z, r: 2.0 });
    }

    // Energy dash lanes on the diagonals, pointing into the pit.
    const hl = 5.2, hw = 1.36;
    for (const angle of [Math.PI / 3, (2 * Math.PI) / 3, (4 * Math.PI) / 3, (5 * Math.PI) / 3]) {
      const ca = Math.cos(angle), sa = Math.sin(angle);
      const lx = ca * 30, lz = sa * 30;
      const dirX = -ca, dirZ = -sa;
      const halfX = Math.abs(ca) * hl + Math.abs(sa) * hw + 0.25;
      const halfZ = Math.abs(sa) * hl + Math.abs(ca) * hw + 0.25;

      const stripe = glowMat(look.accent, 0.55).clone();
      const chevron = glowMat(look.secondary, 1.6).clone();
      stripe.userData = {};
      chevron.userData = {};
      stripe.userData.baseEmissive = 0.55;
      chevron.userData.baseEmissive = 1.6;
      const glowMats: THREE.MeshStandardMaterial[] = [stripe, chevron];

      // A flat pad whose local -Z points toward the pit centre.
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.05, hl * 2), stripe);
      mesh.position.set(lx, 0.05, lz);
      mesh.rotation.y = Math.atan2(-dirX, -dirZ);
      mesh.receiveShadow = true;
      this.mapGroup.add(mesh);
      for (const cz2 of [-3.15, -1.05, 1.05, 3.15]) {
        for (const s of [-1, 1]) {
          const arm = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.045, 0.9), chevron);
          arm.position.set(s * 0.25, 0.05, cz2);
          arm.rotation.y = -s * 2.36;
          mesh.add(arm);
        }
      }
      // Side guide rails.
      for (const s of [-1, 1]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.1, hl * 2 - 0.4), chevron);
        rail.position.set(s * 1.24, 0.04, 0);
        mesh.add(rail);
      }
      mesh.userData.glowMats = glowMats;
      this.mergeChildMeshes(mesh);
      this.dashLanes.push({ x: lx, z: lz, halfX, halfZ, dirX, dirZ, boost: 14.5, cooldown: 0, mesh });
    }
  }

  // ---------------------------------------------------------------- cover + destructibles
  private buildPillarsAndCover(look: Look): void {
    const theme = this.map.preset;
    const coverMat = pbr(look.coverMap, {
      color: look.coverTint, bump: look.coverBump, bumpScale: 0.75,
      rough: look.coverRough, metal: theme === 'foundry' ? 0.35 : 0.02, env: look.env, flat: theme !== 'desert',
    });
    const capMat = new THREE.MeshStandardMaterial({
      color: theme === 'foundry' ? 0x8ea4b8 : theme === 'desert' ? 0xd8b98c : 0x5b5048,
      metalness: theme === 'foundry' ? 0.8 : 0.15, roughness: theme === 'desert' ? 0.8 : 0.5, envMapIntensity: 0.8,
    });
    const stripMat = glowMat(theme === 'foundry' ? look.accent : look.secondary, 1.15);
    const hazardMat = pbr('hazard', { color: 0xffffff, rough: 0.55, metal: 0.35, env: look.env });
    const reliefMat = theme === 'foundry' ? capMat : pbr('relief', theme === 'horror'
      ? { color: 0x9a8c80, bump: 'relief_bump', bumpScale: 0.8, rough: 0.92, env: look.env, emissive: look.secondary, emissiveMap: 'relief_emissive', emissiveIntensity: 0.55 }
      : { color: 0xf0dcc0, bump: 'relief_bump', bumpScale: 0.8, rough: 0.92, env: look.env });

    // [x, z, sx, sz, h] — symmetric low walls and plinths (all axis-aligned colliders).
    const pieces: Array<[number, number, number, number, number]> = [
      [0, -17.8, 4.6, 1.25, 1.38],
      [27.5, -12.5, 1.3, 5.0, 1.42], [-27.5, -12.5, 1.3, 5.0, 1.42],
      [27.5, 12.5, 1.3, 5.0, 1.42], [-27.5, 12.5, 1.3, 5.0, 1.42],
      [25, 36, 4.6, 1.3, 1.32], [-25, 36, 4.6, 1.3, 1.32],
      [27, -40, 4.6, 1.3, 1.32], [-27, -40, 4.6, 1.3, 1.32],
      [15.5, 9.5, 1.15, 3.8, 1.26], [-15.5, 9.5, 1.15, 3.8, 1.26],
      [21.5, 23, 2.0, 2.0, 1.46], [-21.5, 23, 2.0, 2.0, 1.46],
    ];
    for (const [x, z, sx, sz, h] of pieces) {
      this.addBox(sx, h - 0.16, sz, coverMat, x, (h - 0.16) / 2, z, 2.0);
      this.addBox(sx + 0.18, 0.16, sz + 0.18, capMat, x, h - 0.08, z, 1.8);
      const long = Math.max(sx, sz);
      const glowLen = Math.min(long * 0.55, 2.6);
      if (sx >= sz) {
        const strip = this.addBox(glowLen, 0.05, 0.14, stripMat, x, h + 0.025, z, 1, 0, this.mapGroup, false);
        strip.castShadow = false;
        if (theme === 'foundry') this.addBox(sx + 0.02, 0.34, sz + 0.06, hazardMat, x, 0.34, z, 1.0);
        else if (sx >= 3.0) this.addBox(sx * 0.36, Math.min(h * 0.56, 0.8), 0.1, reliefMat, x, h * 0.54, z + sz / 2 + 0.05, 1.2);
      } else {
        this.addBox(0.14, 0.05, glowLen, stripMat, x, h + 0.025, z, 1, 0, this.mapGroup, false);
        if (theme === 'foundry') this.addBox(sx + 0.06, 0.34, sz + 0.02, hazardMat, x, 0.34, z, 1.0);
        else if (sz >= 3.0) this.addBox(0.1, Math.min(h * 0.56, 0.8), sz * 0.36, reliefMat, x + (x > 0 ? -1 : 1) * (sx / 2 + 0.05), h * 0.54, z, 1.2);
      }
      this.addCollider(x - sx / 2, x + sx / 2, z - sz / 2, z + sz / 2, h);
      this.addZone(x, z, sx + 2.0, sz + 2.0);
      this.occupied.push({ x, z, r: Math.max(sx, sz) * 0.62 + 0.5 });
    }
  }

  private writeCrateInstance(c: DestructibleCrate): void {
    const mesh = c.shape === 'crate' ? this.crateMesh : this.barrelMesh;
    if (!mesh) return;
    const top = crateTop(c);
    this.dummy.position.set(c.x, top / 2, c.z);
    this.dummy.rotation.set(0, c.rotY, 0);
    if (c.shape === 'crate') this.dummy.scale.set(c.size, c.size, c.size);
    else this.dummy.scale.set(c.size * 0.9, top, c.size * 0.9);
    this.dummy.updateMatrix();
    mesh.setMatrixAt(c.instanceIndex, this.dummy.matrix);
    mesh.instanceMatrix.needsUpdate = true;
  }

  private hideCrateInstance(c: DestructibleCrate): void {
    const mesh = c.shape === 'crate' ? this.crateMesh : this.barrelMesh;
    if (!mesh) return;
    this.dummy.position.set(c.x, -80, c.z);
    this.dummy.rotation.set(0, 0, 0);
    this.dummy.scale.setScalar(0.0001);
    this.dummy.updateMatrix();
    mesh.setMatrixAt(c.instanceIndex, this.dummy.matrix);
    mesh.instanceMatrix.needsUpdate = true;
  }

  private hitCrate(c: DestructibleCrate, damage: number): boolean {
    if (!c.alive) return false;
    c.hp -= damage;
    if (c.hp > 0) return false;
    c.alive = false;
    const col = this.colliders[c.colliderIndex];
    if (col) col.height = 0;
    this.hideCrateInstance(c);
    this.renderer.shadowMap.needsUpdate = true;
    this.destructionEvents.push({ x: c.x, z: c.z, drop: c.drop, explosive: c.shape === 'barrel' });
    return true;
  }

  private buildDestructibles(look: Look): void {
    const theme = this.map.preset;
    const rng = mulberry32((this.map.seed ^ 0x0c0ffee) >>> 0);
    interface Spec { x: number; z: number; size: number; shape: 'crate' | 'barrel'; drop: DestructibleDrop; rotY: number; hp: number; }
    const specs: Spec[] = [];
    const add = (x: number, z: number, size: number, shape: 'crate' | 'barrel', drop: DestructibleDrop): void => {
      specs.push({
        x, z, size, shape, drop, rotY: shape === 'crate' ? (rng() - 0.5) * 0.5 : rng() * Math.PI,
        hp: shape === 'barrel' ? 28 : 46 + Math.round(size * 22),
      });
      this.addZone(x, z, size + 2.8, size + 2.8);
      this.occupied.push({ x, z, r: size * 0.8 + 0.7 });
    };

    // Fixed cover-side crates and barrels.
    add(-6.6, 14.4, 1.2, 'crate', 'ammo');
    add(6.6, 14.4, 1.2, 'crate', 'health');
    add(-9.2, 27.2, 1.25, 'crate', 'ammo');
    add(9.2, 27.2, 1.25, 'crate', 'overcharge');
    add(-3.4, 38, 1.25, 'crate', 'ammo');
    add(3.4, 38, 1.25, 'crate', 'health');
    add(0, -21.6, 1.2, 'crate', 'overcharge');
    add(-21.2, -8.6, 1.25, 'crate', 'ammo');
    add(21.2, -8.6, 1.25, 'crate', 'health');
    add(-10.6, -14.4, 1.2, 'barrel', 'explosive');
    add(10.6, -14.4, 1.2, 'barrel', 'explosive');
    add(22.8, 26.5, 1.2, 'barrel', 'explosive');
    add(-22.8, 26.5, 1.2, 'barrel', 'explosive');
    add(-22.8, -26, 1.2, 'barrel', 'explosive');
    add(22.8, -26, 1.2, 'barrel', 'explosive');
    add(-7.8, 24.4, 1.2, 'barrel', 'explosive');
    add(7.8, 24.4, 1.2, 'barrel', 'explosive');

    // Seeded extra crates in open floor pockets.
    for (let i = 0; i < 7; i++) {
      const spot = this.findClear(rng, 21, 46, 1.6);
      if (!spot) continue;
      const drop: DestructibleDrop = i % 3 === 0 ? 'overcharge' : i % 2 === 0 ? 'health' : 'ammo';
      add(spot.x, spot.z, 1.0 + rng() * 0.25, 'crate', drop);
    }

    const crateSpecs = specs.filter((s) => s.shape === 'crate');
    const barrelSpecs = specs.filter((s) => s.shape === 'barrel');

    if (crateSpecs.length > 0) {
      const crateMat = pbr(theme === 'foundry' ? 'crateMetal' : 'crateWood', {
        color: look.crateTint,
        bump: theme === 'foundry' ? 'crateMetal_bump' : 'crateWood_bump',
        bumpScale: 0.75,
        rough: theme === 'foundry' ? 0.55 : 0.86,
        metal: theme === 'foundry' ? 0.42 : 0.02,
        env: look.env,
      });
      const mesh = new THREE.InstancedMesh(boxGeo(1, 1, 1, 1.0), crateMat, crateSpecs.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.mapGroup.add(mesh);
      this.crateMesh = mesh;
    }
    if (barrelSpecs.length > 0) {
      const barrelMat = pbr('barrel', {
        color: theme === 'desert' ? 0xffd6ae : theme === 'foundry' ? 0xcfe4f6 : 0xd8c8c0,
        bump: 'barrel_bump', bumpScale: 0.65, rough: 0.5, metal: 0.58, env: look.env,
      });
      const mesh = new THREE.InstancedMesh(cylGeo(0.5, 0.5, 1, 14, 1.2), barrelMat, barrelSpecs.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.mapGroup.add(mesh);
      this.barrelMesh = mesh;
    }

    let ci = 0, bi = 0;
    for (const s of specs) {
      const isCrate = s.shape === 'crate';
      const instanceIndex = isCrate ? ci++ : bi++;
      const half = isCrate ? s.size * 0.56 : s.size * 0.46;
      const top = isCrate ? s.size : s.size * 1.45;
      const id = this.crates.length;
      const colliderIndex = this.addCollider(s.x - half, s.x + half, s.z - half, s.z + half, top, true, id);
      const c: DestructibleCrate = {
        id, x: s.x, z: s.z, size: s.size, rotY: s.rotY, hp: s.hp, maxHp: s.hp,
        alive: true, shape: s.shape, drop: s.drop, colliderIndex, instanceIndex,
      };
      this.crates.push(c);
      this.writeCrateInstance(c);
    }
  }

  private buildJumpPads(look: Look): void {
    const theme = this.map.preset;
    const baseMat = pbr(theme === 'foundry' ? 'metal' : theme === 'horror' ? 'stoneDark' : 'sandstone', {
      color: look.pillarTint, bump: look.pillarBump, bumpScale: 0.6,
      rough: look.pillarRough, metal: theme === 'foundry' ? 0.7 : look.pillarMetal, env: look.env,
    });
    for (const pos of PAD_POSITIONS) {
      const padGlow = glowMat(look.accent, 1.1).clone();
      const ringGlow = glowMat(look.secondary, 1.75).clone();
      padGlow.userData = {};
      ringGlow.userData = {};
      padGlow.userData.baseEmissive = 1.1;
      ringGlow.userData.baseEmissive = 1.75;
      const glowMats = [padGlow, ringGlow];
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.4, 0.16, 20), baseMat);
      mesh.position.set(pos.x, 0.08, pos.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.mapGroup.add(mesh);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.075, 6, 30), ringGlow);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.11;
      mesh.add(ring);
      const inner = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.055, 6, 22), padGlow);
      inner.rotation.x = Math.PI / 2;
      inner.position.y = 0.11;
      mesh.add(inner);
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        const stud = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.07, 10), ringGlow);
        stud.position.set(Math.cos(a) * 0.72, 0.12, Math.sin(a) * 0.72);
        mesh.add(stud);
      }
      mesh.userData.glowMats = glowMats;
      this.mergeChildMeshes(mesh);
      this.jumpPads.push({ x: pos.x, z: pos.z, radius: 1.3, force: 14.6, cooldown: 0, mesh });
    }
  }

  private buildAtmosphere(): void {
    const cfg = THEMES[this.map.preset];
    const count = Math.max(40, Math.floor(cfg.dustCount));
    const pos = new Float32Array(count * 3);
    const vel = new Float32Array(count * 3);
    const rng = mulberry32((this.map.seed ^ 0xa5a5a5) >>> 0);
    for (let i = 0; i < count; i++) {
      const a = rng() * Math.PI * 2;
      const r = 3 + rng() * 47;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = 0.3 + rng() * 8.6;
      pos[i * 3 + 2] = Math.sin(a) * r;
      vel[i * 3] = (rng() - 0.5) * 0.34 + 0.12;
      vel[i * 3 + 1] = (rng() - 0.3) * 0.16;
      vel[i * 3 + 2] = (rng() - 0.5) * 0.34 + 0.05;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      map: tex('dust'),
      color: cfg.dustColor,
      size: cfg.dustSize,
      transparent: true,
      opacity: cfg.dustOpacity,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 5;
    // Low quality hides dust; keep that true across act switches even when shadows are off.
    pts.visible = this.qualityLevel !== 'low';
    this.mapGroup.add(pts);
    this.dust = pts;
    this.dustPos = pos;
    this.dustVel = vel;
  }
}

// ---------------------------------------------------------------- module constants / helpers
const PLAY_BOUND = 53.0;
const WALL_INNER = 53.6;
const WALL_THICK = 2.4;
const PAD_POSITIONS: Array<{ x: number; z: number }> = [
  { x: -12, z: 19 },
  { x: 12, z: 19 },
];
const PLATFORM_DEFS: Array<{
  minX: number; maxX: number; minZ: number; maxZ: number;
  height: number; rampSide: 'north' | 'south' | 'east' | 'west'; rampLen: number;
}> = [
  { minX: -45, maxX: -33, minZ: -7.5, maxZ: 7.5, height: 2.3, rampSide: 'east', rampLen: 10 },
  { minX: 33, maxX: 45, minZ: -7.5, maxZ: 7.5, height: 2.3, rampSide: 'west', rampLen: 10 },
  { minX: -9, maxX: 9, minZ: -46, maxZ: -36, height: 2.8, rampSide: 'south', rampLen: 12 },
];

/** Height on a platform's ramp, or -Infinity when (x,z) is outside it. */
function rampHeightAt(p: ElevatedPlatform, x: number, z: number): number {
  switch (p.rampSide) {
    case 'east':
      if (z < p.minZ || z > p.maxZ || x <= p.maxX || x > p.maxX + p.rampLen) return -Infinity;
      return p.height * (1 - (x - p.maxX) / p.rampLen);
    case 'west':
      if (z < p.minZ || z > p.maxZ || x >= p.minX || x < p.minX - p.rampLen) return -Infinity;
      return p.height * (1 - (p.minX - x) / p.rampLen);
    case 'south':
      if (x < p.minX || x > p.maxX || z <= p.maxZ || z > p.maxZ + p.rampLen) return -Infinity;
      return p.height * (1 - (z - p.maxZ) / p.rampLen);
    case 'north':
      if (x < p.minX || x > p.maxX || z >= p.minZ || z < p.minZ - p.rampLen) return -Infinity;
      return p.height * (1 - (p.minZ - z) / p.rampLen);
  }
}

function crateTop(c: DestructibleCrate): number {
  return c.shape === 'barrel' ? c.size * 1.45 : c.size;
}

function crateRadius(c: DestructibleCrate): number {
  return c.shape === 'barrel' ? c.size * 0.46 : c.size * 0.56;
}
