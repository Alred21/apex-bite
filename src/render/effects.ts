import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { KART_DIMENSIONS, KART_WHEEL_GEOMETRY } from '../simulation/kart-parameters';
import type { PracticeMode, SessionSnapshot } from '../simulation/types';
import type { GraphicsQuality } from './graphics';

export function shouldUseSelectiveBloom(quality: GraphicsQuality): boolean {
  return quality === 'High';
}

/**
 * High-tier selective HDR bloom post-processing pipeline.
 * Threshold 1.05 keeps non-emissive bodywork, barriers, and concrete bloom-free
 * while giving HDR emissive LEDs (> 1.0) a crisp motorsport glow.
 */
export class SelectiveBloomPipeline {
  private readonly renderTarget: THREE.WebGLRenderTarget;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly outputPass: OutputPass;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    width: number,
    height: number,
    pixelRatio: number,
  ) {
    const safeW = Math.max(1, Math.floor(width));
    const safeH = Math.max(1, Math.floor(height));
    const safePr = Math.max(0.5, pixelRatio);

    this.renderTarget = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(safeW * safePr)),
      Math.max(1, Math.floor(safeH * safePr)),
      {
        type: THREE.HalfFloatType,
        samples: 0,
      },
    );

    this.composer = new EffectComposer(renderer, this.renderTarget);
    this.composer.setPixelRatio(safePr);
    this.composer.setSize(safeW, safeH);

    this.composer.addPass(new RenderPass(scene, camera));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(safeW, safeH), 0.32, 0.38, 1.05);
    this.composer.addPass(this.bloomPass);
    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);
  }

  public render(): void {
    this.composer.render();
  }

  public resize(width: number, height: number, pixelRatio: number): void {
    const safeW = Math.max(1, Math.floor(width));
    const safeH = Math.max(1, Math.floor(height));
    const safePr = Math.max(0.5, pixelRatio);
    this.composer.setPixelRatio(safePr);
    this.composer.setSize(safeW, safeH);
    this.bloomPass.resolution.set(safeW, safeH);
  }

  public dispose(): void {
    this.bloomPass.dispose();
    this.outputPass.dispose();
    this.composer.dispose();
    this.renderTarget.dispose();
  }
}

const PARTICLE_VERTEX_SHADER = `
attribute float aAlpha;
attribute float aSize;
uniform float uPixelRatio;
varying vec3 vColor;
varying float vAlpha;

void main() {
  vColor = color;
  vAlpha = aAlpha;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = aSize * uPixelRatio * (260.0 / max(1.0, -mvPosition.z));
}
`;

const PARTICLE_FRAGMENT_SHADER = `
varying vec3 vColor;
varying float vAlpha;

void main() {
  vec2 uv = gl_PointCoord - vec2(0.5);
  float dist = length(uv) * 2.0;
  if (dist > 1.0) discard;
  float falloff = smoothstep(1.0, 0.08, dist);
  gl_FragColor = vec4(vColor, vAlpha * falloff * falloff);
}
`;

/**
 * Fixed-capacity zero-allocation pooled particle system backed by a single THREE.Points draw call.
 * Emits subtle low-lying rear-tire rubber scrub dust and brief Barrier-graze scuff puffs
 * on Balanced and High tiers while staying hidden and allocation-free in Performance.
 */
export class KartParticleSystem {
  public readonly capacity: number;
  public readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;

  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly alphas: Float32Array;
  private readonly sizes: Float32Array;

  private readonly velocities: Float32Array;
  private readonly ages: Float32Array;
  private readonly lifetimes: Float32Array;
  private readonly baseAlphas: Float32Array;
  private readonly baseSizes: Float32Array;

  private readonly posAttr: THREE.BufferAttribute;
  private readonly colorAttr: THREE.BufferAttribute;
  private readonly alphaAttr: THREE.BufferAttribute;
  private readonly sizeAttr: THREE.BufferAttribute;

  private activeCount = 0;
  private lastElapsed: number | undefined;
  private lastPosX = 0;
  private lastPosZ = 0;
  private lastBarrierContactCount = 0;
  private lastMode: PracticeMode | null = null;
  private scrubAccumulator = 0;
  private grazeAccumulator = 0;
  private prngState = 0x51a7f329;

  constructor(capacity = 128) {
    this.capacity = Math.max(1, Math.floor(capacity));

    this.positions = new Float32Array(this.capacity * 3);
    this.colors = new Float32Array(this.capacity * 3);
    this.alphas = new Float32Array(this.capacity);
    this.sizes = new Float32Array(this.capacity);

    this.velocities = new Float32Array(this.capacity * 3);
    this.ages = new Float32Array(this.capacity);
    this.lifetimes = new Float32Array(this.capacity);
    this.baseAlphas = new Float32Array(this.capacity);
    this.baseSizes = new Float32Array(this.capacity);

    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colorAttr = new THREE.BufferAttribute(this.colors, 3);
    this.colorAttr.setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr = new THREE.BufferAttribute(this.alphas, 1);
    this.alphaAttr.setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr = new THREE.BufferAttribute(this.sizes, 1);
    this.sizeAttr.setUsage(THREE.DynamicDrawUsage);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', this.posAttr);
    geometry.setAttribute('color', this.colorAttr);
    geometry.setAttribute('aAlpha', this.alphaAttr);
    geometry.setAttribute('aSize', this.sizeAttr);
    geometry.setDrawRange(0, 0);

    const pixelRatio =
      typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

    const material = new THREE.ShaderMaterial({
      uniforms: {
        uPixelRatio: { value: pixelRatio },
      },
      vertexShader: PARTICLE_VERTEX_SHADER,
      fragmentShader: PARTICLE_FRAGMENT_SHADER,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
    });

    this.points = new THREE.Points(geometry, material);
    this.points.name = 'KartDynamicParticles';
    this.points.frustumCulled = false;
  }

  public getActiveParticleCount(): number {
    return this.activeCount;
  }

  public setPixelRatio(pixelRatio: number): void {
    this.points.material.uniforms.uPixelRatio.value = Math.max(0.5, pixelRatio);
  }

  public clear(): void {
    this.activeCount = 0;
    this.scrubAccumulator = 0;
    this.grazeAccumulator = 0;
    this.points.geometry.setDrawRange(0, 0);
  }

  public update(snapshot: SessionSnapshot, enabled: boolean): void {
    if (!enabled) {
      if (this.activeCount > 0) this.clear();
      this.points.visible = false;
      this.lastElapsed = snapshot.elapsedSeconds;
      this.lastPosX = snapshot.kart.position.x;
      this.lastPosZ = snapshot.kart.position.z;
      this.lastBarrierContactCount = snapshot.kart.barrierContactCount;
      this.lastMode = snapshot.mode;
      return;
    }

    this.points.visible = true;
    const { kart, elapsedSeconds } = snapshot;

    const jumpDist =
      this.lastElapsed !== undefined
        ? Math.hypot(kart.position.x - this.lastPosX, kart.position.z - this.lastPosZ)
        : 0;
    const isReset =
      this.lastElapsed === undefined ||
      elapsedSeconds < this.lastElapsed ||
      jumpDist > 3.0 ||
      (this.lastMode !== null && snapshot.mode !== this.lastMode);

    if (isReset) {
      this.clear();
      this.lastElapsed = elapsedSeconds;
      this.lastPosX = kart.position.x;
      this.lastPosZ = kart.position.z;
      this.lastBarrierContactCount = kart.barrierContactCount;
      this.lastMode = snapshot.mode;
      return;
    }

    const dt = Math.min(0.1, Math.max(0, elapsedSeconds - (this.lastElapsed ?? elapsedSeconds)));
    this.lastElapsed = elapsedSeconds;
    this.lastPosX = kart.position.x;
    this.lastPosZ = kart.position.z;
    this.lastMode = snapshot.mode;

    // Step active particles in place and compact expired entries with O(1) swap-with-last
    let i = 0;
    while (i < this.activeCount) {
      const nextAge = this.ages[i] + dt;
      const life = this.lifetimes[i];
      if (nextAge >= life) {
        const last = this.activeCount - 1;
        if (i !== last) {
          this.copySlot(last, i);
        }
        this.activeCount = last;
        continue;
      }

      this.ages[i] = nextAge;
      const pIdx = i * 3;
      const drag = Math.max(0, 1 - dt * 3.2);
      this.velocities[pIdx] *= drag;
      this.velocities[pIdx + 1] = Math.max(0.02, this.velocities[pIdx + 1] * drag);
      this.velocities[pIdx + 2] *= drag;

      this.positions[pIdx] += this.velocities[pIdx] * dt;
      this.positions[pIdx + 1] += this.velocities[pIdx + 1] * dt;
      this.positions[pIdx + 2] += this.velocities[pIdx + 2] * dt;

      const tNorm = nextAge / life;
      const fade = 1 - tNorm;
      this.alphas[i] = this.baseAlphas[i] * fade * fade;
      this.sizes[i] = this.baseSizes[i] * (1 + tNorm * 0.85);
      i += 1;
    }

    const cosH = Math.cos(kart.headingRad);
    const sinH = Math.sin(kart.headingRad);
    const rightX = -sinH;
    const rightZ = cosH;

    // 1. Subtle low-lying rear-tire rubber scrub dust
    const scrubMetric = Math.max(kart.axleScrub, kart.slipRatio);
    if (Math.abs(kart.speedMps) > 2.5 && scrubMetric > 0.28 && dt > 0) {
      const rate = 24 + scrubMetric * 28;
      if (this.scrubAccumulator === 0) {
        this.scrubAccumulator = 0.65;
      }
      this.scrubAccumulator = Math.min(4, this.scrubAccumulator + dt * rate);
      const rearX = kart.position.x + cosH * (KART_WHEEL_GEOMETRY.rearAxleMeters - 0.08);
      const rearZ = kart.position.z + sinH * (KART_WHEEL_GEOMETRY.rearAxleMeters - 0.08);
      const alpha = Math.min(0.38, 0.16 + (scrubMetric - 0.28) * 0.28);

      while (this.scrubAccumulator >= 1) {
        this.scrubAccumulator -= 1;
        const sideSign = this.nextRandom() > 0.5 ? 1 : -1;
        const trackOffset = sideSign * KART_WHEEL_GEOMETRY.rearTrackHalfMeters;
        const jitterAlong = (this.nextRandom() - 0.5) * 0.12;
        const jitterAcross = (this.nextRandom() - 0.5) * 0.10;
        const px = rearX + rightX * (trackOffset + jitterAcross) + cosH * jitterAlong;
        const pz = rearZ + rightZ * (trackOffset + jitterAcross) + sinH * jitterAlong;
        const py = 0.045 + this.nextRandom() * 0.045;
        const vx = -cosH * kart.speedMps * 0.08 + (this.nextRandom() - 0.5) * 0.35;
        const vy = 0.14 + this.nextRandom() * 0.16;
        const vz = -sinH * kart.speedMps * 0.08 + (this.nextRandom() - 0.5) * 0.35;

        // Warm-grey subtle rubber dust
        const shade = 0.52 + this.nextRandom() * 0.12;
        this.spawnParticle(
          px,
          py,
          pz,
          vx,
          vy,
          vz,
          shade * 1.03,
          shade * 1.0,
          shade * 0.94,
          alpha,
          0.20 + this.nextRandom() * 0.12,
          0.28 + this.nextRandom() * 0.18,
        );
      }
    } else {
      this.scrubAccumulator = 0;
    }

    // 2. Brief Barrier-graze scuff puffs
    const contactIncremented = kart.barrierContactCount > this.lastBarrierContactCount;
    this.lastBarrierContactCount = kart.barrierContactCount;

    if (contactIncremented || (kart.barrierContact && Math.abs(kart.speedMps) > 1.2)) {
      const burstCount = contactIncremented ? 5 : 0;
      if (kart.barrierContact && Math.abs(kart.speedMps) > 1.2) {
        this.grazeAccumulator = Math.min(3, this.grazeAccumulator + dt * 20);
      }
      const emitCount = burstCount + Math.floor(this.grazeAccumulator);
      this.grazeAccumulator -= Math.floor(this.grazeAccumulator);

      const sideSign = kart.steerAngleRad >= 0 ? -1 : 1;
      for (let k = 0; k < emitCount; k++) {
        const along = (this.nextRandom() - 0.5) * 0.75;
        const px = kart.position.x + cosH * along + rightX * sideSign * KART_DIMENSIONS.halfWidthMeters;
        const pz = kart.position.z + sinH * along + rightZ * sideSign * KART_DIMENSIONS.halfWidthMeters;
        const py = 0.09 + this.nextRandom() * 0.09;
        const vx = rightX * sideSign * -(0.4 + this.nextRandom() * 0.8) + (this.nextRandom() - 0.5) * 0.4;
        const vy = 0.25 + this.nextRandom() * 0.35;
        const vz = rightZ * sideSign * -(0.4 + this.nextRandom() * 0.8) + (this.nextRandom() - 0.5) * 0.4;

        // Mix cool-grey, HDPE crimson, and HDPE white scuff flecks
        const tintPick = this.nextRandom();
        let r = 0.68;
        let g = 0.71;
        let b = 0.75;
        if (tintPick < 0.28) {
          r = 0.82;
          g = 0.16;
          b = 0.20;
        } else if (tintPick < 0.56) {
          r = 0.88;
          g = 0.88;
          b = 0.86;
        }

        this.spawnParticle(
          px,
          py,
          pz,
          vx,
          vy,
          vz,
          r,
          g,
          b,
          0.36,
          0.16 + this.nextRandom() * 0.12,
          0.22 + this.nextRandom() * 0.16,
        );
      }
    } else {
      this.grazeAccumulator = 0;
    }

    this.points.geometry.setDrawRange(0, this.activeCount);
    this.posAttr.needsUpdate = true;
    this.colorAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
  }

  public dispose(): void {
    this.points.geometry.dispose();
    this.points.material.dispose();
  }

  private nextRandom(): number {
    this.prngState = (Math.imul(this.prngState, 1664525) + 1013904223) >>> 0;
    return this.prngState / 4294967296;
  }

  private spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    r: number,
    g: number,
    b: number,
    alpha: number,
    size: number,
    lifetime: number,
  ): void {
    let slot: number;
    if (this.activeCount < this.capacity) {
      slot = this.activeCount;
      this.activeCount += 1;
    } else {
      // Replace oldest-aged slot when at full capacity without exceeding pool size
      slot = 0;
      let maxRatio = -1;
      for (let i = 0; i < this.capacity; i++) {
        const ratio = this.ages[i] / this.lifetimes[i];
        if (ratio > maxRatio) {
          maxRatio = ratio;
          slot = i;
        }
      }
    }

    const pIdx = slot * 3;
    this.positions[pIdx] = x;
    this.positions[pIdx + 1] = y;
    this.positions[pIdx + 2] = z;

    this.velocities[pIdx] = vx;
    this.velocities[pIdx + 1] = vy;
    this.velocities[pIdx + 2] = vz;

    this.colors[pIdx] = r;
    this.colors[pIdx + 1] = g;
    this.colors[pIdx + 2] = b;

    this.alphas[slot] = alpha;
    this.sizes[slot] = size;
    this.ages[slot] = 0;
    this.lifetimes[slot] = lifetime;
    this.baseAlphas[slot] = alpha;
    this.baseSizes[slot] = size;
  }

  private copySlot(src: number, dst: number): void {
    const sp = src * 3;
    const dp = dst * 3;
    this.positions[dp] = this.positions[sp];
    this.positions[dp + 1] = this.positions[sp + 1];
    this.positions[dp + 2] = this.positions[sp + 2];

    this.velocities[dp] = this.velocities[sp];
    this.velocities[dp + 1] = this.velocities[sp + 1];
    this.velocities[dp + 2] = this.velocities[sp + 2];

    this.colors[dp] = this.colors[sp];
    this.colors[dp + 1] = this.colors[sp + 1];
    this.colors[dp + 2] = this.colors[sp + 2];

    this.alphas[dst] = this.alphas[src];
    this.sizes[dst] = this.sizes[src];
    this.ages[dst] = this.ages[src];
    this.lifetimes[dst] = this.lifetimes[src];
    this.baseAlphas[dst] = this.baseAlphas[src];
    this.baseSizes[dst] = this.baseSizes[src];
  }
}
