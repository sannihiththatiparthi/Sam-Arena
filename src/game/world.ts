import * as THREE from 'three';
import { ARENA_HALF, ARENA_SIZE, PLAYER_EYE, WALL_HEIGHT, clamp } from './types.ts';
import { THEMES, resolveTheme, type ThemeId } from './theme.ts';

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

interface DestructibleDef { x: number; z: number; s: number; hp: number; shape: 'crate' | 'barrel'; drop: DestructibleDrop; }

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
  private sun!: THREE.DirectionalLight;
  private fill!: THREE.DirectionalLight;
  private rimLights: THREE.PointLight[] = [];
  private pulseMeshes: THREE.Mesh[] = [];
  private padSpin = 0;
  private pulseTime = 0;
  private crateMesh: THREE.InstancedMesh | null = null;
  private barrelMesh: THREE.InstancedMesh | null = null;
  private crateGeo: THREE.BufferGeometry | null = null;
  private barrelGeo: THREE.BufferGeometry | null = null;
  private crateMat: THREE.MeshStandardMaterial | null = null;
  private barrelMat: THREE.MeshStandardMaterial | null = null;
  private pillarMesh: THREE.InstancedMesh | null = null;
  private lowCoverMesh: THREE.InstancedMesh | null = null;
  private wallMesh: THREE.InstancedMesh | null = null;
  private dummy = new THREE.Object3D();
  private readonly baseFogColor = new THREE.Color();
  private readonly destructionEvents: DestructionEvent[] = [];
  private vignetteEl: HTMLDivElement | null = null;
  private bloomEl: HTMLDivElement | null = null;
  private readability = true;
  private builtPreset: VisualPreset | null = null;

  constructor(canvas: HTMLCanvasElement, map: MapConfig = resolveMapConfig()) {
    this.map = map;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(THEMES[map.preset].background);

    this.camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 260);
    this.camera.position.set(0, 1.7, 10);

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;

    this.buildLights();
    this.scene.add(this.mapGroup);
    this.ensureOverlays();
    this.applyPreset(map.preset);

    window.addEventListener('resize', () => this.onResize());
  }

  /** Rebuild the shared map/seed without recreating the WebGL context or scene managers. */
  loadMap(map: MapConfig): void {
    this.map.seed = map.seed >>> 0;
    this.map.id = mapIdFor(resolveTheme(map.preset));
    this.applyPreset(map.preset);
    this.applyReadability(this.readability);
  }

  private clearMap(): void {
    while (this.mapGroup.children.length > 0) {
      const obj = this.mapGroup.children[0];
      this.mapGroup.remove(obj);
      obj.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry?.dispose();
        const mat = mesh.material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose();
      });
    }
    for (const l of this.rimLights) { this.scene.remove(l); l.dispose?.(); }
    this.rimLights = [];
    this.pulseMeshes = [];
    this.colliders.length = 0;
    this.rayTargets.length = 0;
    this.jumpPads.length = 0;
    this.dashLanes.length = 0;
    this.platforms.length = 0;
    this.crates.length = 0;
    this.destructionEvents.length = 0;
    this.crateMesh = null;
    this.barrelMesh = null;
    this.crateGeo = null;
    this.barrelGeo = null;
    this.crateMat = null;
    this.barrelMat = null;
    this.pillarMesh = null;
    this.lowCoverMesh = null;
    this.wallMesh = null;
  }

  private buildMap(): void {
    this.clearMap();
    this.builtPreset = this.map.preset;
    this.buildArena();
  }

  private ensureOverlays(): void {
    this.vignetteEl = document.getElementById('fx-vignette') as HTMLDivElement | null;
    this.bloomEl = document.getElementById('fx-bloom') as HTMLDivElement | null;
  }

  private buildLights(): void {
    this.ambient = new THREE.AmbientLight(0xffe6b8, 0.62);
    this.scene.add(this.ambient);

    this.sun = new THREE.DirectionalLight(0xffd28a, 1.35);
    this.sun.position.set(42, 78, 26);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    const d = 72;
    this.sun.shadow.camera.left = -d;
    this.sun.shadow.camera.right = d;
    this.sun.shadow.camera.top = d;
    this.sun.shadow.camera.bottom = -d;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 190;
    this.sun.shadow.bias = -0.0004;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    this.fill = new THREE.DirectionalLight(0x9fb4d8, 0.38);
    this.fill.position.set(-45, 34, -30);
    this.scene.add(this.fill);
  }

  applyPreset(preset: unknown): void {
    const theme = resolveTheme(preset);
    this.map.preset = theme;
    this.map.id = mapIdFor(theme);
    if (this.builtPreset !== theme) this.buildMap();
    else this.applyThemeMaterials();

    const cfg = THEMES[theme];
    document.title = cfg.title;
    this.scene.background = new THREE.Color(cfg.background);
    this.scene.fog = cfg.fogType === 'exp2'
      ? new THREE.FogExp2(cfg.fogColor, cfg.fogDensity)
      : new THREE.Fog(cfg.fogColor, cfg.fogNear, cfg.fogFar);
    this.baseFogColor.copy((this.scene.fog as THREE.FogExp2 | THREE.Fog).color);

    this.ambient.color.setHex(cfg.ambientColor);
    this.sun.color.setHex(cfg.sunColor);
    this.sun.position.set(...cfg.sunPos);
    this.fill.color.setHex(cfg.fillColor);
    this.fill.intensity = cfg.fillIntensity;

    for (const l of this.rimLights) { this.scene.remove(l); l.dispose?.(); }
    this.rimLights = [];
    for (const r of cfg.rimLights) {
      const light = new THREE.PointLight(r.color, r.intensity, r.distance, 2);
      light.position.set(...r.pos);
      this.rimLights.push(light);
      this.scene.add(light);
    }

    this.applyReadability(this.readability);
  }

  setReadability(enabled: boolean): void {
    this.readability = enabled;
    this.applyReadability(enabled);
  }

  private applyReadability(enabled: boolean): void {
    const cfg = THEMES[this.map.preset];
    if (this.vignetteEl) this.vignetteEl.style.opacity = enabled ? String(cfg.vignette) : '0';
    if (this.bloomEl) this.bloomEl.style.opacity = enabled ? String(cfg.bloom) : '0';
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.density = enabled ? cfg.fogDensity : cfg.fogDensityReadable;
    } else if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.copy(this.baseFogColor);
    }
    this.renderer.toneMappingExposure = enabled ? cfg.exposure : cfg.exposureReadable;
    this.ambient.intensity = enabled ? cfg.ambientIntensity : cfg.ambientIntensityReadable;
    this.sun.intensity = enabled ? cfg.sunIntensity : cfg.sunIntensityReadable;
  }

  private applyThemeMaterials(): void {
    const cfg = THEMES[this.map.preset];
    this.mapGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      const mat = mesh.material as THREE.MeshStandardMaterial | undefined;
      if (!mat || !('roughness' in mat)) return;
      switch (mesh.userData.role) {
        case 'crate':
          mat.color.setHex(cfg.crate);
          mat.emissive.setHex(cfg.crateEmissive);
          mat.emissiveIntensity = cfg.crateEmissive ? 0.45 : 0;
          mat.roughness = 0.9;
          break;
        case 'barrel':
          mat.color.setHex(this.map.preset === 'foundry' ? 0xc05a2a : this.map.preset === 'horror' ? 0x73301e : 0x9a4b27);
          mat.emissive.setHex(this.map.preset === 'horror' ? 0x3c0d04 : 0x2a1205);
          mat.emissiveIntensity = 0.7;
          break;
        case 'ground':
          mat.color.setHex(cfg.ground);
          mat.roughness = this.map.preset === 'foundry' ? 0.65 : 1;
          mat.metalness = this.map.preset === 'foundry' ? 0.35 : 0.02;
          break;
        case 'wall':
          mat.color.setHex(cfg.wall);
          break;
        case 'pillar':
          mat.color.setHex(cfg.pillar);
          break;
        case 'low_cover':
          mat.color.setHex(cfg.lowCover);
          break;
        default:
          break;
      }
      if (mesh.userData.role !== 'ground') {
        mat.flatShading = cfg.flatShading;
        mat.needsUpdate = true;
      }
    });
  }

  private addStaticBox(size: THREE.Vector3, pos: THREE.Vector3, mat: THREE.Material, cast = true, recv = true): THREE.Mesh {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), mat);
    mesh.position.copy(pos);
    mesh.castShadow = cast;
    mesh.receiveShadow = recv;
    this.mapGroup.add(mesh);
    return mesh;
  }

  private addCollider(minX: number, maxX: number, minZ: number, maxZ: number, height: number, destructible = false, id?: number, minY = 0): number {
    const idx = this.colliders.length;
    this.colliders.push({ minX, maxX, minZ, maxZ, height, minY, destructible, id });
    return idx;
  }

  private buildArena(): void {
    const cfg = THEMES[this.map.preset];
    const groundGeo = new THREE.PlaneGeometry(ARENA_SIZE + 24, ARENA_SIZE + 24, 20, 20);
    groundGeo.rotateX(-Math.PI / 2);
    const posAttr = groundGeo.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i);
      const y = Math.sin(x * 0.07) * 0.25 + Math.cos(z * 0.09) * 0.2 + Math.sin((x + z) * 0.04) * 0.15;
      posAttr.setY(i, y);
    }
    posAttr.needsUpdate = true;
    groundGeo.computeVertexNormals();
    const groundMat = new THREE.MeshStandardMaterial({
      color: cfg.ground,
      roughness: this.map.preset === 'foundry' ? 0.65 : 1,
      metalness: this.map.preset === 'foundry' ? 0.35 : 0.02,
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.receiveShadow = true;
    ground.userData.role = 'ground';
    this.mapGroup.add(ground);
    this.rayTargets.push(ground);

    const ringMat = new THREE.MeshStandardMaterial({
      color: this.map.preset === 'foundry' ? 0x2e6b82 : this.map.preset === 'horror' ? 0x7a3626 : 0xb79b66,
      roughness: 0.9,
      metalness: this.map.preset === 'foundry' ? 0.5 : 0,
      emissive: this.map.preset === 'foundry' ? 0x0a3444 : this.map.preset === 'horror' ? 0x300a05 : 0x000000,
      emissiveIntensity: 0.5,
    });
    for (const r of [12, 24, 38]) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.7, r + 0.7, 64), ringMat.clone());
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.03;
      ring.receiveShadow = true;
      this.mapGroup.add(ring);
    }

    const wallMat = new THREE.MeshStandardMaterial({
      color: cfg.wall, roughness: 0.95, metalness: this.map.preset === 'foundry' ? 0.45 : 0.03, flatShading: true,
    });
    const wallGeo = new THREE.BoxGeometry(1, 1, 1);
    this.wallMesh = new THREE.InstancedMesh(wallGeo, wallMat, 4);
    this.wallMesh.receiveShadow = true;
    this.wallMesh.castShadow = true;
    this.wallMesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    this.wallMesh.userData.role = 'wall';
    const wallDefs = [
      { s: [ARENA_SIZE + 2, WALL_HEIGHT, 2], p: [0, WALL_HEIGHT / 2, -ARENA_HALF - 1] },
      { s: [ARENA_SIZE + 2, WALL_HEIGHT, 2], p: [0, WALL_HEIGHT / 2, ARENA_HALF + 1] },
      { s: [2, WALL_HEIGHT, ARENA_SIZE + 2], p: [-ARENA_HALF - 1, WALL_HEIGHT / 2, 0] },
      { s: [2, WALL_HEIGHT, ARENA_SIZE + 2], p: [ARENA_HALF + 1, WALL_HEIGHT / 2, 0] },
    ];
    wallDefs.forEach((d, i) => {
      this.dummy.position.set(d.p[0], d.p[1], d.p[2]);
      this.dummy.scale.set(d.s[0], d.s[1], d.s[2]);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.updateMatrix();
      this.wallMesh!.setMatrixAt(i, this.dummy.matrix);
    });
    this.mapGroup.add(this.wallMesh);
    this.addCollider(-ARENA_HALF - 2, ARENA_HALF + 2, -ARENA_HALF - 2, -ARENA_HALF, WALL_HEIGHT);
    this.addCollider(-ARENA_HALF - 2, ARENA_HALF + 2, ARENA_HALF, ARENA_HALF + 2, WALL_HEIGHT);
    this.addCollider(-ARENA_HALF - 2, -ARENA_HALF, -ARENA_HALF - 2, ARENA_HALF + 2, WALL_HEIGHT);
    this.addCollider(ARENA_HALF, ARENA_HALF + 2, -ARENA_HALF - 2, ARENA_HALF + 2, WALL_HEIGHT);

    if (this.map.preset === 'foundry') this.buildFoundryLandmarks();
    else if (this.map.preset === 'horror') this.buildHorrorLandmarks();
    else this.buildDesertLandmarks();

    this.buildCoverAndPillars();
    this.buildElevationAndDashLanes();
    this.buildDestructibles();
    this.buildJumpPads();
    this.applyThemeMaterials();
  }

  private buildDesertLandmarks(): void {
    const stone = new THREE.MeshStandardMaterial({ color: 0x9a8a72, roughness: 0.95, metalness: 0.02, flatShading: true });
    const darkStone = new THREE.MeshStandardMaterial({ color: 0x6d6256, roughness: 0.98, metalness: 0.02, flatShading: true });
    const sandStone = new THREE.MeshStandardMaterial({ color: 0xb79c74, roughness: 1, metalness: 0.01, flatShading: true });

    const gateL = this.addStaticBox(new THREE.Vector3(2.2, 8, 2.2), new THREE.Vector3(-8, 4, -42), stone);
    const gateR = this.addStaticBox(new THREE.Vector3(2.2, 8, 2.2), new THREE.Vector3(8, 4, -42), stone);
    const gateTop = this.addStaticBox(new THREE.Vector3(18.5, 1.8, 2.4), new THREE.Vector3(0, 8.8, -42), stone);
    for (const m of [gateL, gateR, gateTop]) m.userData.role = 'landmark';
    this.addCollider(-9.2, -6.8, -43.2, -40.8, 8);
    this.addCollider(6.8, 9.2, -43.2, -40.8, 8);
    this.addCollider(-9.2, 9.2, -43.2, -40.8, 9.7);

    const duneA = new THREE.Mesh(new THREE.SphereGeometry(10, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2), sandStone);
    duneA.scale.set(1.4, 0.45, 1);
    duneA.position.set(-34, -0.2, 30);
    duneA.receiveShadow = true;
    duneA.userData.role = 'landmark';
    this.mapGroup.add(duneA);

    const duneB = duneA.clone();
    duneB.material = sandStone.clone();
    duneB.scale.set(1.1, 0.35, 0.9);
    duneB.position.set(36, -0.2, -30);
    this.mapGroup.add(duneB);

    const obelisk = this.addStaticBox(new THREE.Vector3(2.4, 12, 2.4), new THREE.Vector3(0, 6, 0), darkStone);
    obelisk.rotation.y = Math.PI / 8;
    obelisk.userData.role = 'landmark';
    this.addCollider(-1.8, 1.8, -1.8, 1.8, 12);

    for (const side of [-1, 1]) {
      const wall = this.addStaticBox(new THREE.Vector3(2, 4.5, 18), new THREE.Vector3(34 * side, 2.25, 0), stone);
      wall.userData.role = 'landmark';
      this.addCollider(34 * side - 1.2, 34 * side + 1.2, -9.2, 9.2, 4.5);
      const wall2 = this.addStaticBox(new THREE.Vector3(18, 4.5, 2), new THREE.Vector3(0, 2.25, 34 * side), stone);
      wall2.userData.role = 'landmark';
      this.addCollider(-9.2, 9.2, 34 * side - 1.2, 34 * side + 1.2, 4.5);
    }
  }

  private buildFoundryLandmarks(): void {
    const steel = new THREE.MeshStandardMaterial({ color: 0x5b6a76, roughness: 0.55, metalness: 0.65, flatShading: true });
    const darkSteel = new THREE.MeshStandardMaterial({ color: 0x35414b, roughness: 0.6, metalness: 0.7, flatShading: true });
    const hot = new THREE.MeshStandardMaterial({ color: 0xff8a3a, emissive: 0xff5a12, emissiveIntensity: 1.2, roughness: 0.4 });
    const cyan = new THREE.MeshStandardMaterial({ color: 0x4fd6ff, emissive: 0x1aa8e0, emissiveIntensity: 1.3, roughness: 0.35 });

    // Central reactor furnace with glowing coolant bands.
    const core = this.addStaticBox(new THREE.Vector3(5, 9, 5), new THREE.Vector3(0, 4.5, 0), darkSteel);
    core.userData.role = 'landmark';
    this.addCollider(-2.6, 2.6, -2.6, 2.6, 9);
    for (const y of [2.2, 5.2, 8.1]) {
      const band = this.addStaticBox(new THREE.Vector3(5.4, 0.45, 5.4), new THREE.Vector3(0, y, 0), hot, false, false);
      band.userData.role = 'emissive';
      this.pulseMeshes.push(band);
    }

    // Orbital dock gantries + cargo bridge.
    for (const side of [-1, 1]) {
      const tower = this.addStaticBox(new THREE.Vector3(4, 11, 4), new THREE.Vector3(36 * side, 5.5, -28), steel);
      tower.userData.role = 'landmark';
      this.addCollider(36 * side - 2.2, 36 * side + 2.2, -30.2, -25.8, 11);
      const beacon = this.addStaticBox(new THREE.Vector3(1.2, 2.4, 1.2), new THREE.Vector3(36 * side, 12, -28), cyan, false, false);
      beacon.userData.role = 'emissive';

      const conveyor = this.addStaticBox(new THREE.Vector3(20, 1.4, 3), new THREE.Vector3(20 * side, 0.7, 26), darkSteel);
      conveyor.userData.role = 'landmark';
      this.addCollider(20 * side - 10.2, 20 * side + 10.2, 24.3, 27.7, 1.4);
      const strip = this.addStaticBox(new THREE.Vector3(19, 0.12, 0.5), new THREE.Vector3(20 * side, 1.48, 26), hot, false, false);
      strip.userData.role = 'emissive';
    }

    const archL = this.addStaticBox(new THREE.Vector3(2.2, 8.5, 2.2), new THREE.Vector3(-9, 4.25, -42), steel);
    const archR = this.addStaticBox(new THREE.Vector3(2.2, 8.5, 2.2), new THREE.Vector3(9, 4.25, -42), steel);
    const archTop = this.addStaticBox(new THREE.Vector3(20, 1.6, 2.6), new THREE.Vector3(0, 9, -42), darkSteel);
    for (const m of [archL, archR, archTop]) m.userData.role = 'landmark';
    this.addCollider(-10.2, -7.8, -43.3, -40.7, 8.5);
    this.addCollider(7.8, 10.2, -43.3, -40.7, 8.5);
    this.addCollider(-10.2, 10.2, -43.3, -40.7, 9.8);
  }

  private buildHorrorLandmarks(): void {
    const ash = new THREE.MeshStandardMaterial({ color: 0x4f463b, roughness: 0.98, metalness: 0.02, flatShading: true });
    const bone = new THREE.MeshStandardMaterial({ color: 0x8a7c68, roughness: 0.92, metalness: 0.02, flatShading: true });
    const crimson = new THREE.MeshStandardMaterial({ color: 0x9a2518, emissive: 0xd42b12, emissiveIntensity: 1.5, roughness: 0.45 });
    const sickly = new THREE.MeshStandardMaterial({ color: 0x8fa44b, emissive: 0x6f8c22, emissiveIntensity: 1.1, roughness: 0.5 });

    // Pulsing central monolith surrounded by four weaker obelisks (act III readability landmarks).
    const monolith = this.addStaticBox(new THREE.Vector3(3, 13, 3), new THREE.Vector3(0, 6.5, 0), ash);
    monolith.userData.role = 'landmark';
    this.addCollider(-1.7, 1.7, -1.7, 1.7, 13);
    const heart = this.addStaticBox(new THREE.Vector3(1.2, 3.2, 3.2), new THREE.Vector3(0, 6.5, 0), crimson.clone(), false, false);
    heart.userData.role = 'emissive';
    this.pulseMeshes.push(heart);

    for (const [x, z] of [[-16, -16], [16, -16], [-16, 16], [16, 16], [-38, 0], [38, 0]]) {
      const col = this.addStaticBox(new THREE.Vector3(2.2, 7, 2.2), new THREE.Vector3(x, 3.5, z), bone);
      col.userData.role = 'landmark';
      this.addCollider(x - 1.2, x + 1.2, z - 1.2, z + 1.2, 7);
      const eye = this.addStaticBox(new THREE.Vector3(2.4, 0.6, 2.4), new THREE.Vector3(x, 4.2, z), crimson.clone(), false, false);
      eye.userData.role = 'emissive';
      this.pulseMeshes.push(eye);
    }

    // Ribbed catacomb arches framing the north and south approaches.
    for (const z of [-42, 42]) {
      for (const x of [-14, 14]) {
        const rib = this.addStaticBox(new THREE.Vector3(2.4, 9, 2.4), new THREE.Vector3(x, 4.5, z), ash);
        rib.userData.role = 'landmark';
        this.addCollider(x - 1.3, x + 1.3, z - 1.3, z + 1.3, 9);
      }
      const lintel = this.addStaticBox(new THREE.Vector3(30, 1.4, 2.4), new THREE.Vector3(0, 9.4, z), ash);
      lintel.userData.role = 'landmark';
      this.addCollider(-15.4, 15.4, z - 1.3, z + 1.3, 10.1);
      const rune = this.addStaticBox(new THREE.Vector3(8, 0.2, 0.4), new THREE.Vector3(0, 8.6, z + (z < 0 ? 1.3 : -1.3)), sickly, false, false);
      rune.userData.role = 'emissive';
    }
  }

  private buildCoverAndPillars(): void {
    const rng = mulberry32(this.map.seed ^ 0x51a7);
    const cfg = THEMES[this.map.preset];
    const pillarGeo = new THREE.BoxGeometry(1, 1, 1);
    const pillarMat = new THREE.MeshStandardMaterial({
      color: cfg.pillar, roughness: this.map.preset === 'foundry' ? 0.55 : 0.96,
      metalness: this.map.preset === 'foundry' ? 0.55 : 0.02, flatShading: cfg.flatShading,
    });
    const lowMat = new THREE.MeshStandardMaterial({
      color: cfg.lowCover, roughness: 0.98,
      metalness: this.map.preset === 'foundry' ? 0.35 : 0.01, flatShading: cfg.flatShading,
    });

    const pillarDefs: Array<{ x: number; z: number; sx: number; sy: number; sz: number }> = [];
    const lowDefs: Array<{ x: number; z: number; sx: number; sy: number; sz: number; ry: number }> = [];

    const fixedPillars = [
      [-20, -20, 2.8, 9, 2.8], [20, -20, 2.8, 9, 2.8], [-20, 20, 2.8, 9, 2.8], [20, 20, 2.8, 9, 2.8],
      [-42, -10, 2.2, 7.5, 2.2], [-42, 10, 2.2, 7.5, 2.2], [42, -10, 2.2, 7.5, 2.2], [42, 10, 2.2, 7.5, 2.2],
      [0, -24, 2.4, 7, 2.4], [0, 24, 2.4, 7, 2.4],
    ];
    for (const [x, z, sx, sy, sz] of fixedPillars) {
      pillarDefs.push({ x, z, sx, sy, sz });
      this.addCollider(x - sx / 2, x + sx / 2, z - sz / 2, z + sz / 2, sy);
    }
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + rng() * 0.2;
      const rad = 30 + rng() * 18;
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;
      if (Math.abs(x) < 10 && Math.abs(z) < 10) continue;
      const sx = 1.8 + rng() * 1.6;
      const sz = 1.8 + rng() * 1.6;
      const sy = 5.5 + rng() * 4.5;
      pillarDefs.push({ x, z, sx, sy, sz });
      this.addCollider(x - sx / 2, x + sx / 2, z - sz / 2, z + sz / 2, sy);
    }

    const lowFixed = [
      [-12, 8, 3.2, 1.2, 1.2, 0], [12, 8, 3.2, 1.2, 1.2, 0], [-12, -8, 3.2, 1.2, 1.2, 0], [12, -8, 3.2, 1.2, 1.2, 0],
      [-28, 0, 4.2, 1.2, 1.4, 0.1], [28, 0, 4.2, 1.2, 1.4, -0.1], [0, 28, 1.4, 1.2, 4.2, 0], [0, -28, 1.4, 1.2, 4.2, 0],
      [-18, 34, 3.4, 1.1, 1.2, 0.4], [18, 34, 3.4, 1.1, 1.2, -0.4], [-18, -34, 3.4, 1.1, 1.2, -0.4], [18, -34, 3.4, 1.1, 1.2, 0.4],
    ];
    for (const [x, z, sx, sy, sz, ry] of lowFixed) {
      lowDefs.push({ x, z, sx, sy, sz, ry });
      this.addCollider(x - sx / 2, x + sx / 2, z - sz / 2, z + sz / 2, sy);
    }
    for (let i = 0; i < 16; i++) {
      const a = rng() * Math.PI * 2;
      const rad = 14 + rng() * 30;
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;
      if (Math.hypot(x, z) < 8 || Math.hypot(x, z - 14) < 6) continue;
      const sx = 1.8 + rng() * 2.6;
      const sz = 0.9 + rng() * 1.4;
      const sy = 1.0 + rng() * 0.5;
      const ry = rng() * Math.PI;
      lowDefs.push({ x, z, sx, sy, sz, ry });
      this.addCollider(x - sx / 2, x + sx / 2, z - sz / 2, z + sz / 2, sy);
    }

    this.pillarMesh = new THREE.InstancedMesh(pillarGeo, pillarMat, pillarDefs.length);
    this.pillarMesh.castShadow = true;
    this.pillarMesh.receiveShadow = true;
    this.pillarMesh.userData.role = 'pillar';
    this.pillarMesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    pillarDefs.forEach((d, i) => {
      this.dummy.position.set(d.x, d.sy / 2, d.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(d.sx, d.sy, d.sz);
      this.dummy.updateMatrix();
      this.pillarMesh!.setMatrixAt(i, this.dummy.matrix);
    });
    this.mapGroup.add(this.pillarMesh);

    this.lowCoverMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), lowMat, lowDefs.length);
    this.lowCoverMesh.castShadow = true;
    this.lowCoverMesh.receiveShadow = true;
    this.lowCoverMesh.userData.role = 'low_cover';
    this.lowCoverMesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    lowDefs.forEach((d, i) => {
      this.dummy.position.set(d.x, d.sy / 2, d.z);
      this.dummy.rotation.set(0, d.ry, 0);
      this.dummy.scale.set(d.sx, d.sy, d.sz);
      this.dummy.updateMatrix();
      this.lowCoverMesh!.setMatrixAt(i, this.dummy.matrix);
    });
    this.mapGroup.add(this.lowCoverMesh);
  }

  /** Walkable elevated terraces with sloping ramps and clearly marked dash lanes. */
  private buildElevationAndDashLanes(): void {
    const cfg = THEMES[this.map.preset];
    const platMat = new THREE.MeshStandardMaterial({
      color: cfg.lowCover, roughness: this.map.preset === 'foundry' ? 0.55 : 0.92,
      metalness: this.map.preset === 'foundry' ? 0.45 : 0.04, flatShading: true,
    });
    const rampMat = new THREE.MeshStandardMaterial({
      color: cfg.pillar, roughness: 0.85, metalness: this.map.preset === 'foundry' ? 0.4 : 0.04, flatShading: true,
    });
    const stripeMat = new THREE.MeshStandardMaterial({
      color: this.map.preset === 'horror' ? 0xff6a2a : this.map.preset === 'foundry' ? 0x4fd6ff : 0xffc86a,
      emissive: this.map.preset === 'horror' ? 0xb0280c : this.map.preset === 'foundry' ? 0x1588c0 : 0xa86812,
      emissiveIntensity: 0.9,
      roughness: 0.4,
    });

    const defs: ElevatedPlatform[] = this.map.preset === 'foundry'
      ? [
          { minX: -38, maxX: -24, minZ: -18, maxZ: -4, height: 2.6, rampSide: 'south', rampLen: 7 },
          { minX: 24, maxX: 38, minZ: 4, maxZ: 18, height: 2.6, rampSide: 'north', rampLen: 7 },
        ]
      : this.map.preset === 'horror'
        ? [
            { minX: -34, maxX: -22, minZ: -30, maxZ: -18, height: 2.4, rampSide: 'east', rampLen: 6 },
            { minX: 22, maxX: 34, minZ: 18, maxZ: 30, height: 2.4, rampSide: 'west', rampLen: 6 },
          ]
        : [
            { minX: -36, maxX: -24, minZ: 18, maxZ: 30, height: 2.4, rampSide: 'north', rampLen: 6 },
            { minX: 24, maxX: 36, minZ: -30, maxZ: -18, height: 2.4, rampSide: 'south', rampLen: 6 },
          ];

    for (const p of defs) {
      this.platforms.push(p);
      const w = p.maxX - p.minX;
      const d = p.maxZ - p.minZ;
      const cx = (p.minX + p.maxX) / 2;
      const cz = (p.minZ + p.maxZ) / 2;

      // Flat top slab (visible from above; players traverse via ramp).
      const top = new THREE.Mesh(new THREE.BoxGeometry(w, p.height, d), platMat.clone());
      top.position.set(cx, p.height / 2, cz);
      top.receiveShadow = true;
      top.castShadow = true;
      top.userData.role = 'platform';
      this.mapGroup.add(top);

      // Ramp wedge: incline from 0 at the chosen side to p.height at rampLen inward.
      const rampGeo = new THREE.BufferGeometry();
      const h = p.height;
      const len = p.rampLen;
      let verts: number[];
      if (p.rampSide === 'north' || p.rampSide === 'south') {
        const z0 = p.rampSide === 'north' ? p.minZ : p.maxZ;
        const dir = p.rampSide === 'north' ? 1 : -1;
        const z1 = z0 + dir * len;
        const y0 = 0;
        const y1 = h;
        const x0 = p.minX; const x1 = p.maxX;
        verts = [
          x0, y0, z0, x1, y0, z0, x1, y1, z1,
          x0, y0, z0, x1, y1, z1, x0, y1, z1,
          x0, 0, z0, x0, y1, z1, x0, 0, z1,
          x1, 0, z0, x1, 0, z1, x1, y1, z1,
        ];
      } else {
        const x0 = p.rampSide === 'west' ? p.minX : p.maxX;
        const dir = p.rampSide === 'west' ? 1 : -1;
        const x1 = x0 + dir * len;
        const z0 = p.minZ; const z1 = p.maxZ;
        verts = [
          x0, 0, z0, x0, 0, z1, x1, h, z1,
          x0, 0, z0, x1, h, z1, x1, h, z0,
          x0, 0, z0, x1, h, z0, x1, 0, z0,
          x0, 0, z1, x1, 0, z1, x1, h, z1,
        ];
      }
      rampGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      rampGeo.computeVertexNormals();
      const ramp = new THREE.Mesh(rampGeo, rampMat.clone());
      ramp.receiveShadow = true;
      ramp.castShadow = true;
      ramp.userData.role = 'platform';
      this.mapGroup.add(ramp);

      // Solid edge colliders on the three non-ramp sides (prevents walking through vertical drops).
      const rim = 1.1;
      if (p.rampSide !== 'north') this.addCollider(p.minX, p.maxX, p.minZ, p.minZ + rim, p.height);
      if (p.rampSide !== 'south') this.addCollider(p.minX, p.maxX, p.maxZ - rim, p.maxZ, p.height);
      if (p.rampSide !== 'west') this.addCollider(p.minX, p.minX + rim, p.minZ, p.maxZ, p.height);
      if (p.rampSide !== 'east') this.addCollider(p.maxX - rim, p.maxX, p.minZ, p.maxZ, p.height);
    }

    // Dash lanes: fast directional strips cutting across the flanks.
    const laneDefs = [
      { x: 0, z: -34, halfX: 8, halfZ: 2.2, dx: 1, dz: 0 },
      { x: 0, z: 34, halfX: 8, halfZ: 2.2, dx: -1, dz: 0 },
      { x: -34, z: 0, halfX: 2.2, halfZ: 8, dx: 0, dz: -1 },
      { x: 34, z: 0, halfX: 2.2, halfZ: 8, dx: 0, dz: 1 },
    ];
    for (const l of laneDefs) {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(l.halfX * 2, 0.1, l.halfZ * 2),
        stripeMat.clone(),
      );
      mesh.position.set(l.x, 0.06, l.z);
      mesh.userData.role = 'dashlane';
      this.mapGroup.add(mesh);
      this.dashLanes.push({ ...l, dirX: l.dx, dirZ: l.dz, boost: 18, cooldown: 0, mesh });
    }
  }

  private buildDestructibles(): void {
    const rng = mulberry32(this.map.seed ^ 0xc0de);
    const defs: DestructibleDef[] = [];
    const spots: [number, number][] = [
      [-16, 16], [16, 16], [-16, -16], [16, -16],
      [-30, 8], [30, -8], [8, -30], [-8, 30],
      [-44, 24], [44, -24], [-24, -44], [24, 44],
    ];
    const drops: DestructibleDrop[] = ['health', 'ammo', 'overcharge'];
    for (const [x, z] of spots) {
      const barrel = rng() < 0.38;
      defs.push({
        x: x + (rng() - 0.5) * 2,
        z: z + (rng() - 0.5) * 2,
        s: barrel ? 1.1 : 1.2 + rng() * 0.5,
        hp: barrel ? 28 : 55,
        shape: barrel ? 'barrel' : 'crate',
        drop: barrel ? 'explosive' : drops[Math.floor(rng() * drops.length)],
      });
    }
    for (let i = 0; i < 10; i++) {
      const a = rng() * Math.PI * 2;
      const rad = 18 + rng() * 26;
      const barrel = rng() < 0.45;
      defs.push({
        x: Math.cos(a) * rad,
        z: Math.sin(a) * rad,
        s: barrel ? 1.0 + rng() * 0.3 : 1.0 + rng() * 0.7,
        hp: barrel ? 25 : 45 + rng() * 25,
        shape: barrel ? 'barrel' : 'crate',
        drop: barrel ? (rng() < 0.7 ? 'explosive' : 'ammo') : drops[Math.floor(rng() * drops.length)],
      });
    }

    const cfg = THEMES[this.map.preset];
    this.crateGeo = new THREE.BoxGeometry(1, 1, 1);
    this.crateMat = new THREE.MeshStandardMaterial({
      color: cfg.crate, roughness: 0.9, metalness: 0.04, flatShading: cfg.flatShading,
    });
    this.barrelGeo = new THREE.CylinderGeometry(0.46, 0.46, 1, 10);
    this.barrelMat = new THREE.MeshStandardMaterial({
      color: this.map.preset === 'foundry' ? 0xc05a2a : this.map.preset === 'horror' ? 0x73301e : 0x9a4b27,
      emissive: this.map.preset === 'horror' ? 0x3c0d04 : 0x2a1205,
      emissiveIntensity: 0.7,
      roughness: 0.7, metalness: 0.25, flatShading: true,
    });

    const crateCount = defs.filter((d) => d.shape === 'crate').length;
    const barrelCount = defs.length - crateCount;
    this.crateMesh = new THREE.InstancedMesh(this.crateGeo, this.crateMat, Math.max(1, crateCount));
    this.barrelMesh = new THREE.InstancedMesh(this.barrelGeo, this.barrelMat, Math.max(1, barrelCount));
    for (const m of [this.crateMesh, this.barrelMesh]) {
      m.castShadow = true;
      m.receiveShadow = true;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    }
    this.crateMesh.userData.role = 'crate';
    this.barrelMesh.userData.role = 'barrel';

    let crateIdx = 0;
    let barrelIdx = 0;
    defs.forEach((d, i) => {
      const rotY = rng() * Math.PI;
      const instanceIndex = d.shape === 'crate' ? crateIdx++ : barrelIdx++;
      const colliderIndex = this.addCollider(d.x - d.s / 2, d.x + d.s / 2, d.z - d.s / 2, d.z + d.s / 2, d.s, true, i);
      this.crates.push({
        id: i, x: d.x, z: d.z, size: d.s, rotY, hp: d.hp, maxHp: d.hp,
        alive: true, shape: d.shape, drop: d.drop, colliderIndex, instanceIndex,
      });
      this.setCrateMatrix(i);
    });
    for (const m of [this.crateMesh, this.barrelMesh]) {
      m.instanceMatrix.needsUpdate = true;
      this.mapGroup.add(m);
    }
  }

  private setCrateMatrix(index: number): void {
    const c = this.crates[index];
    if (!c) return;
    const mesh = c.shape === 'crate' ? this.crateMesh : this.barrelMesh;
    if (!mesh) return;
    if (c.alive) {
      this.dummy.position.set(c.x, c.size / 2, c.z);
      this.dummy.rotation.set(0, c.rotY, 0);
      this.dummy.scale.set(c.size, c.size, c.size);
    } else {
      this.dummy.position.set(0, -999, 0);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(0.001, 0.001, 0.001);
    }
    this.dummy.updateMatrix();
    mesh.setMatrixAt(c.instanceIndex, this.dummy.matrix);
    mesh.instanceMatrix.needsUpdate = true;
  }

  private buildJumpPads(): void {
    const padGeo = new THREE.CylinderGeometry(1.8, 2.1, 0.45, 16);
    const padColor = this.map.preset === 'foundry' ? 0x4fd6ff : this.map.preset === 'horror' ? 0xff5a2a : 0xd8a24a;
    const padEmissive = this.map.preset === 'foundry' ? 0x0a5880 : this.map.preset === 'horror' ? 0x6e1408 : 0x7a3c0d;
    const padMat = new THREE.MeshStandardMaterial({ color: padColor, roughness: 0.55, metalness: 0.15, emissive: padEmissive, emissiveIntensity: 0.35 });
    const ringGeo = new THREE.TorusGeometry(1.3, 0.12, 8, 28);
    const ringMat = new THREE.MeshBasicMaterial({ color: padColor });
    const configs = [
      { x: -26, z: 26, force: 16 },
      { x: 26, z: -26, force: 16 },
      { x: -26, z: -26, force: 14 },
      { x: 26, z: 26, force: 14 },
    ];
    for (const cfg of configs) {
      const mesh = new THREE.Mesh(padGeo, padMat.clone());
      mesh.position.set(cfg.x, 0.22, cfg.z);
      mesh.receiveShadow = true;
      mesh.castShadow = true;
      mesh.userData.role = 'jumppad';
      this.mapGroup.add(mesh);
      const ring = new THREE.Mesh(ringGeo, ringMat.clone());
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.34;
      mesh.add(ring);
      this.jumpPads.push({ x: cfg.x, z: cfg.z, radius: 1.7, force: cfg.force, cooldown: 0, mesh });
    }
  }

  get aliveCrateCount(): number {
    let n = 0;
    for (const c of this.crates) if (c.alive) n++;
    return n;
  }

  /** Drain destruction events produced by hits/blasts (ammo/heal/overcharge/explosive drops). */
  popDestructionEvents(): DestructionEvent[] {
    return this.destructionEvents.splice(0, this.destructionEvents.length);
  }

  /** Walkable surface height at a point, including ramps and elevated terraces. */
  groundHeightAt(x: number, z: number): number {
    let best = 0;
    for (const p of this.platforms) {
      if (x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ) continue;
      let h = p.height;
      if (p.rampSide === 'north') h = clamp((z - p.minZ) / p.rampLen, 0, 1) * p.height;
      else if (p.rampSide === 'south') h = clamp((p.maxZ - z) / p.rampLen, 0, 1) * p.height;
      else if (p.rampSide === 'west') h = clamp((x - p.minX) / p.rampLen, 0, 1) * p.height;
      else if (p.rampSide === 'east') h = clamp((p.maxX - x) / p.rampLen, 0, 1) * p.height;
      if (h > best) best = h;
    }
    return best;
  }

  /** Damage a destructible crate/barrel by ray hit location. Returns true if destroyed. */
  damageCrateAt(point: THREE.Vector3, damage: number): boolean {
    let best = -1;
    let bestD = 1.6 * 1.6;
    for (let i = 0; i < this.crates.length; i++) {
      const c = this.crates[i];
      if (!c.alive) continue;
      const dx = point.x - c.x;
      const dz = point.z - c.z;
      const dy = point.y - 0.8;
      const d = dx * dx + dz * dz + dy * dy * 0.3;
      if (d < bestD) { bestD = d; best = i; }
    }
    if (best < 0) return false;
    return this.hitCrate(best, damage);
  }

  /** Damage destructibles inside a blast radius; returns how many were destroyed. */
  explodeCrates(center: THREE.Vector3, radius: number, damage: number): number {
    let destroyed = 0;
    const r2 = radius * radius;
    for (let i = 0; i < this.crates.length; i++) {
      const c = this.crates[i];
      if (!c.alive) continue;
      const dx = c.x - center.x;
      const dz = c.z - center.z;
      const dy = c.size * 0.5 - center.y;
      if (dx * dx + dz * dz + dy * dy * 0.4 > r2) continue;
      const falloff = 1 - Math.sqrt(dx * dx + dz * dz) / Math.max(0.01, radius);
      if (this.hitCrate(i, damage * (0.5 + 0.5 * Math.max(0, falloff)))) destroyed++;
    }
    return destroyed;
  }

  private hitCrate(index: number, damage: number): boolean {
    const c = this.crates[index];
    c.hp -= damage;
    if (c.hp > 0) return false;
    c.alive = false;
    const col = this.colliders[c.colliderIndex];
    if (col) col.height = 0;
    this.setCrateMatrix(index);
    this.destructionEvents.push({
      x: c.x,
      z: c.z,
      drop: c.drop,
      explosive: c.drop === 'explosive' || c.shape === 'barrel',
    });
    return true;
  }

  resetDestructibles(): void {
    for (let i = 0; i < this.crates.length; i++) {
      const c = this.crates[i];
      c.alive = true;
      c.hp = c.maxHp;
      const col = this.colliders[c.colliderIndex];
      if (col) col.height = c.size;
      this.setCrateMatrix(i);
    }
    for (const lane of this.dashLanes) lane.cooldown = 0;
    for (const pad of this.jumpPads) pad.cooldown = 0;
    this.destructionEvents.length = 0;
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  onResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  tick(dt: number, time = 0): void {
    void time;
    this.padSpin += dt;
    this.pulseTime += dt;
    for (const pad of this.jumpPads) {
      pad.cooldown = Math.max(0, pad.cooldown - dt);
      const ring = pad.mesh.children[0] as THREE.Mesh | undefined;
      if (ring) {
        ring.rotation.z += dt * 1.8;
        const s = 1 + Math.sin(this.padSpin * 2.4) * 0.06;
        ring.scale.set(s, s, s);
      }
      const mat = pad.mesh.material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity = 0.25 + (pad.cooldown <= 0 ? 0.35 + Math.sin(this.padSpin * 3) * 0.15 : 0);
    }
    for (const lane of this.dashLanes) {
      lane.cooldown = Math.max(0, lane.cooldown - dt);
      const mat = lane.mesh.material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity = lane.cooldown <= 0 ? 0.7 + Math.sin(this.padSpin * 4) * 0.35 : 0.15;
    }
    if (this.map.preset === 'horror') {
      const flicker = 0.9 + Math.sin(this.pulseTime * 2.3) * 0.05 + Math.sin(this.pulseTime * 9.1) * 0.02;
      this.sun.intensity = (this.readability ? THEMES.horror.sunIntensity : THEMES.horror.sunIntensityReadable) * flicker;
      if (this.rimLights[0]) this.rimLights[0].intensity = 2.0 + Math.sin(this.pulseTime * 1.7) * 0.35;
    }
    for (const mesh of this.pulseMeshes) {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity = 0.9 + Math.sin(this.pulseTime * 2.6) * 0.5;
    }
  }

  /** Returns jump velocity boost when player hits an active pad. */
  tryJumpPad(x: number, z: number, radius: number): number {
    for (const pad of this.jumpPads) {
      if (pad.cooldown > 0) continue;
      const dx = x - pad.x;
      const dz = z - pad.z;
      if (dx * dx + dz * dz <= (pad.radius + radius) * (pad.radius + radius)) {
        pad.cooldown = 1.1;
        return pad.force;
      }
    }
    return 0;
  }

  /** Returns horizontal dash boost when moving through an active dash lane. */
  tryDashLane(x: number, z: number, vx: number, vz: number): { x: number; z: number } | null {
    for (const lane of this.dashLanes) {
      if (lane.cooldown > 0) continue;
      if (Math.abs(x - lane.x) > lane.halfX || Math.abs(z - lane.z) > lane.halfZ) continue;
      const along = vx * lane.dirX + vz * lane.dirZ;
      if (along < 2) continue;
      lane.cooldown = 0.85;
      return { x: lane.dirX * lane.boost, z: lane.dirZ * lane.boost };
    }
    return null;
  }

  /** Circle-vs-AABB XZ resolution with finite guards. Mutates and returns pos. */
  resolveCircle(pos: THREE.Vector3, radius: number): THREE.Vector3 {
    if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) {
      pos.set(0, 1.7, 10);
      return pos;
    }
    pos.x = clamp(pos.x, -ARENA_HALF + radius, ARENA_HALF - radius);
    pos.z = clamp(pos.z, -ARENA_HALF + radius, ARENA_HALF - radius);

    for (let iter = 0; iter < 4; iter++) {
      let moved = false;
      for (const box of this.colliders) {
        // Player feet above a collider's top can walk over it (elevated terrain).
        if (box.height <= 0) continue;
        if (pos.y - PLAYER_EYE > box.height + 0.2) continue;
        const nearestX = clamp(pos.x, box.minX, box.maxX);
        const nearestZ = clamp(pos.z, box.minZ, box.maxZ);
        const dx = pos.x - nearestX;
        const dz = pos.z - nearestZ;
        const distSq = dx * dx + dz * dz;
        if (distSq >= radius * radius) continue;

        if (distSq > 0.000001) {
          const dist = Math.sqrt(distSq);
          const push = radius - dist;
          if (!Number.isFinite(dist) || !Number.isFinite(push)) continue;
          pos.x += (dx / dist) * push;
          pos.z += (dz / dist) * push;
        } else {
          const left = pos.x - box.minX;
          const right = box.maxX - pos.x;
          const down = pos.z - box.minZ;
          const up = box.maxZ - pos.z;
          const minPen = Math.min(left, right, down, up);
          if (minPen === left) pos.x = box.minX - radius;
          else if (minPen === right) pos.x = box.maxX + radius;
          else if (minPen === down) pos.z = box.minZ - radius;
          else pos.z = box.maxZ + radius;
        }
        moved = true;
      }
      if (!moved) break;
    }

    pos.x = clamp(pos.x, -ARENA_HALF + radius, ARENA_HALF - radius);
    pos.z = clamp(pos.z, -ARENA_HALF + radius, ARENA_HALF - radius);
    if (!Number.isFinite(pos.x) || !Number.isFinite(pos.z)) {
      pos.x = 0; pos.z = 10;
    }
    return pos;
  }
}
