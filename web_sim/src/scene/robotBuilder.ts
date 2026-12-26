import * as THREE from 'three';
import {
  ROBOT_BUMPER_SIZE_M,
  ROBOT_FRAME_SIZE_M,
  ROBOT_WHEEL_RADIUS_M,
  WPI_MODULE_POSITIONS,
} from '../core/constants';
import {
  computeWheelRollDeltaRad,
  wpiModuleAngleToThreeRad,
  wpiModuleLocalToThree,
} from '../core/axisConverter';
import type { AllianceColor, ModuleTelemetry } from '../core/types';
import { disposeObject3DResources } from './cadLoader';

export interface SwerveModuleRig {
  index: number;
  name: string;
  mountGroup: THREE.Group;
  steerGroup: THREE.Group;
  wheelGroup: THREE.Group;
  wheelAngleRad: number;
}

export interface RobotVisualRig {
  root: THREE.Group;
  defaultChassisGroup: THREE.Group;
  customCadGroup: THREE.Group;
  swerveModules: SwerveModuleRig[];
  robotCameraAnchor: THREE.Object3D;
  robotCameraLookTarget: THREE.Object3D;
  setAllianceColor: (alliance: AllianceColor) => void;
  setNameplate: (text: string | null, alliance?: AllianceColor) => void;
  updateModules: (modules: readonly ModuleTelemetry[], dtSec: number) => void;
  setCarryingNote: (carrying: boolean) => void;
  isCarryingNote: () => boolean;
  getNoteLaunchWorldPos: (out?: THREE.Vector3) => THREE.Vector3;
  dispose: () => void;
}

/**
 * Creates a crisp FRC bumper fabric texture with bold white "9721" team numbers.
 */
function createBumperTexture(alliance: AllianceColor, teamNumber = '9721'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = alliance === 'blue' ? '#1d4ed8' : '#dc2626';
  ctx.fillRect(0, 0, 512, 128);

  // Subtle cordura bumper fabric top/bottom piping
  ctx.fillStyle = alliance === 'blue' ? '#1e3a8a' : '#991b1b';
  ctx.fillRect(0, 0, 512, 10);
  ctx.fillRect(0, 118, 512, 10);

  // Crisp white team numbers
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 76px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(teamNumber, 256, 66);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Creates a high-contrast rubber tread texture with bright white/lime index stripes
 * so wheel spin and steering orientation are unmistakably legible in screenshots & video!
 */
function createWheelTreadTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#181a1f';
  ctx.fillRect(0, 0, 256, 64);

  // 8 alternating tread lugs with 4 high-contrast yellow-white bars so rotation pops on camera
  const stripes = 8;
  const step = 256 / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#facc15' : '#374151';
    ctx.fillRect(i * step + 4, 4, step * 0.42, 56);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Builds the detailed default REV MAXSwerve robot:
 * - Aluminum chassis frame + bellypan + battery + roboRIO 2.0 + PDH + intake tower + front arrow
 * - Switchable Red/Blue FRC bumpers with team number "9721" and corner cutouts so swerve wheels shine
 * - 4 independently steering & rolling REV MAXSwerve modules at exact locked positions
 * - Robot-mounted first-person POV camera anchor
 * - Custom CAD visual slot (replaces defaultChassisGroup while preserving swerve modules & physics!)
 */
export function buildRobot(): RobotVisualRig {
  const root = new THREE.Group();
  root.name = 'Robot_Root';

  const defaultChassisGroup = new THREE.Group();
  defaultChassisGroup.name = 'Robot_Default_Visual';
  root.add(defaultChassisGroup);

  const customCadGroup = new THREE.Group();
  customCadGroup.name = 'Robot_Custom_CAD';
  root.add(customCadGroup);

  // Materials
  const frameAluminumMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    roughness: 0.28,
    metalness: 0.85,
  });
  const darkAnodizedMat = new THREE.MeshStandardMaterial({
    color: '#1e293b',
    roughness: 0.42,
    metalness: 0.68,
  });
  const accentOrangeMat = new THREE.MeshStandardMaterial({
    color: '#f97316',
    emissive: '#7c2d12',
    emissiveIntensity: 0.25,
    roughness: 0.35,
    metalness: 0.4,
  });
  const greenLedMat = new THREE.MeshStandardMaterial({
    color: '#4ade80',
    emissive: '#22c55e',
    emissiveIntensity: 2.2,
  });

  // 1. Chassis perimeter rails & elevated bellypan (open corners around swerve modules!)
  const bellypan = new THREE.Mesh(
    new THREE.BoxGeometry(ROBOT_FRAME_SIZE_M - 0.16, 0.025, ROBOT_FRAME_SIZE_M - 0.16),
    darkAnodizedMat,
  );
  bellypan.position.set(0, 0.105, 0);
  bellypan.castShadow = true;
  bellypan.receiveShadow = true;
  defaultChassisGroup.add(bellypan);

  // Top electronics deck plate
  const deck = new THREE.Mesh(
    new THREE.BoxGeometry(0.52, 0.018, 0.52),
    frameAluminumMat,
  );
  deck.position.set(-0.02, 0.18, 0);
  deck.castShadow = true;
  defaultChassisGroup.add(deck);

  // Structural corner cross-rails connecting the 4 swerve corners
  const railLong = new THREE.BoxGeometry(ROBOT_FRAME_SIZE_M, 0.045, 0.045);
  const railCross = new THREE.BoxGeometry(0.045, 0.045, ROBOT_FRAME_SIZE_M);
  for (const s of [-1, 1]) {
    const rX = new THREE.Mesh(railLong, frameAluminumMat);
    rX.position.set(0, 0.14, s * (ROBOT_FRAME_SIZE_M / 2 - 0.025));
    rX.castShadow = true;
    defaultChassisGroup.add(rX);

    const rZ = new THREE.Mesh(railCross, frameAluminumMat);
    rZ.position.set(s * (ROBOT_FRAME_SIZE_M / 2 - 0.025), 0.14, 0);
    rZ.castShadow = true;
    defaultChassisGroup.add(rZ);
  }

  // 2. Electronics: FRC 12V SLA Battery, roboRIO 2.0, REV PDH
  const battery = new THREE.Mesh(
    new THREE.BoxGeometry(0.18, 0.14, 0.09),
    new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.65 }),
  );
  battery.position.set(-0.16, 0.25, 0.14);
  battery.castShadow = true;
  defaultChassisGroup.add(battery);

  const batteryStrap = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.025, 0.095), accentOrangeMat);
  batteryStrap.position.set(-0.16, 0.28, 0.14);
  defaultChassisGroup.add(batteryStrap);

  const roboRio = new THREE.Mesh(
    new THREE.BoxGeometry(0.15, 0.04, 0.14),
    new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.35, metalness: 0.5 }),
  );
  roboRio.position.set(-0.14, 0.21, -0.11);
  roboRio.castShadow = true;
  defaultChassisGroup.add(roboRio);

  const rioLed = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.012, 0.015), greenLedMat);
  rioLed.position.set(-0.08, 0.233, -0.11);
  defaultChassisGroup.add(rioLed);

  const pdh = new THREE.Mesh(
    new THREE.BoxGeometry(0.16, 0.045, 0.11),
    new THREE.MeshStandardMaterial({ color: '#991b1b', roughness: 0.4, metalness: 0.35 }),
  );
  pdh.position.set(0.09, 0.21, -0.11);
  pdh.castShadow = true;
  defaultChassisGroup.add(pdh);

  // 3. Superstructure / A-Frame Intake Mast + Limelight Vision Pod (gives robot unmistakable silhouette)
  for (const zSide of [-0.21, 0.21]) {
    const upright = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.44, 0.038), frameAluminumMat);
    upright.position.set(-0.08, 0.4, zSide);
    upright.rotation.z = -0.14;
    upright.castShadow = true;
    defaultChassisGroup.add(upright);
  }
  const topBar = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.045, 0.48), frameAluminumMat);
  topBar.position.set(-0.05, 0.61, 0);
  topBar.castShadow = true;
  defaultChassisGroup.add(topBar);

  // Limelight / FPV camera housing on front of mast
  const camHousing = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.12), darkAnodizedMat);
  camHousing.position.set(0.02, 0.62, 0);
  camHousing.castShadow = true;
  defaultChassisGroup.add(camHousing);

  const camLensRing = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.02, 16), greenLedMat);
  camLensRing.rotation.z = Math.PI / 2;
  camLensRing.position.set(0.062, 0.62, 0);
  defaultChassisGroup.add(camLensRing);

  // Front glowing forward-heading arrow chevron on top deck (+X forward)
  const arrowShape = new THREE.Shape();
  arrowShape.moveTo(0.16, 0);
  arrowShape.lineTo(0.02, 0.11);
  arrowShape.lineTo(0.02, 0.045);
  arrowShape.lineTo(-0.09, 0.045);
  arrowShape.lineTo(-0.09, -0.045);
  arrowShape.lineTo(0.02, -0.045);
  arrowShape.lineTo(0.02, -0.11);
  arrowShape.closePath();

  const arrowGeom = new THREE.ExtrudeGeometry(arrowShape, {
    depth: 0.012,
    bevelEnabled: false,
  });
  const arrowMesh = new THREE.Mesh(
    arrowGeom,
    new THREE.MeshStandardMaterial({
      color: '#22c55e',
      emissive: '#16a34a',
      emissiveIntensity: 0.9,
      roughness: 0.25,
    }),
  );
  arrowMesh.rotation.x = -Math.PI / 2;
  arrowMesh.position.set(0.11, 0.195, 0);
  defaultChassisGroup.add(arrowMesh);

  // 4. Switchable Red/Blue FRC Bumpers with "9721" on all 4 sides
  //    Segmented along the 4 edges so corners leave the 4 MAXSwerve modules clearly visible!
  const blueTex = createBumperTexture('blue', '9721');
  const redTex = createBumperTexture('red', '9721');
  const bumperSideMat = new THREE.MeshStandardMaterial({
    map: blueTex,
    roughness: 0.72,
    metalness: 0.05,
  });
  const bumperCapMat = new THREE.MeshStandardMaterial({
    color: '#1d4ed8',
    roughness: 0.72,
    metalness: 0.05,
  });

  const bumperHeight = 0.115;
  const bumperY = 0.145;
  const bumperThick = 0.068;
  const segLen = 0.48; // Leaves open corner notches around (±0.35, ±0.35) swerve modules!
  const halfBumper = ROBOT_BUMPER_SIZE_M / 2 - bumperThick / 2;

  // Front (+X) and Back (-X) bumper segments
  const fbMats = [
    bumperSideMat, // +X
    bumperSideMat, // -X
    bumperCapMat,  // +Y
    bumperCapMat,  // -Y
    bumperCapMat,  // +Z
    bumperCapMat,  // -Z
  ];
  const frontBumper = new THREE.Mesh(
    new THREE.BoxGeometry(bumperThick, bumperHeight, segLen),
    fbMats,
  );
  frontBumper.position.set(halfBumper, bumperY, 0);
  frontBumper.castShadow = true;
  frontBumper.receiveShadow = true;
  defaultChassisGroup.add(frontBumper);

  const backBumper = new THREE.Mesh(
    new THREE.BoxGeometry(bumperThick, bumperHeight, segLen),
    fbMats,
  );
  backBumper.position.set(-halfBumper, bumperY, 0);
  backBumper.castShadow = true;
  backBumper.receiveShadow = true;
  defaultChassisGroup.add(backBumper);

  // Left (-Z) and Right (+Z) bumper segments
  const lrMats = [
    bumperCapMat,  // +X
    bumperCapMat,  // -X
    bumperCapMat,  // +Y
    bumperCapMat,  // -Y
    bumperSideMat, // +Z
    bumperSideMat, // -Z
  ];
  const leftBumper = new THREE.Mesh(
    new THREE.BoxGeometry(segLen, bumperHeight, bumperThick),
    lrMats,
  );
  leftBumper.position.set(0, bumperY, -halfBumper);
  leftBumper.castShadow = true;
  leftBumper.receiveShadow = true;
  defaultChassisGroup.add(leftBumper);

  const rightBumper = new THREE.Mesh(
    new THREE.BoxGeometry(segLen, bumperHeight, bumperThick),
    lrMats,
  );
  rightBumper.position.set(0, bumperY, halfBumper);
  rightBumper.castShadow = true;
  rightBumper.receiveShadow = true;
  defaultChassisGroup.add(rightBumper);

  // 5. Four animated REV MAXSwerve modules at exact locked positions
  const treadTex = createWheelTreadTexture();
  const wheelTireMat = new THREE.MeshStandardMaterial({
    map: treadTex,
    roughness: 0.78,
    metalness: 0.08,
  });
  const wheelHubMat = new THREE.MeshStandardMaterial({
    color: '#e2e8f0',
    roughness: 0.25,
    metalness: 0.85,
  });
  const spokeMat = new THREE.MeshStandardMaterial({
    color: '#38bdf8',
    emissive: '#0284c7',
    emissiveIntensity: 0.35,
    roughness: 0.3,
    metalness: 0.5,
  });
  const yokeMat = new THREE.MeshStandardMaterial({
    color: '#94a3b8',
    roughness: 0.3,
    metalness: 0.82,
  });
  const steerPointerMat = new THREE.MeshStandardMaterial({
    color: '#fb923c',
    emissive: '#ea580c',
    emissiveIntensity: 0.65,
    roughness: 0.3,
  });

  const swerveModules: SwerveModuleRig[] = WPI_MODULE_POSITIONS.map((spec, index) => {
    const localPos = wpiModuleLocalToThree(spec.mx, spec.my);

    const mountGroup = new THREE.Group();
    mountGroup.name = `Module_${index}_${spec.name}`;
    mountGroup.position.set(localPos.x, 0, localPos.z);

    // Upper REV MAXSwerve housing cylinder (fixed to chassis)
    const housing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.058, 0.058, 0.055, 18),
      darkAnodizedMat,
    );
    housing.position.y = 0.145;
    housing.castShadow = true;
    mountGroup.add(housing);

    // Steering yoke group (rotates around +Y by +angleRad)
    const steerGroup = new THREE.Group();
    steerGroup.name = `Module_${index}_Steer`;
    mountGroup.add(steerGroup);

    // Yoke fork arms + bright forward steer indicator pointer
    const yokeBridge = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.022, 0.072), yokeMat);
    yokeBridge.position.set(0, ROBOT_WHEEL_RADIUS_M * 2 + 0.014, 0);
    yokeBridge.castShadow = true;
    steerGroup.add(yokeBridge);

    for (const zFork of [-0.032, 0.032]) {
      const fork = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.07, 0.012), yokeMat);
      fork.position.set(0, ROBOT_WHEEL_RADIUS_M + 0.024, zFork);
      steerGroup.add(fork);
    }

    // Bright orange steer-direction nose tab so module heading is readable even from overhead!
    const pointer = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.024, 0.026), steerPointerMat);
    pointer.position.set(0.068, ROBOT_WHEEL_RADIUS_M * 2 + 0.018, 0);
    steerGroup.add(pointer);

    // Rolling wheel group (rotates around local +Z axle)
    const wheelGroup = new THREE.Group();
    wheelGroup.name = `Module_${index}_Wheel`;
    wheelGroup.position.set(0, ROBOT_WHEEL_RADIUS_M, 0);
    steerGroup.add(wheelGroup);

    // CylinderGeometry is Y-aligned by default; rotateX(PI/2) aligns axle along local Z!
    const tire = new THREE.Mesh(
      new THREE.CylinderGeometry(ROBOT_WHEEL_RADIUS_M, ROBOT_WHEEL_RADIUS_M, 0.044, 24),
      wheelTireMat,
    );
    tire.rotation.x = Math.PI / 2;
    tire.castShadow = true;
    wheelGroup.add(tire);

    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(ROBOT_WHEEL_RADIUS_M * 0.56, ROBOT_WHEEL_RADIUS_M * 0.56, 0.048, 16),
      wheelHubMat,
    );
    hub.rotation.x = Math.PI / 2;
    wheelGroup.add(hub);

    // High-contrast cross spokes on both wheel faces so spinning is unmistakable in video
    const spokeA = new THREE.Mesh(
      new THREE.BoxGeometry(ROBOT_WHEEL_RADIUS_M * 1.55, 0.014, 0.052),
      spokeMat,
    );
    const spokeB = new THREE.Mesh(
      new THREE.BoxGeometry(0.014, ROBOT_WHEEL_RADIUS_M * 1.55, 0.052),
      spokeMat,
    );
    wheelGroup.add(spokeA, spokeB);

    root.add(mountGroup);

    return {
      index,
      name: spec.name,
      mountGroup,
      steerGroup,
      wheelGroup,
      wheelAngleRad: 0,
    };
  });

  // 6. Intake / Shooter Indexer Cradle + Toggleable Carried Orange Note Ring
  const cradleGroup = new THREE.Group();
  cradleGroup.name = 'Robot_Intake_Cradle';
  cradleGroup.position.set(0.06, 0.34, 0);
  cradleGroup.rotation.z = -0.34;
  defaultChassisGroup.add(cradleGroup);

  for (const zSide of [-0.185, 0.185]) {
    const shooterRail = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.024, 0.024), darkAnodizedMat);
    shooterRail.position.set(0, -0.025, zSide);
    shooterRail.castShadow = true;
    cradleGroup.add(shooterRail);
  }
  const intakeRoller = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.022, 0.38, 14),
    accentOrangeMat,
  );
  intakeRoller.rotation.x = Math.PI / 2;
  intakeRoller.position.set(0.18, 0.01, 0);
  cradleGroup.add(intakeRoller);

  // Carried orange FRC Note (mounted directly on root so it stays visible even with custom CAD!)
  const carriedNoteGroup = new THREE.Group();
  carriedNoteGroup.name = 'Robot_Carried_Note';
  carriedNoteGroup.position.set(0.06, 0.38, 0);
  carriedNoteGroup.rotation.z = -0.34;
  carriedNoteGroup.visible = false;

  const carriedNoteMat = new THREE.MeshStandardMaterial({
    color: '#ff6219',
    emissive: '#ea580c',
    emissiveIntensity: 0.72,
    roughness: 0.42,
    metalness: 0.06,
  });
  const carriedNoteMesh = new THREE.Mesh(
    new THREE.TorusGeometry(0.145, 0.034, 16, 32),
    carriedNoteMat,
  );
  carriedNoteMesh.rotation.x = Math.PI / 2;
  carriedNoteMesh.castShadow = true;
  carriedNoteGroup.add(carriedNoteMesh);
  root.add(carriedNoteGroup);

  let carryingNote = false;
  const setCarryingNote = (carrying: boolean): void => {
    carryingNote = carrying;
    carriedNoteGroup.visible = carrying;
  };
  const isCarryingNote = (): boolean => carryingNote;
  const getNoteLaunchWorldPos = (out = new THREE.Vector3()): THREE.Vector3 => {
    carriedNoteGroup.updateWorldMatrix(true, false);
    return carriedNoteGroup.getWorldPosition(out);
  };

  // 7. Robot-Mounted First-Person POV camera anchor & forward look target
  const robotCameraAnchor = new THREE.Object3D();
  robotCameraAnchor.name = 'Robot_POV_Camera_Anchor';
  robotCameraAnchor.position.set(0.08, 0.67, 0);
  root.add(robotCameraAnchor);

  const robotCameraLookTarget = new THREE.Object3D();
  robotCameraLookTarget.name = 'Robot_POV_Look_Target';
  robotCameraLookTarget.position.set(4.5, 0.25, 0);
  root.add(robotCameraLookTarget);

  const setAllianceColor = (alliance: AllianceColor): void => {
    bumperSideMat.map = alliance === 'blue' ? blueTex : redTex;
    bumperSideMat.needsUpdate = true;
    bumperCapMat.color.set(alliance === 'blue' ? '#1d4ed8' : '#dc2626');
  };

  // Optional floating 3D nameplate above robot mast for multiplayer player identification
  let nameplateSprite: THREE.Sprite | null = null;
  let nameplateTex: THREE.CanvasTexture | null = null;
  let nameplateMat: THREE.SpriteMaterial | null = null;
  let lastNameplateKey = '';

  const setNameplate = (text: string | null, alliance: AllianceColor = 'blue'): void => {
    const clean = text?.trim() || '';
    const key = clean ? `${alliance}:${clean}` : '';
    if (key === lastNameplateKey) return;
    lastNameplateKey = key;

    if (!clean) {
      if (nameplateSprite) nameplateSprite.visible = false;
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = 384;
    canvas.height = 76;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // Pill background
    const r = 18;
    ctx.beginPath();
    ctx.roundRect(6, 8, canvas.width - 12, canvas.height - 16, r);
    ctx.fillStyle = 'rgba(11, 17, 29, 0.88)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = alliance === 'blue' ? '#3b82f6' : '#ef4444';
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 30px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(clean.slice(0, 22), canvas.width / 2, canvas.height / 2 + 1);

    const nextTex = new THREE.CanvasTexture(canvas);
    nextTex.colorSpace = THREE.SRGBColorSpace;

    if (!nameplateSprite) {
      nameplateMat = new THREE.SpriteMaterial({
        map: nextTex,
        transparent: true,
        depthTest: false,
      });
      nameplateSprite = new THREE.Sprite(nameplateMat);
      nameplateSprite.position.set(0, 1.05, 0);
      nameplateSprite.scale.set(1.25, 0.25, 1);
      nameplateSprite.renderOrder = 20;
      root.add(nameplateSprite);
    } else if (nameplateMat) {
      nameplateMat.map = nextTex;
      nameplateMat.needsUpdate = true;
      nameplateSprite.visible = true;
    }

    nameplateTex?.dispose();
    nameplateTex = nextTex;
  };

  const updateModules = (modules: readonly ModuleTelemetry[], dtSec: number): void => {
    for (let i = 0; i < swerveModules.length && i < modules.length; i++) {
      const rig = swerveModules[i];
      const state = modules[i];
      rig.steerGroup.rotation.y = wpiModuleAngleToThreeRad(state.angleDeg);
      rig.wheelAngleRad += computeWheelRollDeltaRad(state.speedMps, ROBOT_WHEEL_RADIUS_M, dtSec);
      rig.wheelGroup.rotation.z = rig.wheelAngleRad;
    }
  };

  const dispose = (): void => {
    nameplateTex?.dispose();
    nameplateMat?.dispose();
    disposeObject3DResources(root);
    blueTex.dispose();
    redTex.dispose();
    treadTex.dispose();
    root.parent?.remove(root);
  };

  return {
    root,
    defaultChassisGroup,
    customCadGroup,
    swerveModules,
    robotCameraAnchor,
    robotCameraLookTarget,
    setAllianceColor,
    setNameplate,
    updateModules,
    setCarryingNote,
    isCarryingNote,
    getNoteLaunchWorldPos,
    dispose,
  };
}
