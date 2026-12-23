import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CAMERA_PRESETS } from '../core/constants';
import { wpiToThree } from '../core/axisConverter';
import type { CameraId } from '../core/types';
import type { RobotVisualRig } from './robotBuilder';

/**
 * Manages all 8 simulator cameras with instant switching:
 * - Keys 1–3: Red Alliance Station POVs (Red Left, Red Center, Red Right)
 * - Keys 4–6: Blue Alliance Station POVs (Blue Left, Blue Center, Blue Right)
 * - Key R: Robot-Mounted First-Person POV (follows robot position & yaw)
 * - Key 0: Overhead / Free Orbit Camera with smooth OrbitControls damping
 */
export class CameraRigController {
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;
  private activeId: CameraId = 'overhead';
  private robotRig: RobotVisualRig;
  private tempPos = new THREE.Vector3();
  private tempTarget = new THREE.Vector3();

  constructor(domElement: HTMLElement, robotRig: RobotVisualRig) {
    this.robotRig = robotRig;
    this.camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.08, 140);
    this.controls = new OrbitControls(this.camera, domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.04;
    this.controls.minDistance = 1.2;
    this.controls.maxDistance = 32;

    this.setCamera('overhead');
  }

  public getActiveCamera(): CameraId {
    return this.activeId;
  }

  public resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  public setCamera(id: CameraId): void {
    const preset = CAMERA_PRESETS[id];
    if (!preset) return;
    this.activeId = id;
    this.camera.fov = preset.fov;
    this.camera.updateProjectionMatrix();

    if (id === 'overhead') {
      this.controls.enabled = true;
      // Dramatic 3/4 arena view showcasing robot at start zone + game pieces + full field
      this.camera.position.set(-10.2, 6.2, 7.6);
      this.controls.target.set(-2.2, 0.35, 0);
      this.controls.update();
    } else if (id === 'robot') {
      this.controls.enabled = false;
      this.syncRobotPov();
    } else if (preset.wpiPos && preset.wpiTarget) {
      this.controls.enabled = false;
      const pos = wpiToThree(preset.wpiPos.x, preset.wpiPos.y, preset.wpiPos.z);
      const target = wpiToThree(preset.wpiTarget.x, preset.wpiTarget.y, preset.wpiTarget.z);
      this.camera.position.set(pos.x, pos.y, pos.z);
      this.camera.lookAt(target.x, target.y, target.z);
    }
  }

  /**
   * Moves the free orbit camera smoothly to frame the robot up close (helpful for CAD inspection / QA).
   */
  public focusOnRobot(offsetX = -1.65, offsetY = 1.05, offsetZ = 1.75): void {
    this.activeId = 'overhead';
    this.controls.enabled = true;
    this.camera.fov = 44;
    this.camera.updateProjectionMatrix();

    const rPos = this.robotRig.root.position;
    this.camera.position.set(rPos.x + offsetX, rPos.y + offsetY, rPos.z + offsetZ);
    this.controls.target.set(rPos.x, rPos.y + 0.32, rPos.z);
    this.controls.update();
  }

  private syncRobotPov(): void {
    this.robotRig.root.updateMatrixWorld(true);
    this.robotRig.robotCameraAnchor.getWorldPosition(this.tempPos);
    this.robotRig.robotCameraLookTarget.getWorldPosition(this.tempTarget);
    this.camera.position.copy(this.tempPos);
    this.camera.lookAt(this.tempTarget);
  }

  public update(): void {
    if (this.activeId === 'overhead') {
      this.controls.update();
    } else if (this.activeId === 'robot') {
      this.syncRobotPov();
    }
  }

  public dispose(): void {
    this.controls.dispose();
  }
}
