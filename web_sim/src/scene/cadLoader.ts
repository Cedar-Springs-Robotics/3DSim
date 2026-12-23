import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CAD_ROTATION_EULER, CAD_SCALE_FACTORS } from '../core/constants';
import type { CadRotationPreset, CadScalePreset, CadTransformConfig } from '../core/types';

export const MAX_CAD_FILE_BYTES = 50 * 1024 * 1024; // 50 MB safety cap

const MATERIAL_TEXTURE_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'alphaMap',
  'bumpMap',
  'displacementMap',
  'lightMap',
  'envMap',
  'clearcoatMap',
  'clearcoatNormalMap',
  'clearcoatRoughnessMap',
  'sheenColorMap',
  'sheenRoughnessMap',
  'specularMap',
  'specularColorMap',
  'specularIntensityMap',
  'transmissionMap',
  'thicknessMap',
] as const;

export function disposeObject3DResources(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      if (mesh.geometry) geometries.add(mesh.geometry);
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (!m) continue;
        materials.add(m);
        const rec = m as unknown as Record<string, unknown>;
        for (const key of MATERIAL_TEXTURE_KEYS) {
          const tex = rec[key];
          if (tex && typeof (tex as THREE.Texture).dispose === 'function') {
            textures.add(tex as THREE.Texture);
          }
        }
      }
    }
  });

  for (const tex of textures) tex.dispose();
  for (const mat of materials) mat.dispose();
  for (const geo of geometries) geo.dispose();
}

export interface CadLoadResult {
  fileName: string;
  meshCount: number;
  sizeMeters: { x: number; y: number; z: number };
}

/**
 * Handles Fusion 360 / Onshape `.glb` & `.gltf` CAD import into the robot visual slot,
 * with unit scale presets (`meters`, `millimeters`, `inches`), orientation presets
 * (`y-up`, `z-up`, `yaw-90`), automatic centering/grounding above the carpet,
 * 50 MB size cap, cancellation tokens for concurrent drops, and complete GPU resource disposal.
 */
export class CadLoaderController {
  private loader = new GLTFLoader();
  private defaultChassis: THREE.Group;
  private customCadSlot: THREE.Group;
  private loadedModel: THREE.Object3D | null = null;
  private fileName: string | null = null;
  private loadGeneration = 0;
  private config: CadTransformConfig = {
    scalePreset: 'meters',
    rotationPreset: 'y-up',
  };

  constructor(defaultChassis: THREE.Group, customCadSlot: THREE.Group) {
    this.defaultChassis = defaultChassis;
    this.customCadSlot = customCadSlot;
  }

  public getStatus(): {
    loaded: boolean;
    fileName: string | null;
    scalePreset: CadScalePreset;
    rotationPreset: CadRotationPreset;
  } {
    return {
      loaded: this.loadedModel !== null,
      fileName: this.fileName,
      scalePreset: this.config.scalePreset,
      rotationPreset: this.config.rotationPreset,
    };
  }

  public setScalePreset(scalePreset: CadScalePreset): void {
    this.config.scalePreset = scalePreset;
    this.applyTransform();
  }

  public setRotationPreset(rotationPreset: CadRotationPreset): void {
    this.config.rotationPreset = rotationPreset;
    this.applyTransform();
  }

  public async loadFromFile(file: File): Promise<CadLoadResult> {
    if (file.size > MAX_CAD_FILE_BYTES) {
      throw new Error(
        `CAD file exceeds 50 MB limit (${(file.size / (1024 * 1024)).toFixed(1)} MB)`,
      );
    }
    const gen = ++this.loadGeneration;
    const buffer = await file.arrayBuffer();
    if (gen !== this.loadGeneration) {
      throw new Error('CAD load superseded by a newer request');
    }
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      this.loader.parse(
        buffer,
        '',
        (parsed) => resolve(parsed),
        (err) => reject(err instanceof Error ? err : new Error(String(err))),
      );
    });
    if (gen !== this.loadGeneration) {
      disposeObject3DResources(gltf.scene);
      throw new Error('CAD load superseded by a newer request');
    }
    return this.mountParsedScene(gltf.scene, file.name);
  }

  public async loadFromUrl(url: string): Promise<CadLoadResult> {
    const gen = ++this.loadGeneration;
    const gltf = await this.loader.loadAsync(url);
    if (gen !== this.loadGeneration) {
      disposeObject3DResources(gltf.scene);
      throw new Error('CAD load superseded by a newer request');
    }
    const name = url.split('/').pop() || url;
    return this.mountParsedScene(gltf.scene, name);
  }

  public mountScene(sceneRoot: THREE.Object3D, fileName: string): CadLoadResult {
    this.loadGeneration += 1;
    return this.mountParsedScene(sceneRoot, fileName);
  }

  private mountParsedScene(sceneRoot: THREE.Object3D, fileName: string): CadLoadResult {
    let meshCount = 0;
    sceneRoot.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        meshCount += 1;
      }
    });

    if (meshCount === 0) {
      disposeObject3DResources(sceneRoot);
      throw new Error(`No 3D meshes found in "${fileName}"`);
    }

    // Only clear prior CAD & hide default chassis AFTER validating the incoming scene!
    this.clearCustomCad();

    sceneRoot.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });

    this.loadedModel = sceneRoot;
    this.fileName = fileName;
    this.defaultChassis.visible = false;

    const size = this.applyTransform();
    return {
      fileName,
      meshCount,
      sizeMeters: size,
    };
  }

  private applyTransform(): { x: number; y: number; z: number } {
    if (!this.loadedModel) return { x: 0, y: 0, z: 0 };

    const scale = CAD_SCALE_FACTORS[this.config.scalePreset];
    const euler = CAD_ROTATION_EULER[this.config.rotationPreset];

    // Detach before computing Box3 so parent robot.root world position & yaw
    // NEVER pollute the CAD mesh's local-space bounding box!
    if (this.loadedModel.parent) {
      this.loadedModel.parent.remove(this.loadedModel);
    }

    this.loadedModel.position.set(0, 0, 0);
    this.loadedModel.rotation.set(euler.x, euler.y, euler.z);
    this.loadedModel.scale.setScalar(scale);
    this.loadedModel.updateMatrixWorld(true);

    // Compute pure local-space AABB, center X/Z at robot origin, and seat bottom at +0.04 m
    const box = new THREE.Box3().setFromObject(this.loadedModel);
    let resultSize = { x: 0, y: 0, z: 0 };
    if (!box.isEmpty()) {
      const center = new THREE.Vector3();
      const size = new THREE.Vector3();
      box.getCenter(center);
      box.getSize(size);

      this.loadedModel.position.set(
        -center.x,
        -box.min.y + 0.04,
        -center.z,
      );
      resultSize = { x: size.x, y: size.y, z: size.z };
    }

    // Re-attach cleanly under customCadSlot
    this.customCadSlot.add(this.loadedModel);
    this.loadedModel.updateMatrixWorld(true);
    return resultSize;
  }

  public resetToDefault(): void {
    this.loadGeneration += 1;
    this.clearCustomCad();
    this.defaultChassis.visible = true;
  }

  public dispose(): void {
    this.resetToDefault();
  }

  private clearCustomCad(): void {
    if (this.loadedModel) {
      this.customCadSlot.remove(this.loadedModel);
      disposeObject3DResources(this.loadedModel);
      this.loadedModel = null;
    }
    this.fileName = null;
  }
}
