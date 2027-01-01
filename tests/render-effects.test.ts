import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  createContactAoTexture,
  createIndoorArenaEnvironment,
} from '../src/render/environment';
import {
  KartParticleSystem,
  SelectiveBloomPipeline,
  shouldUseSelectiveBloom,
} from '../src/render/effects';
import { createKartRig } from '../src/render/kart';
import { createVenueMaterials } from '../src/render/materials';
import { createIndoorVenue } from '../src/render/venue';
import type { RendererAssets } from '../src/render/assets';
import { KART_DIMENSIONS, MAX_STEER_ANGLE_RAD } from '../src/simulation/kart-parameters';
import { createSimulationSession } from '../src/simulation/session';
import type { SessionSnapshot } from '../src/simulation/types';

function makeParticleSnapshot(
  base: SessionSnapshot,
  overrides: {
    elapsedSeconds: number;
    x?: number;
    z?: number;
    headingRad?: number;
    speedMps?: number;
    axleScrub?: number;
    slipRatio?: number;
    barrierContact?: boolean;
    barrierContactCount?: number;
  },
): SessionSnapshot {
  const speedMps = overrides.speedMps ?? 8.0;
  return {
    ...base,
    elapsedSeconds: overrides.elapsedSeconds,
    kart: {
      ...base.kart,
      position: { x: overrides.x ?? base.kart.position.x, z: overrides.z ?? base.kart.position.z },
      headingRad: overrides.headingRad ?? base.kart.headingRad,
      speedMps,
      speedKph: Math.abs(speedMps) * 3.6,
      axleScrub: overrides.axleScrub ?? 0,
      slipRatio: overrides.slipRatio ?? 0,
      barrierContact: overrides.barrierContact ?? false,
      barrierContactCount: overrides.barrierContactCount ?? 0,
    },
  };
}

describe('GRID Legends indoor arena environment and contact AO', () => {
  it('createContactAoTexture returns null cleanly in Node without document', () => {
    expect(typeof document).toBe('undefined');
    expect(createContactAoTexture()).toBeNull();
  });

  it('createIndoorArenaEnvironment handles mocked renderers without WebGL context safely', () => {
    const mockRenderer = {
      getContext: () => null,
    } as unknown as THREE.WebGLRenderer;
    const envTex = createIndoorArenaEnvironment(mockRenderer);
    expect(envTex).toBeInstanceOf(THREE.Texture);
    envTex.dispose();
  });
});

describe('KartParticleSystem pooled zero-allocation FX and selective bloom gating', () => {
  const session = createSimulationSession();
  const baseSnapshot = session.getSnapshot();

  it('pre-allocates capacity 128, stays disabled in Performance, and emits without reallocation under scrub or barrier contact', () => {
    const particles = new KartParticleSystem();
    expect(particles.capacity).toBe(128);
    expect(particles.getActiveParticleCount()).toBe(0);
    expect(particles.points).toBeInstanceOf(THREE.Points);
    expect(particles.points.material).toBeInstanceOf(THREE.ShaderMaterial);
    expect(particles.points.material.transparent).toBe(true);
    expect(particles.points.material.depthWrite).toBe(false);

    const posAttr = particles.points.geometry.getAttribute('position') as THREE.BufferAttribute;
    const alphaAttr = particles.points.geometry.getAttribute('aAlpha') as THREE.BufferAttribute;
    const posRef = posAttr.array;

    // Disabled (Performance tier): emits nothing and hides points
    particles.update(
      makeParticleSnapshot(baseSnapshot, {
        elapsedSeconds: 0.1,
        speedMps: 10,
        axleScrub: 0.7,
        barrierContact: true,
        barrierContactCount: 1,
      }),
      false,
    );
    expect(particles.points.visible).toBe(false);
    expect(particles.getActiveParticleCount()).toBe(0);

    // Enabled (Balanced / High): scrub dust emission
    let t = 0.2;
    for (let i = 0; i < 6; i++) {
      t += 1 / 60;
      particles.update(
        makeParticleSnapshot(baseSnapshot, {
          elapsedSeconds: t,
          x: i * 0.15,
          speedMps: 9.0,
          axleScrub: 0.65,
        }),
        true,
      );
    }
    expect(particles.points.visible).toBe(true);
    const scrubCount = particles.getActiveParticleCount();
    expect(scrubCount).toBeGreaterThan(0);
    expect(scrubCount).toBeLessThanOrEqual(particles.capacity);
    expect(posAttr.array).toBe(posRef);

    // Scrub opacity stays subtle (<= 0.42)
    const alphas = alphaAttr.array as Float32Array;
    for (let i = 0; i < scrubCount; i++) {
      expect(alphas[i]).toBeGreaterThan(0);
      expect(alphas[i]).toBeLessThanOrEqual(0.42);
    }

    // Barrier graze increment emits scuff puffs and never exceeds capacity
    for (let i = 0; i < 80; i++) {
      t += 1 / 60;
      particles.update(
        makeParticleSnapshot(baseSnapshot, {
          elapsedSeconds: t,
          x: 1 + i * 0.1,
          speedMps: 6.0,
          axleScrub: 0.6,
          barrierContact: true,
          barrierContactCount: 2 + i,
        }),
        true,
      );
    }
    expect(particles.getActiveParticleCount()).toBeGreaterThan(0);
    expect(particles.getActiveParticleCount()).toBeLessThanOrEqual(particles.capacity);
    expect(posAttr.array).toBe(posRef);

    // Teleport (> 3 m jump) clears all live particles cleanly
    particles.update(
      makeParticleSnapshot(baseSnapshot, {
        elapsedSeconds: t + 1 / 60,
        x: 50,
        z: 50,
        speedMps: 0,
      }),
      true,
    );
    expect(particles.getActiveParticleCount()).toBe(0);

    // Emit again, then test backward elapsedSeconds reset and Performance toggle clear
    particles.update(
      makeParticleSnapshot(baseSnapshot, {
        elapsedSeconds: t + 2 / 60,
        x: 50.1,
        z: 50,
        speedMps: 8,
        slipRatio: 0.7,
      }),
      true,
    );
    expect(particles.getActiveParticleCount()).toBeGreaterThan(0);

    particles.update(
      makeParticleSnapshot(baseSnapshot, {
        elapsedSeconds: 0.05,
        speedMps: 0,
      }),
      true,
    );
    expect(particles.getActiveParticleCount()).toBe(0);

    particles.update(
      makeParticleSnapshot(baseSnapshot, {
        elapsedSeconds: 0.1,
        speedMps: 8,
        axleScrub: 0.7,
      }),
      true,
    );
    expect(particles.getActiveParticleCount()).toBeGreaterThan(0);
    particles.update(
      makeParticleSnapshot(baseSnapshot, {
        elapsedSeconds: 0.12,
        speedMps: 8,
        axleScrub: 0.7,
      }),
      false,
    );
    expect(particles.getActiveParticleCount()).toBe(0);
    expect(particles.points.visible).toBe(false);
    particles.dispose();
  });

  it('enables selective bloom exclusively on High graphics quality', () => {
    expect(shouldUseSelectiveBloom('Performance')).toBe(false);
    expect(shouldUseSelectiveBloom('Balanced')).toBe(false);
    expect(shouldUseSelectiveBloom('High')).toBe(true);
    expect(typeof SelectiveBloomPipeline).toBe('function');
  });
});

describe('createKartRig grounded contact AO, clearcoat PBR, and Ghost Kart isolation', () => {
  const session = createSimulationSession();
  const baseSnapshot = session.getSnapshot();

  it('adds 5 grounded contact AO decals within collision bounds on player rig and 0 on Ghost rig', () => {
    const playerRig = createKartRig(undefined, { isGhost: false });
    const aoNames = [
      'Kart_Contact_AO_Chassis',
      'Kart_Contact_AO_FL',
      'Kart_Contact_AO_FR',
      'Kart_Contact_AO_RL',
      'Kart_Contact_AO_RR',
    ];

    const aoMeshes: THREE.Mesh[] = [];
    playerRig.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.name.startsWith('Kart_Contact_AO_')) {
        aoMeshes.push(obj);
      }
    });
    expect(aoMeshes.map((m) => m.name).sort()).toEqual([...aoNames].sort());

    for (const ao of aoMeshes) {
      expect(ao.castShadow).toBe(false);
      expect(ao.receiveShadow).toBe(false);
      expect(ao.position.y).toBeGreaterThanOrEqual(0.013);
      expect(ao.position.y).toBeLessThanOrEqual(0.016);
      expect(ao.renderOrder).toBeGreaterThanOrEqual(1);
      const mat = ao.material as THREE.MeshBasicMaterial;
      expect(mat.transparent).toBe(true);
      expect(mat.depthWrite).toBe(false);
      expect(mat.polygonOffset).toBe(true);
      expect(mat.polygonOffsetFactor).toBe(-1);
    }

    // Sweep steering lock and verify front tire AO yaws flat on XZ and bounds stay strictly inside collision envelope
    for (const steer of [-MAX_STEER_ANGLE_RAD, 0, MAX_STEER_ANGLE_RAD]) {
      playerRig.update({
        ...baseSnapshot,
        kart: {
          ...baseSnapshot.kart,
          steerAngleRad: steer,
          steeringWheelAngleRad: steer * 2.2,
        },
      });
      playerRig.root.position.set(0, 0, 0);
      playerRig.root.rotation.set(0, 0, 0);
      playerRig.root.updateMatrixWorld(true);

      const box = new THREE.Box3().setFromObject(playerRig.root);
      expect(box.min.x).toBeGreaterThanOrEqual(-KART_DIMENSIONS.rearExtentMeters);
      expect(box.max.x).toBeLessThanOrEqual(KART_DIMENSIONS.frontExtentMeters);
      expect(Math.max(Math.abs(box.min.z), Math.abs(box.max.z))).toBeLessThanOrEqual(
        KART_DIMENSIONS.halfWidthMeters,
      );

      const fl = playerRig.root.getObjectByName('Kart_Contact_AO_FL') as THREE.Mesh;
      const fr = playerRig.root.getObjectByName('Kart_Contact_AO_FR') as THREE.Mesh;
      expect(fl.position.y).toBeCloseTo(0.015, 4);
      expect(fr.position.y).toBeCloseTo(0.015, 4);
      if (steer !== 0) {
        expect(Math.abs(fl.rotation.y)).toBeGreaterThan(0.2);
        expect(Math.abs(fr.rotation.y)).toBeGreaterThan(0.2);
      }
    }

    // Ghost rig must have 0 Contact AO meshes, castShadow === false, and capped brake LED emissive <= 0.15
    const ghostRig = createKartRig(undefined, { isGhost: true });
    let ghostAoCount = 0;
    let ghostShadowCasters = 0;
    ghostRig.root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (obj.name.startsWith('Kart_Contact_AO_')) ghostAoCount += 1;
      if (obj.castShadow || obj.receiveShadow) ghostShadowCasters += 1;
    });
    expect(ghostAoCount).toBe(0);
    expect(ghostShadowCasters).toBe(0);

    ghostRig.update({
      ...baseSnapshot,
      kart: { ...baseSnapshot.kart, brakeInput: 1.0, driveDirection: 'Reverse' },
    });
    const ghostBrake = ghostRig.root.getObjectByName('Kart_Brake_LED') as THREE.Mesh;
    expect((ghostBrake.material as THREE.MeshStandardMaterial).emissiveIntensity).toBeLessThanOrEqual(0.15);
  });

  it('upgrades clearcoat PBR on bodywork, helmet, visor, carbon, and alloy hubs and isolates Ghost brake LEDs', () => {
    const mockScene = new THREE.Group();
    const matNames = [
      'ApexBite_Livery',
      'K1_Crimson_Red',
      'K1_Livery_White',
      'Helmet_Pearl_White',
      'Helmet_Iridium_Visor',
      'Molded_Carbon',
      'Machined_Alloy',
      'Chromoly_Steel',
      'Kart_Brake_LED_Lens',
    ];
    const geo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
    for (const name of matNames) {
      const mat = new THREE.MeshStandardMaterial({ name, color: 0xffffff, roughness: 0.3 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = `Mesh_${name}`;
      mockScene.add(mesh);
    }

    const fakeAssets: RendererAssets = {
      kartGltf: { scene: mockScene } as unknown as RendererAssets['kartGltf'],
      venuePropsGltf: null,
      textures: {},
    };

    const playerRig = createKartRig(fakeAssets, { isGhost: false });
    const getMat = (rigRoot: THREE.Group, matName: string) =>
      (rigRoot.getObjectByName(`Mesh_${matName}`) as THREE.Mesh).material;

    const livery = getMat(playerRig.root, 'ApexBite_Livery') as THREE.MeshPhysicalMaterial;
    expect(livery).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(livery.clearcoat).toBeCloseTo(0.92, 2);
    expect(livery.clearcoatRoughness).toBeCloseTo(0.06, 2);
    expect(livery.envMapIntensity).toBeCloseTo(1.25, 2);

    const visor = getMat(playerRig.root, 'Helmet_Iridium_Visor') as THREE.MeshPhysicalMaterial;
    expect(visor).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(visor.clearcoat).toBeCloseTo(0.92, 2);
    expect(visor.clearcoatRoughness).toBeCloseTo(0.03, 2);

    const carbon = getMat(playerRig.root, 'Molded_Carbon') as THREE.MeshPhysicalMaterial;
    expect(carbon).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(carbon.clearcoat).toBeCloseTo(0.42, 2);
    expect(carbon.clearcoatRoughness).toBeCloseTo(0.18, 2);

    const alloy = getMat(playerRig.root, 'Machined_Alloy') as THREE.MeshStandardMaterial;
    expect(alloy.envMapIntensity).toBeCloseTo(1.35, 2);

    const steel = getMat(playerRig.root, 'Chromoly_Steel') as THREE.MeshStandardMaterial;
    expect(steel.envMapIntensity).toBeCloseTo(1.35, 2);

    const brakeLed = getMat(playerRig.root, 'Kart_Brake_LED_Lens') as THREE.MeshStandardMaterial;
    playerRig.update({
      ...baseSnapshot,
      kart: { ...baseSnapshot.kart, brakeInput: 0, driveDirection: 'Forward' },
    });
    expect(brakeLed.emissiveIntensity).toBeLessThanOrEqual(0.25);

    playerRig.update({
      ...baseSnapshot,
      kart: { ...baseSnapshot.kart, brakeInput: 1.0, driveDirection: 'Forward' },
    });
    expect(brakeLed.emissiveIntensity).toBeGreaterThanOrEqual(1.6);

    const ghostRig = createKartRig(fakeAssets, { isGhost: true });
    ghostRig.update({
      ...baseSnapshot,
      kart: { ...baseSnapshot.kart, brakeInput: 1.0, driveDirection: 'Reverse' },
    });
    const ghostBrake = getMat(ghostRig.root, 'Kart_Brake_LED_Lens') as THREE.MeshStandardMaterial;
    expect(ghostBrake.emissiveIntensity).toBeLessThanOrEqual(0.15);
  });

  it('tunes clearcoat PBR on trackSurface, infield, and HDPE barriers', () => {
    const tex = new THREE.Texture();
    const mats = createVenueMaterials({
      kartGltf: null,
      venuePropsGltf: null,
      textures: {
        trackConcreteAlbedo: tex,
        infieldConcreteAlbedo: tex,
        barrierHdpeAlbedo: tex,
      },
    });

    expect(mats.trackSurface.clearcoat).toBeCloseTo(0.28, 2);
    expect(mats.trackSurface.clearcoatRoughness).toBeCloseTo(0.34, 2);
    expect(mats.infield.clearcoat).toBeCloseTo(0.32, 2);
    expect(mats.infield.clearcoatRoughness).toBeCloseTo(0.30, 2);
    expect(mats.redBarrier.clearcoat).toBeCloseTo(0.18, 2);
    expect(mats.redBarrier.clearcoatRoughness).toBeCloseTo(0.42, 2);
    expect(mats.whiteBarrier.clearcoat).toBeCloseTo(0.18, 2);
    expect(mats.whiteBarrier.clearcoatRoughness).toBeCloseTo(0.42, 2);
  });

  it('createIndoorVenue configures indoor IBL, contrast lighting, and HDR emissive LEDs safely in Node', () => {
    const tex = new THREE.Texture();
    const mockRenderer = {
      getContext: () => null,
      shadowMap: { type: THREE.PCFShadowMap },
    } as unknown as THREE.WebGLRenderer;
    const scene = new THREE.Scene();
    const venue = createIndoorVenue(mockRenderer, scene, baseSnapshot.circuit, {
      kartGltf: null,
      venuePropsGltf: null,
      textures: {
        trackConcreteAlbedo: tex,
        infieldConcreteAlbedo: tex,
        barrierHdpeAlbedo: tex,
      },
    });

    expect(scene.environment).toBeInstanceOf(THREE.Texture);
    expect(scene.environmentIntensity).toBeCloseTo(0.78, 2);

    const hemi = scene.children.find((c): c is THREE.HemisphereLight => c instanceof THREE.HemisphereLight);
    expect(hemi).toBeDefined();
    expect(hemi!.color.getHex()).toBe(0xd6e8ff);
    expect(hemi!.groundColor.getHex()).toBe(0x2b3038);
    expect(hemi!.intensity).toBeCloseTo(1.15, 2);

    expect(venue.keyLight.color.getHex()).toBe(0xfff4e0);
    expect(venue.keyLight.intensity).toBeCloseTo(2.35, 2);
    expect(venue.keyLight.shadow.camera.left).toBe(-10);
    expect(venue.keyLight.shadow.bias).toBeCloseTo(-0.0003, 5);

    // Update venue under Driving (green pods + green steady marshal) and check emissive LEDs >= 1.35
    venue.update({
      ...baseSnapshot,
      timeTrial: { ...baseSnapshot.timeTrial, status: 'Driving' },
      kart: { ...baseSnapshot.kart, barrierContact: false, driveDirection: 'Forward' },
    });

    const pod0 = scene.getObjectByName('Gantry_Light_Pod_0') as THREE.Mesh;
    expect((pod0.material as THREE.MeshStandardMaterial).emissiveIntensity).toBeGreaterThanOrEqual(1.35);

    const marshalFace = scene.getObjectByName('Marshal_LED_Face') as THREE.Mesh;
    expect((marshalFace.material as THREE.MeshStandardMaterial).emissiveIntensity).toBeGreaterThanOrEqual(1.35);
    expect(venue.materials.whiteBarrier.emissive.getHex()).toBe(0x000000);
  });
});
