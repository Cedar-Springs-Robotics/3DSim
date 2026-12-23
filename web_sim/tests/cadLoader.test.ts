import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { CadLoaderController, MAX_CAD_FILE_BYTES } from '../src/scene/cadLoader';

describe('CadLoaderController — local-space centering independent of robot world pose', () => {
  it('keeps imported CAD locally centered on robot when robot.root has non-zero world pose and yaw', () => {
    const robotRoot = new THREE.Group();
    const defaultChassis = new THREE.Group();
    const customCadSlot = new THREE.Group();
    robotRoot.add(defaultChassis, customCadSlot);

    // Move and rotate robot away from world origin (matches QA repro: wx=3.2, wy=4.115, -25 deg)
    robotRoot.position.set(-5.03, 0, 1.35);
    robotRoot.rotation.set(0, (-25 * Math.PI) / 180, 0);
    robotRoot.updateMatrixWorld(true);

    const controller = new CadLoaderController(defaultChassis, customCadSlot);

    // Create a mock 0.76 x 0.65 x 0.76 m CAD robot mesh
    const cadScene = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.766, 0.65, 0.766));
    mesh.position.set(0, 0.325, 0); // bottom at y=0, centered at X=0, Z=0
    cadScene.add(mesh);

    const res = controller.mountScene(cadScene, 'sample-maxswerve-cad.glb');

    // Local dimensions must remain exact (not inflated by robotRoot's -25 deg world yaw!)
    expect(res.meshCount).toBe(1);
    expect(res.sizeMeters.x).toBeCloseTo(0.766, 3);
    expect(res.sizeMeters.y).toBeCloseTo(0.65, 3);
    expect(res.sizeMeters.z).toBeCloseTo(0.766, 3);

    // Local position inside customCadSlot must be centered at (0, 0.04, 0), NOT shifted by (-5.03, 0, 1.35)!
    expect(cadScene.position.x).toBeCloseTo(0, 4);
    expect(cadScene.position.y).toBeCloseTo(0.04, 4);
    expect(cadScene.position.z).toBeCloseTo(0, 4);

    // World center of the mounted CAD must match robotRoot's world X/Z
    robotRoot.updateMatrixWorld(true);
    const worldBox = new THREE.Box3().setFromObject(cadScene);
    const worldCenter = new THREE.Vector3();
    worldBox.getCenter(worldCenter);
    expect(worldCenter.x).toBeCloseTo(-5.03, 3);
    expect(worldCenter.z).toBeCloseTo(1.35, 3);
    expect(worldBox.min.y).toBeCloseTo(0.04, 3);

    // Default chassis hidden while custom CAD is active, restored on reset
    expect(defaultChassis.visible).toBe(false);
    controller.resetToDefault();
    expect(defaultChassis.visible).toBe(true);
    expect(customCadSlot.children).toHaveLength(0);
  });

  it('re-applies scale and rotation presets cleanly in local space', () => {
    const robotRoot = new THREE.Group();
    const defaultChassis = new THREE.Group();
    const customCadSlot = new THREE.Group();
    robotRoot.add(defaultChassis, customCadSlot);
    robotRoot.position.set(4.2, 0, -2.1);
    robotRoot.rotation.set(0, 0.9, 0);
    robotRoot.updateMatrixWorld(true);

    const controller = new CadLoaderController(defaultChassis, customCadSlot);
    const cadScene = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(760, 650, 760)); // millimeters
    cadScene.add(mesh);

    controller.mountScene(cadScene, 'mm-robot.glb');
    controller.setScalePreset('millimeters');
    controller.setRotationPreset('z-up');

    expect(cadScene.position.x).toBeCloseTo(0, 4);
    expect(cadScene.position.z).toBeCloseTo(0, 4);

    robotRoot.updateMatrixWorld(true);
    const worldBox = new THREE.Box3().setFromObject(cadScene);
    const worldCenter = new THREE.Vector3();
    worldBox.getCenter(worldCenter);
    expect(worldCenter.x).toBeCloseTo(4.2, 3);
    expect(worldCenter.z).toBeCloseTo(-2.1, 3);
  });

  it('rejects oversized (>50MB), corrupt, and 0-mesh CAD files without hiding defaultChassis', async () => {
    const defaultChassis = new THREE.Group();
    const customCadSlot = new THREE.Group();
    const controller = new CadLoaderController(defaultChassis, customCadSlot);

    // 1. Oversized file (> 50 MB)
    const fakeBigFile = {
      name: 'huge-robot.glb',
      size: MAX_CAD_FILE_BYTES + 1024,
      arrayBuffer: async () => new ArrayBuffer(0),
    } as unknown as File;
    await expect(controller.loadFromFile(fakeBigFile)).rejects.toThrow(/50 MB/);
    expect(defaultChassis.visible).toBe(true);

    // 2. Corrupt binary payload
    const corruptFile = {
      name: 'corrupt.glb',
      size: 16,
      arrayBuffer: async () => new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer,
    } as unknown as File;
    await expect(controller.loadFromFile(corruptFile)).rejects.toThrow();
    expect(defaultChassis.visible).toBe(true);

    // 3. 0-mesh empty scene must reject WITHOUT hiding defaultChassis
    const emptyScene = new THREE.Group();
    expect(() => controller.mountScene(emptyScene, 'empty.glb')).toThrow(/No 3D meshes/);
    expect(defaultChassis.visible).toBe(true);
    expect(controller.getStatus().loaded).toBe(false);
  });

  it('disposes geometry, materials, and all PBR textures (map, normalMap, roughnessMap) on reset', () => {
    const defaultChassis = new THREE.Group();
    const customCadSlot = new THREE.Group();
    const controller = new CadLoaderController(defaultChassis, customCadSlot);

    const mapTex = new THREE.Texture();
    const normalTex = new THREE.Texture();
    const roughTex = new THREE.Texture();
    const mapSpy = vi.spyOn(mapTex, 'dispose');
    const normalSpy = vi.spyOn(normalTex, 'dispose');
    const roughSpy = vi.spyOn(roughTex, 'dispose');

    const geo = new THREE.BoxGeometry(0.7, 0.5, 0.7);
    const geoSpy = vi.spyOn(geo, 'dispose');
    const mat = new THREE.MeshStandardMaterial({
      map: mapTex,
      normalMap: normalTex,
      roughnessMap: roughTex,
    });
    const matSpy = vi.spyOn(mat, 'dispose');

    const scene = new THREE.Group();
    scene.add(new THREE.Mesh(geo, mat));
    controller.mountScene(scene, 'textured-robot.glb');

    controller.resetToDefault();
    expect(geoSpy).toHaveBeenCalledTimes(1);
    expect(matSpy).toHaveBeenCalledTimes(1);
    expect(mapSpy).toHaveBeenCalledTimes(1);
    expect(normalSpy).toHaveBeenCalledTimes(1);
    expect(roughSpy).toHaveBeenCalledTimes(1);
  });
});
