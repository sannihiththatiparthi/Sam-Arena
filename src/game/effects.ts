import * as THREE from 'three';
import { clamp } from './types.ts';
import { tex } from './textures.ts';

interface Particle {
  active: boolean;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  life: number;
  maxLife: number;
  gravity: number;
  drag: number;
  size: number;
  spinX: number; spinY: number;
  rotX: number; rotY: number;
  r: number; g: number; b: number;
}

interface ScorchDecal {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
}

interface Shockwave {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  from: number;
  to: number;
}

interface Tracer {
  active: boolean;
  x: number; y: number; z: number;
  // direction/length encoded in matrix scale+quaternion
  qx: number; qy: number; qz: number; qw: number;
  len: number;
  life: number;
  maxLife: number;
  r: number; g: number; b: number;
}

const MAX_PARTICLES = 80;
const MAX_TRACERS = 24;
const MAX_DECALS = 14;
const MAX_SHOCKWAVES = 8;
const DECAL_LIFE = 22;
const _mat = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _color = new THREE.Color();
const _dir = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _tracerAxis = new THREE.Vector3(0, 0, 1);

export class Effects {
  private readonly particles: Particle[] = [];
  private readonly tracers: Tracer[] = [];
  private particleCursor = 0;
  private tracerCursor = 0;
  activeParticleCount = 0;
  activeTracerCount = 0;

  private readonly particleMesh: THREE.InstancedMesh;
  private readonly tracerMesh: THREE.InstancedMesh;
  private readonly particleGeo = new THREE.BoxGeometry(1, 1, 1);
  private readonly tracerGeo = new THREE.BoxGeometry(1, 1, 1);

  private screenShake = 0;
  private hurtVignette = 0;

  // Fixed light pool for explosions (hidden while idle so it costs no shader light slot).
  private readonly explosionLights: { light: THREE.PointLight; life: number; maxLife: number }[] = [];
  // Pooled scorch decals + expanding shockwave rings for rocket/blast craters.
  private readonly decals: ScorchDecal[] = [];
  private readonly shocks: Shockwave[] = [];
  private decalCursor = 0;
  private shockCursor = 0;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private groundAt?: (x: number, z: number) => number;

  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera, groundAt?: (x: number, z: number) => number) {
    this.scene = scene;
    this.camera = camera;
    this.groundAt = groundAt;

    // Per-instance colours come from setColorAt()/InstancedMesh.instanceColor.
    // Do NOT set vertexColors here: BoxGeometry has no colour attribute, which
    // would zero out the instance tint and render particles/tracers black.
    const pMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 1,
      depthWrite: false,
    });
    this.particleMesh = new THREE.InstancedMesh(this.particleGeo, pMat, MAX_PARTICLES);
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particleMesh.castShadow = false;
    this.particleMesh.receiveShadow = false;
    this.particleMesh.frustumCulled = false;
    this.particleMesh.count = MAX_PARTICLES;
    scene.add(this.particleMesh);

    const tMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.tracerMesh = new THREE.InstancedMesh(this.tracerGeo, tMat, MAX_TRACERS);
    this.tracerMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.tracerMesh.castShadow = false;
    this.tracerMesh.receiveShadow = false;
    this.tracerMesh.frustumCulled = false;
    this.tracerMesh.count = MAX_TRACERS;
    scene.add(this.tracerMesh);

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
        life: 0, maxLife: 1, gravity: 0, drag: 0, size: 0.05,
        spinX: 0, spinY: 0, rotX: 0, rotY: 0, r: 1, g: 1, b: 1,
      });
      this.hideParticle(i);
    }
    for (let i = 0; i < MAX_TRACERS; i++) {
      this.tracers.push({
        active: false, x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1,
        len: 1, life: 0, maxLife: 0.06, r: 1, g: 1, b: 1,
      });
      this.hideTracer(i);
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    this.tracerMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    if (this.tracerMesh.instanceColor) this.tracerMesh.instanceColor.needsUpdate = true;

    // Scorch decals: shared PBR-friendly soot splat texture, one unique mesh each for opacity fade.
    const decalGeo = new THREE.PlaneGeometry(1, 1);
    const decalMap = tex('scorch');
    for (let i = 0; i < MAX_DECALS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: decalMap,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        color: 0xe8ddd0,
      });
      const mesh = new THREE.Mesh(decalGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.renderOrder = 2;
      mesh.visible = false;
      scene.add(mesh);
      this.decals.push({ active: false, mesh, mat, life: 0, maxLife: DECAL_LIFE });
    }

    // Shockwave rings: additive expanding torus-like ground rings.
    const shockGeo = new THREE.RingGeometry(0.74, 1, 44);
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffcf8a,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(shockGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      mesh.renderOrder = 3;
      scene.add(mesh);
      this.shocks.push({ active: false, mesh, mat, life: 0, maxLife: 0.32, from: 0.5, to: 4 });
    }

    // One pooled explosion flash light, reused by every blast so concurrent rockets
    // can never grow the scene's light count over a run.
    const blastLight = new THREE.PointLight(0xffaa55, 0, 18);
    blastLight.visible = false;
    scene.add(blastLight);
    this.explosionLights.push({ light: blastLight, life: 0, maxLife: 0.22 });
  }

  reset(): void {
    for (const d of this.decals) {
      d.active = false;
      d.life = 0;
      d.mesh.visible = false;
    }
    for (const s of this.shocks) {
      s.active = false;
      s.life = 0;
      s.mesh.visible = false;
    }
    this.decalCursor = 0;
    this.shockCursor = 0;
    for (let i = 0; i < this.particles.length; i++) {
      this.particles[i].active = false;
      this.hideParticle(i);
    }
    for (let i = 0; i < this.tracers.length; i++) {
      this.tracers[i].active = false;
      this.hideTracer(i);
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    this.tracerMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    if (this.tracerMesh.instanceColor) this.tracerMesh.instanceColor.needsUpdate = true;

    for (const l of this.explosionLights) { l.life = 0; l.light.intensity = 0; l.light.visible = false; }
    this.screenShake = 0;
    this.hurtVignette = 0;
    this.particleCursor = 0;
    this.tracerCursor = 0;
    this.activeParticleCount = 0;
    this.activeTracerCount = 0;
  }

  addScreenShake(amount: number): void {
    this.screenShake = Math.min(1.2, this.screenShake + amount);
  }

  addHurt(amount: number): void {
    this.hurtVignette = Math.min(1, this.hurtVignette + amount);
  }

  getHurtIntensity(): number {
    return this.hurtVignette;
  }

  muzzleFlash(worldPos: THREE.Vector3, color: number): void {
    // Keep small to avoid fill-rate spikes during rapid fire.
    this.spawnBurst(worldPos, 2, {
      color,
      speed: 1.2,
      speedVariance: 0.8,
      life: 0.06,
      lifeVariance: 0.03,
      size: 0.055,
      sizeVariance: 0.02,
      gravity: 0,
      drag: 2,
      emissive: color,
      emissiveIntensity: 1,
      yBias: 0,
    });
  }

  impactSparks(pos: THREE.Vector3, normal: THREE.Vector3, color = 0xffe6a0, red = false): void {
    for (let i = 0; i < 4; i++) {
      _dir.set(
        normal.x + (Math.random() - 0.5) * 1.4,
        normal.y + (Math.random() - 0.5) * 1.0 + (red ? 0.6 : 0),
        normal.z + (Math.random() - 0.5) * 1.4,
      ).normalize();
      const speed = 2 + Math.random() * 3.5;
      this.spawnParticle(pos.x, pos.y, pos.z, _dir.x * speed, _dir.y * speed, _dir.z * speed, {
        color,
        life: 0.16 + Math.random() * 0.14,
        size: 0.035 + Math.random() * 0.025,
        gravity: 8,
        drag: 1.5,
      });
    }
  }

  bloodBurst(pos: THREE.Vector3, color = 0xc4483a): void {
    for (let i = 0; i < 6; i++) {
      _dir.set(
        (Math.random() - 0.5) * 2,
        Math.random() * 1.6 + 0.3,
        (Math.random() - 0.5) * 2,
      ).normalize();
      const speed = 1.5 + Math.random() * 3.0;
      this.spawnParticle(pos.x, pos.y, pos.z, _dir.x * speed, _dir.y * speed, _dir.z * speed, {
        color,
        life: 0.3 + Math.random() * 0.25,
        size: 0.07 + Math.random() * 0.06,
        gravity: 10,
        drag: 0.5,
      });
    }
  }

  explosion(pos: THREE.Vector3, radius = 2.4): void {
    const groundY = this.groundYAt(pos.x, pos.z, pos.y - 0.65);
    // Fire core
    this.spawnBurst(pos, 12, {
      color: 0xffb04a,
      speed: 5,
      speedVariance: 4,
      life: 0.32,
      lifeVariance: 0.2,
      size: 0.2,
      sizeVariance: 0.14,
      gravity: 4,
      drag: 1.5,
      emissive: 0xff7a2a,
      emissiveIntensity: 1,
      yBias: 0.6,
    });
    // Dark smoke
    this.spawnBurst(pos, 6, {
      color: 0x6a5a45,
      speed: 2.2,
      speedVariance: 1.8,
      life: 0.55,
      lifeVariance: 0.3,
      size: 0.24,
      sizeVariance: 0.14,
      gravity: -0.5,
      drag: 1.2,
      emissive: 0x6a5a45,
      emissiveIntensity: 1,
      yBias: 1.0,
    });
    // Sparks
    this.spawnBurst(pos, 8, {
      color: 0xffe08a,
      speed: 7,
      speedVariance: 4,
      life: 0.22,
      lifeVariance: 0.16,
      size: 0.045,
      sizeVariance: 0.025,
      gravity: 10,
      drag: 0.8,
      emissive: 0xffe08a,
      emissiveIntensity: 1,
      yBias: 0.8,
    });

    // Light flash: reuse the most-expired pooled light (newest blast wins).
    let lightEntry = this.explosionLights[0];
    for (const l of this.explosionLights) if (l.life < lightEntry.life) lightEntry = l;
    if (!lightEntry) {
      const light = new THREE.PointLight(0xffaa55, 0, 18);
      this.scene.add(light);
      lightEntry = { light, life: 0, maxLife: 0.2 };
      this.explosionLights.push(lightEntry);
    }
    lightEntry.light.position.copy(pos);
    lightEntry.light.position.y = Math.max(groundY + 1, pos.y);
    lightEntry.light.intensity = 10;
    lightEntry.light.color.setHex(0xffaa55);
    lightEntry.light.visible = true;
    lightEntry.life = 0.22;
    lightEntry.maxLife = 0.22;

    // Blast crater: expanding shockwave ring + lingering scorch decal on the floor.
    this.spawnShockwave(pos.x, groundY, pos.z, radius * 1.35, 0xffb060);
    this.spawnScorch(pos.x + (Math.random() - 0.5) * radius * 0.25, groundY, pos.z + (Math.random() - 0.5) * radius * 0.25, radius * 1.15);

    this.addScreenShake(0.35);
  }

  /** Resolve floor height under a blast (falls back to a flat estimate). */
  private groundYAt(x: number, z: number, fallback: number): number {
    if (this.groundAt) return this.groundAt(x, z);
    return Math.max(-1.5, fallback);
  }

  spawnShockwave(x: number, y: number, z: number, radius: number, color = 0xffb060): void {
    const s = this.shocks[this.shockCursor];
    this.shockCursor = (this.shockCursor + 1) % MAX_SHOCKWAVES;
    s.active = true;
    s.life = 0.34;
    s.maxLife = 0.34;
    s.from = Math.min(0.55, radius * 0.25);
    s.to = Math.max(0.8, radius);
    s.mat.color.setHex(color);
    s.mesh.position.set(x, y + 0.07, z);
    s.mesh.scale.setScalar(s.from);
    s.mesh.visible = true;
  }

  spawnScorch(x: number, y: number, z: number, radius: number): void {
    const d = this.decals[this.decalCursor];
    this.decalCursor = (this.decalCursor + 1) % MAX_DECALS;
    d.active = true;
    d.life = DECAL_LIFE;
    d.maxLife = DECAL_LIFE;
    d.mesh.position.set(x, y + 0.035, z);
    d.mesh.rotation.z = Math.random() * Math.PI * 2;
    d.mesh.scale.setScalar(Math.max(1, radius));
    d.mesh.visible = true;
    d.mat.opacity = 0.82;
  }

  spawnBulletTracer(from: THREE.Vector3, to: THREE.Vector3, color = 0xfff0b0): void {
    _dir.subVectors(to, from);
    const len = _dir.length();
    if (len < 0.001) return;
    _dir.multiplyScalar(1 / len);
    _mid.copy(from).addScaledVector(_dir, len * 0.5);

    // Recycle oldest slot (ring cursor) when pool is full.
    const i = this.tracerCursor;
    this.tracerCursor = (this.tracerCursor + 1) % MAX_TRACERS;
    const t = this.tracers[i];
    if (!t.active) this.activeTracerCount += 1;
    t.active = true;
    t.x = _mid.x; t.y = _mid.y; t.z = _mid.z;
    t.life = 0.06;
    t.maxLife = 0.06;
    // Full-length beam from the muzzle to the impact so the shot reads on screen;
    // the origin now sits ahead of the viewmodel, so this no longer clips the camera.
    t.len = Math.min(len, 110);
    _color.setHex(color);
    t.r = _color.r; t.g = _color.g; t.b = _color.b;

    // Orient box so local Z aligns with tracer direction.
    _quat.setFromUnitVectors(_tracerAxis, _dir);
    t.qx = _quat.x; t.qy = _quat.y; t.qz = _quat.z; t.qw = _quat.w;

    this.writeTracerMatrix(i);
    this.tracerMesh.setColorAt(i, _color);
    if (this.tracerMesh.instanceColor) this.tracerMesh.instanceColor.needsUpdate = true;
    this.tracerMesh.instanceMatrix.needsUpdate = true;
  }

  private spawnBurst(origin: THREE.Vector3, count: number, opts: {
    color: number; speed: number; speedVariance: number; life: number; lifeVariance: number;
    size: number; sizeVariance: number; gravity: number; drag: number; emissive: number; emissiveIntensity: number; yBias: number;
  }): void {
    for (let i = 0; i < count; i++) {
      _dir.set(
        (Math.random() - 0.5) * 2,
        (Math.random() - 0.2) * 2 + opts.yBias,
        (Math.random() - 0.5) * 2,
      ).normalize();
      const speed = opts.speed + Math.random() * opts.speedVariance;
      this.spawnParticle(origin.x, origin.y, origin.z, _dir.x * speed, _dir.y * speed, _dir.z * speed, {
        color: opts.color,
        life: opts.life + Math.random() * opts.lifeVariance,
        size: opts.size + Math.random() * opts.sizeVariance,
        gravity: opts.gravity,
        drag: opts.drag,
      });
    }
  }

  private spawnParticle(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    opts: { color: number; life: number; size: number; gravity: number; drag: number },
  ): void {
    // Fixed pool: recycle oldest slot via ring cursor when full.
    const i = this.particleCursor;
    this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
    const p = this.particles[i];
    if (!p.active) this.activeParticleCount += 1;
    p.active = true;
    p.x = x; p.y = y; p.z = z;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.life = opts.life;
    p.maxLife = opts.life;
    p.gravity = opts.gravity;
    p.drag = opts.drag;
    p.size = opts.size;
    p.spinX = (Math.random() - 0.5) * 8;
    p.spinY = (Math.random() - 0.5) * 8;
    p.rotX = Math.random() * Math.PI;
    p.rotY = Math.random() * Math.PI;
    _color.setHex(opts.color);
    p.r = _color.r; p.g = _color.g; p.b = _color.b;

    this.writeParticleMatrix(i);
    this.particleMesh.setColorAt(i, _color);
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    this.particleMesh.instanceMatrix.needsUpdate = true;
  }

  private hideParticle(i: number): void {
    _mat.makeScale(0, 0, 0);
    this.particleMesh.setMatrixAt(i, _mat);
  }

  private hideTracer(i: number): void {
    _mat.makeScale(0, 0, 0);
    this.tracerMesh.setMatrixAt(i, _mat);
  }

  private readonly _euler = new THREE.Euler();

  private writeParticleMatrix(i: number): void {
    const p = this.particles[i];
    const t = clamp(p.life / p.maxLife, 0, 1);
    const s = p.size * (0.25 + 0.75 * t);
    _pos.set(p.x, p.y, p.z);
    this._euler.set(p.rotX, p.rotY, 0);
    _quat.setFromEuler(this._euler);
    _scale.set(s, s, s);
    _mat.compose(_pos, _quat, _scale);
    this.particleMesh.setMatrixAt(i, _mat);
    // Fade by darkening color (single shared material can't have per-instance alpha).
    _color.setRGB(p.r * t, p.g * t, p.b * t);
    this.particleMesh.setColorAt(i, _color);
  }

  private writeTracerMatrix(i: number): void {
    const t = this.tracers[i];
    const fade = clamp(t.life / t.maxLife, 0, 1);
    _pos.set(t.x, t.y, t.z);
    _quat.set(t.qx, t.qy, t.qz, t.qw);
    _scale.set(0.022, 0.022, t.len * (0.4 + 0.6 * fade));
    _mat.compose(_pos, _quat, _scale);
    this.tracerMesh.setMatrixAt(i, _mat);
    _color.setRGB(t.r * fade, t.g * fade, t.b * fade);
    this.tracerMesh.setColorAt(i, _color);
  }

  update(dt: number): void {
    let particleDirty = false;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this.activeParticleCount -= 1;
        this.hideParticle(i);
        particleDirty = true;
        continue;
      }
      p.vy -= p.gravity * dt;
      const damp = Math.exp(-p.drag * dt);
      p.vx *= damp;
      p.vy *= damp;
      p.vz *= damp;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rotX += p.spinX * dt;
      p.rotY += p.spinY * dt;

      const floor = this.groundAt ? this.groundAt(p.x, p.z) + 0.04 : 0.05;
      if (p.y < floor) {
        p.y = floor;
        p.vy *= -0.2;
        p.vx *= 0.7;
        p.vz *= 0.7;
      }

      this.writeParticleMatrix(i);
      particleDirty = true;
    }
    if (particleDirty) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
      if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    }

    let tracerDirty = false;
    for (let i = 0; i < this.tracers.length; i++) {
      const t = this.tracers[i];
      if (!t.active) continue;
      t.life -= dt;
      if (t.life <= 0) {
        t.active = false;
        this.activeTracerCount -= 1;
        this.hideTracer(i);
        tracerDirty = true;
        continue;
      }
      this.writeTracerMatrix(i);
      tracerDirty = true;
    }
    if (tracerDirty) {
      this.tracerMesh.instanceMatrix.needsUpdate = true;
      if (this.tracerMesh.instanceColor) this.tracerMesh.instanceColor.needsUpdate = true;
    }

    for (const l of this.explosionLights) {
      if (l.life <= 0) continue;
      l.life -= dt;
      const k = clamp(l.life / l.maxLife, 0, 1);
      l.light.intensity = 10 * k * k;
      if (l.life <= 0) { l.light.intensity = 0; l.light.visible = false; }
    }

    for (const d of this.decals) {
      if (!d.active) continue;
      d.life -= dt;
      if (d.life <= 0) {
        d.active = false;
        d.mesh.visible = false;
        continue;
      }
      // Hold full strength, then fade out over the last 4 seconds.
      const fade = clamp(d.life / 4, 0, 1);
      d.mat.opacity = 0.82 * Math.min(1, fade);
    }

    for (const s of this.shocks) {
      if (!s.active) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      const t = 1 - s.life / s.maxLife;
      const ease = 1 - (1 - t) * (1 - t);
      s.mesh.scale.setScalar(s.from + (s.to - s.from) * ease);
      s.mat.opacity = (1 - t) * (1 - t) * 0.9;
    }

    // Screen shake decay
    this.screenShake = Math.max(0, this.screenShake - dt * 1.8);
    this.hurtVignette = Math.max(0, this.hurtVignette - dt * 1.5);
  }

  applyCameraShake(targetFov: number, dt: number): void {
    // Frame-rate independent FOV easing (sprint kick eases out on trigger cancel).
    // Only touch the projection matrix on frames where the FOV actually changes.
    const current = this.camera.fov;
    if (current !== targetFov) {
      const next = current + (targetFov - current) * (1 - Math.exp(-dt * 8));
      const fov = Math.abs(targetFov - next) < 0.005 ? targetFov : next;
      if (fov !== current) {
        this.camera.fov = fov;
        this.camera.updateProjectionMatrix();
      }
    }

    // Shake
    if (this.screenShake > 0.001) {
      const s = this.screenShake * this.screenShake;
      this.camera.position.x += (Math.random() - 0.5) * 0.08 * s;
      this.camera.position.y += (Math.random() - 0.5) * 0.06 * s;
      this.camera.rotation.z = (Math.random() - 0.5) * 0.01 * s;
    } else {
      this.camera.rotation.z = 0;
    }
  }
}
