import * as THREE from 'three';

function disposeEnvironmentScene(scene: THREE.Scene): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();

  scene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      geometries.add(obj.geometry);
      if (Array.isArray(obj.material)) {
        for (const mat of obj.material) materials.add(mat);
      } else if (obj.material) {
        materials.add(obj.material);
      }
    }
  });

  for (const geo of geometries) geo.dispose();
  for (const mat of materials) mat.dispose();
}

function buildIndoorArenaEnvScene(): THREE.Scene {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x11161e);

  const width = 44;
  const depth = 36;
  const height = 10;

  const ceilingMat = new THREE.MeshBasicMaterial({ color: 0x11161e, side: THREE.BackSide });
  const wallMat = new THREE.MeshBasicMaterial({ color: 0x222831 });
  const ribMat = new THREE.MeshBasicMaterial({ color: 0x1a1f27 });
  const crimsonBandMat = new THREE.MeshBasicMaterial({ color: 0x8f161e });
  const concreteFloorMat = new THREE.MeshBasicMaterial({ color: 0x262d36 });
  const infieldBounceMat = new THREE.MeshBasicMaterial({ color: 0x243240 });
  const beamMat = new THREE.MeshBasicMaterial({ color: 0x151b24 });
  // Cool-white 5500K HDR linear LED strip bank (> 1.0 luminance for crisp clearcoat/visor reflections)
  const ledStripMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(6.5, 7.2, 8.2),
  });

  // Dark structural ceiling shell
  const ceilingGeo = new THREE.PlaneGeometry(width, depth);
  ceilingGeo.rotateX(Math.PI / 2);
  const ceiling = new THREE.Mesh(ceilingGeo, ceilingMat);
  ceiling.position.y = height;
  envScene.add(ceiling);

  // Concrete perimeter floor + muted blue infield bounce
  const floorGeo = new THREE.PlaneGeometry(width, depth);
  floorGeo.rotateX(-Math.PI / 2);
  const floor = new THREE.Mesh(floorGeo, concreteFloorMat);
  floor.position.y = -0.5;
  envScene.add(floor);

  const infieldGeo = new THREE.PlaneGeometry(width - 10, depth - 10);
  infieldGeo.rotateX(-Math.PI / 2);
  const infield = new THREE.Mesh(infieldGeo, infieldBounceMat);
  infield.position.y = -0.48;
  envScene.add(infield);

  // Four enclosed corrugated dark steel walls with crimson motorsport stripe
  const wallNSGeo = new THREE.PlaneGeometry(width, height + 0.5);
  const bandNSGeo = new THREE.PlaneGeometry(width - 0.1, 1.35);
  for (const sign of [-1, 1] as const) {
    const z = sign * (depth * 0.5);
    const wall = new THREE.Mesh(wallNSGeo, wallMat);
    wall.position.set(0, height * 0.5 - 0.25, z);
    if (sign > 0) wall.rotation.y = Math.PI;
    envScene.add(wall);

    const band = new THREE.Mesh(bandNSGeo, crimsonBandMat);
    band.position.set(0, 2.0, z - sign * 0.05);
    if (sign > 0) band.rotation.y = Math.PI;
    envScene.add(band);
  }

  const wallEWGeo = new THREE.PlaneGeometry(depth, height + 0.5);
  const bandEWGeo = new THREE.PlaneGeometry(depth - 0.1, 1.35);
  for (const sign of [-1, 1] as const) {
    const x = sign * (width * 0.5);
    const wall = new THREE.Mesh(wallEWGeo, wallMat);
    wall.position.set(x, height * 0.5 - 0.25, 0);
    wall.rotation.y = sign > 0 ? -Math.PI / 2 : Math.PI / 2;
    envScene.add(wall);

    const band = new THREE.Mesh(bandEWGeo, crimsonBandMat);
    band.position.set(x - sign * 0.05, 2.0, 0);
    band.rotation.y = sign > 0 ? -Math.PI / 2 : Math.PI / 2;
    envScene.add(band);
  }

  // Subtle vertical structural ribs along walls for corrugated specular rhythm
  const ribGeo = new THREE.BoxGeometry(0.45, height, 0.25);
  for (let x = -18; x <= 18; x += 4.5) {
    for (const sign of [-1, 1] as const) {
      const rib = new THREE.Mesh(ribGeo, ribMat);
      rib.position.set(x, height * 0.5, sign * (depth * 0.5 - 0.14));
      envScene.add(rib);
    }
  }

  // Dark structural ceiling bays & transverse trusses
  const beamGeo = new THREE.BoxGeometry(width - 0.5, 0.45, 0.45);
  for (let z = -13.5; z <= 13.5; z += 4.5) {
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(0, height - 0.3, z);
    envScene.add(beam);
  }

  // Overhead linear HDR LED strip banks (3 rows x 3 banks along X)
  const stripGeo = new THREE.BoxGeometry(9.6, 0.12, 0.65);
  const stripHousingGeo = new THREE.BoxGeometry(9.8, 0.18, 0.85);
  for (const z of [-9.5, 0, 9.5]) {
    for (const x of [-12.5, 0, 12.5]) {
      const housing = new THREE.Mesh(stripHousingGeo, beamMat);
      housing.position.set(x, height - 0.55, z);
      const strip = new THREE.Mesh(stripGeo, ledStripMat);
      strip.position.set(x, height - 0.66, z);
      envScene.add(housing, strip);
    }
  }

  return envScene;
}

/**
 * Generates a high-contrast enclosed indoor-arena PMREM environment map
 * with dark structural ceiling bays, crimson wall bands, concrete/blue bounce,
 * and cool-white 5500K linear HDR LED strip banks.
 */
export function createIndoorArenaEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  if (
    !renderer ||
    typeof renderer.getContext !== 'function' ||
    !renderer.getContext() ||
    typeof renderer.compile !== 'function'
  ) {
    const fallback = new THREE.DataTexture(new Uint8Array([32, 36, 44, 255]), 1, 1);
    fallback.needsUpdate = true;
    return fallback;
  }

  const envScene = buildIndoorArenaEnvScene();
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  pmremGenerator.compileEquirectangularShader();

  try {
    const renderTarget = pmremGenerator.fromScene(envScene, 0.035);
    return renderTarget.texture;
  } finally {
    disposeEnvironmentScene(envScene);
    pmremGenerator.dispose();
  }
}

/**
 * Creates a crisp 128x128 soft radial gradient texture for grounded Kart contact AO decals.
 * Returns null safely in headless Node environments without `document`.
 */
export function createContactAoTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, size * 0.08, half, half, half);
  grad.addColorStop(0.0, 'rgba(0, 0, 0, 0.94)');
  grad.addColorStop(0.45, 'rgba(0, 0, 0, 0.62)');
  grad.addColorStop(0.78, 'rgba(0, 0, 0, 0.22)');
  grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}
