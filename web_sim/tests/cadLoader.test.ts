import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CadLoaderController } from '../src/scene/cadLoader';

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
});
