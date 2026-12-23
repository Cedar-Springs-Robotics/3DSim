import * as THREE from 'three';
import { wpiHeadingToThreeYawRad, wpiToThree } from '../core/axisConverter';
import type { GhostPose, Vec3 } from '../core/types';
import { disposeObject3DResources } from '../scene/cadLoader';
import type { ScenarioDefinition } from './scenarios';
import type { TrainingStateSnapshot } from './trainingManager';

interface GateVisual {
  group: THREE.Group;
  ringMat: THREE.MeshStandardMaterial;
  floorMat: THREE.MeshStandardMaterial;
  baseY: number;
}

interface DockVisual {
  group: THREE.Group;
  frameMat: THREE.MeshStandardMaterial;
  fillMat: THREE.MeshStandardMaterial;
  arrowMat: THREE.MeshStandardMaterial;
  progressSegments: THREE.Mesh[];
  progressActiveMat: THREE.MeshStandardMaterial;
  progressIdleMat: THREE.MeshStandardMaterial;
}

interface TargetPieceVisual {
  wrapper: THREE.Group;
  haloMesh: THREE.Mesh;
  haloMat: THREE.MeshStandardMaterial;
  noteMat: THREE.MeshStandardMaterial;
}

interface DefenderVisual {
  id: string;
  group: THREE.Group;
  beaconMesh: THREE.Mesh;
}

function createTextCanvasTexture(
  text: string,
  bgHex: string,
  fgHex: string,
  borderHex: string,
  width = 256,
  height = 128,
  fontSize = 62,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = borderHex;
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, width - 10, height - 10);

  ctx.fillStyle = fgHex;
  ctx.font = `900 ${fontSize}px Inter, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, width / 2, height / 2 + 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createScoringZoneFloorTexture(label: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = 'rgba(16, 185, 129, 0.20)';
  ctx.fillRect(0, 0, 512, 512);

  // Diagonal hazard/scoring hatch lines
  ctx.strokeStyle = 'rgba(52, 211, 153, 0.25)';
  ctx.lineWidth = 10;
  for (let i = -512; i < 1024; i += 48) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 512, 512);
    ctx.stroke();
  }

  ctx.strokeStyle = '#34d399';
  ctx.lineWidth = 18;
  ctx.strokeRect(9, 9, 494, 494);

  ctx.save();
  ctx.translate(256, 256);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = 'rgba(236, 253, 245, 0.9)';
  ctx.font = '900 44px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label.toUpperCase(), 0, 0);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Manages all Three.js 3D visual props for the active FRC Driver Training Scenario:
 * - Sequential glowing checkpoint gates/arches
 * - Precision floor docking pads with directional chevron & live 32-segment radial progress ring
 * - High-visibility striped traffic cones
 * - Glowing emerald Scoring Zone with animated corner beacons
 * - Highlighted target 5 kg orange Notes with status halos
 * - Realistic animated Red-bumper patrolling Defender robots
 */
export class TrainingVisuals {
  public readonly root = new THREE.Group();
  private ghostGroup: THREE.Group;
  private ghostMat: THREE.MeshStandardMaterial;
  private gates: GateVisual[] = [];
  private docks: DockVisual[] = [];
  private targetPieces = new Map<string, TargetPieceVisual>();
  private defenders = new Map<string, DefenderVisual>();
  private zoneBeacons: THREE.Mesh[] = [];
  private animTimeSec = 0;

  constructor(scene: THREE.Scene) {
    this.root.name = 'Training_Scenario_Props';
    scene.add(this.root);

    const ghost = this.buildGhostRobotMesh();
    this.ghostGroup = ghost.group;
    this.ghostMat = ghost.shellMat;
    this.ghostGroup.visible = false;
    scene.add(this.ghostGroup);
  }

  private buildGhostRobotMesh(): { group: THREE.Group; shellMat: THREE.MeshStandardMaterial } {
    const group = new THREE.Group();
    group.name = 'Training_PB_Ghost_Robot';

    const shellMat = new THREE.MeshStandardMaterial({
      color: '#22d3ee',
      emissive: '#06b6d4',
      emissiveIntensity: 1.45,
      transparent: true,
      opacity: 0.36,
      roughness: 0.25,
      metalness: 0.1,
      depthWrite: false,
    });
    const edgeMat = new THREE.MeshBasicMaterial({
      color: '#67e8f9',
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });

    // Translucent cyan bumper frame matching exact 0.86m MAXSwerve footprint
    const bumper = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.125, 0.86), shellMat);
    bumper.position.y = 0.145;
    group.add(bumper);

    // Translucent upper chassis silhouette
    const deck = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.18, 0.62), shellMat);
    deck.position.y = 0.28;
    group.add(deck);

    // Mast outline so ghost silhouette reads clearly from alliance station POVs
    const mast = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.4, 0.44), shellMat);
    mast.position.set(-0.06, 0.44, 0);
    group.add(mast);

    // Bright cyan directional heading chevron on top deck (+X forward)
    const arrowShape = new THREE.Shape();
    arrowShape.moveTo(0.24, 0);
    arrowShape.lineTo(0.02, 0.16);
    arrowShape.lineTo(0.02, 0.065);
    arrowShape.lineTo(-0.16, 0.065);
    arrowShape.lineTo(-0.16, -0.065);
    arrowShape.lineTo(0.02, -0.065);
    arrowShape.lineTo(0.02, -0.16);
    arrowShape.closePath();

    const arrow = new THREE.Mesh(new THREE.ShapeGeometry(arrowShape), edgeMat);
    arrow.rotation.x = -Math.PI / 2;
    arrow.position.set(0.06, 0.38, 0);
    group.add(arrow);

    return { group, shellMat };
  }

  public updateGhost(pose: GhostPose | null): void {
    if (!pose) {
      this.ghostGroup.visible = false;
      return;
    }
    const threePos = wpiToThree(pose.x, pose.y, 0);
    this.ghostGroup.visible = true;
    this.ghostGroup.position.set(threePos.x, 0, threePos.z);
    this.ghostGroup.rotation.y = wpiHeadingToThreeYawRad(pose.headingDeg);
    const pulse = 0.5 + 0.5 * Math.sin(this.animTimeSec * 4.5);
    this.ghostMat.opacity = 0.3 + pulse * 0.14;
  }

  public clear(): void {
    // Deduplicate geometries, materials, and textures so shared materials are never double-disposed,
    // and explicitly dispose both dock progress materials (one may be detached from meshes!)
    const extraMats = new Set<THREE.Material>();
    for (const dv of this.docks) {
      extraMats.add(dv.progressActiveMat);
      extraMats.add(dv.progressIdleMat);
    }

    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>(extraMats);
    const textures = new Set<THREE.Texture>();

    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        geometries.add(obj.geometry);
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!m) continue;
          materials.add(m);
          if (m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshBasicMaterial) {
            if (m.map) textures.add(m.map);
          }
        }
      }
    });

    for (const tex of textures) tex.dispose();
    for (const mat of materials) mat.dispose();
    for (const geo of geometries) geo.dispose();

    this.root.clear();
    this.gates = [];
    this.docks = [];
    this.targetPieces.clear();
    this.defenders.clear();
    this.zoneBeacons = [];
    this.animTimeSec = 0;
    this.ghostGroup.visible = false;
  }

  public dispose(): void {
    this.clear();
    disposeObject3DResources(this.ghostGroup);
    this.ghostGroup.parent?.remove(this.ghostGroup);
    this.root.parent?.remove(this.root);
  }

  public buildForScenario(def: ScenarioDefinition | null): void {
    this.clear();
    if (!def) return;

    // 1. Sequential checkpoint gates
    def.gates.forEach((g, idx) => {
      const pos = wpiToThree(g.wpiX, g.wpiY, 0);
      const yaw = wpiHeadingToThreeYawRad(g.headingDeg);
      const gateGroup = new THREE.Group();
      gateGroup.position.set(pos.x, 0, pos.z);
      gateGroup.rotation.y = yaw;

      const ringMat = new THREE.MeshStandardMaterial({
        color: '#22d3ee',
        emissive: '#06b6d4',
        emissiveIntensity: 1.5,
        roughness: 0.25,
        metalness: 0.2,
        transparent: true,
        opacity: 0.92,
      });

      const floorMat = new THREE.MeshStandardMaterial({
        color: '#22d3ee',
        emissive: '#0891b2',
        emissiveIntensity: 0.9,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });

      // Floor target halo ring
      const floorRing = new THREE.Mesh(
        new THREE.RingGeometry(g.radiusM - 0.1, g.radiusM, 36),
        floorMat,
      );
      floorRing.rotation.x = -Math.PI / 2;
      floorRing.position.y = 0.015;
      gateGroup.add(floorRing);

      // Glowing vertical arch portal (oriented perpendicular to robot travel +X -> spans along Z)
      const archRadius = 0.85;
      const arch = new THREE.Mesh(
        new THREE.TorusGeometry(archRadius, 0.055, 14, 36, Math.PI),
        ringMat,
      );
      // Torus lies in XY plane by default; rotate Y by PI/2 so arch spans Z and opens along X!
      arch.rotation.y = Math.PI / 2;
      arch.position.y = 0.42;
      gateGroup.add(arch);

      // Left & right glowing base pylons anchoring the arch
      for (const zSide of [-archRadius, archRadius]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.45, 14), ringMat);
        post.position.set(0, 0.225, zSide);
        gateGroup.add(post);
      }

      // Gate number sign plaque at top of arch
      const badgeTex = createTextCanvasTexture(`${idx + 1}`, '#0f172a', '#f8fafc', '#38bdf8', 128, 128, 70);
      const badge = new THREE.Mesh(
        new THREE.BoxGeometry(0.04, 0.28, 0.28),
        new THREE.MeshStandardMaterial({ map: badgeTex, roughness: 0.35 }),
      );
      badge.position.set(0, 0.42 + archRadius + 0.16, 0);
      gateGroup.add(badge);

      this.root.add(gateGroup);
      this.gates.push({ group: gateGroup, ringMat, floorMat, baseY: 0 });
    });

    // 2. Precision docking pads with directional chevron & 32-segment radial progress ring
    def.docks.forEach((d) => {
      const pos = wpiToThree(d.wpiX, d.wpiY, 0);
      const yaw = wpiHeadingToThreeYawRad(d.headingDeg);
      const dockGroup = new THREE.Group();
      dockGroup.position.set(pos.x, 0.014, pos.z);
      dockGroup.rotation.y = yaw;

      const frameMat = new THREE.MeshStandardMaterial({
        color: '#38bdf8',
        emissive: '#0284c7',
        emissiveIntensity: 1.4,
        roughness: 0.25,
        transparent: true,
        opacity: 0.95,
      });

      const fillMat = new THREE.MeshStandardMaterial({
        color: '#0ea5e9',
        emissive: '#0369a1',
        emissiveIntensity: 0.55,
        transparent: true,
        opacity: 0.24,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });

      const arrowMat = new THREE.MeshStandardMaterial({
        color: '#4ade80',
        emissive: '#22c55e',
        emissiveIntensity: 1.6,
        roughness: 0.2,
        transparent: true,
        opacity: 0.95,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      });

      // Translucent docking bay interior (0.94m x 0.94m matches bumper envelope)
      const padSize = 0.96;
      const fillMesh = new THREE.Mesh(new THREE.PlaneGeometry(padSize, padSize), fillMat);
      fillMesh.rotation.x = -Math.PI / 2;
      dockGroup.add(fillMesh);

      // 4 glowing border bars around the docking square
      const barThick = 0.055;
      const barH = 0.02;
      for (const s of [-1, 1]) {
        const fb = new THREE.Mesh(new THREE.BoxGeometry(barThick, barH, padSize + barThick), frameMat);
        fb.position.set(s * (padSize / 2), barH / 2, 0);
        dockGroup.add(fb);

        const lr = new THREE.Mesh(new THREE.BoxGeometry(padSize + barThick, barH, barThick), frameMat);
        lr.position.set(0, barH / 2, s * (padSize / 2));
        dockGroup.add(lr);
      }

      // Bold directional heading chevron pointing along +X (robot forward!)
      const arrowShape = new THREE.Shape();
      arrowShape.moveTo(0.36, 0);
      arrowShape.lineTo(0.06, 0.24);
      arrowShape.lineTo(0.06, 0.1);
      arrowShape.lineTo(-0.26, 0.1);
      arrowShape.lineTo(-0.26, -0.1);
      arrowShape.lineTo(0.06, -0.1);
      arrowShape.lineTo(0.06, -0.24);
      arrowShape.closePath();

      const arrowMesh = new THREE.Mesh(new THREE.ShapeGeometry(arrowShape), arrowMat);
      arrowMesh.rotation.x = -Math.PI / 2;
      arrowMesh.position.y = 0.008;
      dockGroup.add(arrowMesh);

      // Live 32-segment radial progress ring outside the docking square
      const progressActiveMat = new THREE.MeshStandardMaterial({
        color: '#4ade80',
        emissive: '#22c55e',
        emissiveIntensity: 2.0,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const progressIdleMat = new THREE.MeshStandardMaterial({
        color: '#334155',
        emissive: '#1e293b',
        emissiveIntensity: 0.2,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });

      const segCount = 32;
      const progressSegments: THREE.Mesh[] = [];
      const arcSpan = (Math.PI * 2) / segCount;
      for (let i = 0; i < segCount; i++) {
        const seg = new THREE.Mesh(
          new THREE.RingGeometry(0.68, 0.78, 4, 1, i * arcSpan, arcSpan * 0.82),
          progressIdleMat,
        );
        seg.rotation.x = -Math.PI / 2;
        seg.position.y = 0.01;
        dockGroup.add(seg);
        progressSegments.push(seg);
      }

      this.root.add(dockGroup);
      this.docks.push({
        group: dockGroup,
        frameMat,
        fillMat,
        arrowMat,
        progressSegments,
        progressActiveMat,
        progressIdleMat,
      });
    });

    // 3. High-visibility striped traffic cones
    for (const cone of def.cones) {
      const pos = wpiToThree(cone.wpiX, cone.wpiY, 0);
      const coneGroup = new THREE.Group();
      coneGroup.position.set(pos.x, 0, pos.z);

      const baseMat = new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.75 });
      const orangeMat = new THREE.MeshStandardMaterial({
        color: '#f97316',
        emissive: '#c2410c',
        emissiveIntensity: 0.35,
        roughness: 0.4,
      });
      const stripeMat = new THREE.MeshStandardMaterial({
        color: '#f8fafc',
        emissive: '#e2e8f0',
        emissiveIntensity: 0.4,
        roughness: 0.25,
      });

      const base = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.04, 0.36), baseMat);
      base.position.y = 0.02;
      base.castShadow = true;
      base.receiveShadow = true;
      coneGroup.add(base);

      const body = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.62, 18), orangeMat);
      body.position.y = 0.35;
      body.castShadow = true;
      coneGroup.add(body);

      const stripe1 = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.09, 0.09, 18), stripeMat);
      stripe1.position.y = 0.44;
      coneGroup.add(stripe1);

      const stripe2 = new THREE.Mesh(new THREE.CylinderGeometry(0.108, 0.128, 0.08, 18), stripeMat);
      stripe2.position.y = 0.27;
      coneGroup.add(stripe2);

      // Subtle carpet warning ring around cone
      const hazardRing = new THREE.Mesh(
        new THREE.RingGeometry(cone.radiusM + 0.03, cone.radiusM + 0.09, 24),
        new THREE.MeshBasicMaterial({
          color: '#fb923c',
          transparent: true,
          opacity: 0.55,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        }),
      );
      hazardRing.rotation.x = -Math.PI / 2;
      hazardRing.position.y = 0.012;
      coneGroup.add(hazardRing);

      this.root.add(coneGroup);
    }

    // 4. Glowing emerald Scoring Zone (`cycle-rush`)
    if (def.scoringZone) {
      const z = def.scoringZone;
      const cx = (z.xMin + z.xMax) / 2;
      const cy = (z.yMin + z.yMax) / 2;
      const lenX = z.xMax - z.xMin;
      const lenY = z.yMax - z.yMin;
      const centerThree = wpiToThree(cx, cy, 0);

      const zoneTex = createScoringZoneFloorTexture(z.label);
      const zonePlane = new THREE.Mesh(
        new THREE.PlaneGeometry(lenX, lenY),
        new THREE.MeshStandardMaterial({
          map: zoneTex,
          emissive: '#059669',
          emissiveIntensity: 0.45,
          transparent: true,
          opacity: 0.92,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        }),
      );
      zonePlane.rotation.x = -Math.PI / 2;
      zonePlane.position.set(centerThree.x, 0.016, centerThree.z);
      this.root.add(zonePlane);

      // 4 animated vertical corner beacons
      const corners: Array<[number, number]> = [
        [z.xMin, z.yMin],
        [z.xMax, z.yMin],
        [z.xMin, z.yMax],
        [z.xMax, z.yMax],
      ];
      const beaconMat = new THREE.MeshStandardMaterial({
        color: '#34d399',
        emissive: '#10b981',
        emissiveIntensity: 2.0,
        transparent: true,
        opacity: 0.85,
      });
      for (const [wx, wy] of corners) {
        const cPos = wpiToThree(wx, wy, 0);
        const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.065, 0.72, 12), beaconMat);
        pillar.position.set(cPos.x, 0.36, cPos.z);
        this.root.add(pillar);
        this.zoneBeacons.push(pillar);
      }
    }

    // 5. Highlighted Target 5 kg Orange Notes (`cycle-rush`)
    for (const p of def.targetPieces) {
      const pos = wpiToThree(p.wpiX, p.wpiY, 0);
      const wrapper = new THREE.Group();
      wrapper.position.set(pos.x, 0.06, pos.z);

      const noteMat = new THREE.MeshStandardMaterial({
        color: '#ff6a1a',
        emissive: '#ea580c',
        emissiveIntensity: 0.6,
        roughness: 0.42,
        metalness: 0.05,
      });
      const torus = new THREE.Mesh(new THREE.TorusGeometry(0.145, 0.032, 16, 32), noteMat);
      torus.rotation.x = Math.PI / 2;
      torus.position.y = -0.023;
      torus.castShadow = true;
      torus.receiveShadow = true;
      wrapper.add(torus);

      // Glowing target halo ring hovering above the Note so it stands out from every camera
      const haloMat = new THREE.MeshStandardMaterial({
        color: '#facc15',
        emissive: '#eab308',
        emissiveIntensity: 1.6,
        transparent: true,
        opacity: 0.85,
      });
      const haloMesh = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.018, 10, 28), haloMat);
      haloMesh.rotation.x = Math.PI / 2;
      haloMesh.position.y = 0.24;
      wrapper.add(haloMesh);

      this.root.add(wrapper);
      this.targetPieces.set(p.id, { wrapper, haloMesh, haloMat, noteMat });
    }

    // 6. Realistic Red-bumper Patrolling Defender Robots (`defense-gauntlet`)
    for (const d of def.defenders) {
      const defGroup = this.buildDefenderMesh(d.label);
      const startY = (d.yMin + d.yMax) / 2 + ((d.yMax - d.yMin) / 2) * Math.sin(d.phaseRad);
      const pos = wpiToThree(d.wpiX, startY, 0);
      defGroup.group.position.set(pos.x, 0, pos.z);
      this.root.add(defGroup.group);
      this.defenders.set(d.id, {
        id: d.id,
        group: defGroup.group,
        beaconMesh: defGroup.beaconMesh,
      });
    }
  }

  private buildDefenderMesh(label: string): { group: THREE.Group; beaconMesh: THREE.Mesh } {
    const group = new THREE.Group();
    group.name = `Defender_${label}`;

    const bumperTex = createTextCanvasTexture('DEF', '#dc2626', '#ffffff', '#7f1d1d', 256, 96, 56);
    const bumperSideMat = new THREE.MeshStandardMaterial({ map: bumperTex, roughness: 0.65 });
    const bumperCapMat = new THREE.MeshStandardMaterial({ color: '#b91c1c', roughness: 0.65 });
    const frameMat = new THREE.MeshStandardMaterial({
      color: '#1e293b',
      roughness: 0.4,
      metalness: 0.7,
    });
    const steelMat = new THREE.MeshStandardMaterial({
      color: '#94a3b8',
      roughness: 0.3,
      metalness: 0.8,
    });

    // Red bumper perimeter box (0.86m x 0.13m x 0.86m)
    const bumper = new THREE.Mesh(
      new THREE.BoxGeometry(0.86, 0.13, 0.86),
      [bumperSideMat, bumperSideMat, bumperCapMat, bumperCapMat, bumperSideMat, bumperSideMat],
    );
    bumper.position.y = 0.145;
    bumper.castShadow = true;
    bumper.receiveShadow = true;
    group.add(bumper);

    // Dark defense superstructure chassis
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.24, 0.66), frameMat);
    body.position.y = 0.27;
    body.castShadow = true;
    group.add(body);

    // Defender mast + spinning/pulsing red hazard beacon
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.34, 12), steelMat);
    mast.position.y = 0.54;
    mast.castShadow = true;
    group.add(mast);

    const beaconMat = new THREE.MeshStandardMaterial({
      color: '#ff4d4f',
      emissive: '#ef4444',
      emissiveIntensity: 2.2,
      roughness: 0.15,
    });
    const beaconMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.12, 16), beaconMat);
    beaconMesh.position.y = 0.74;
    group.add(beaconMesh);

    return { group, beaconMesh };
  }

  /**
   * Updates animated visual states every frame from the live TrainingStateSnapshot
   * and target piece Rapier3D physics transforms.
   */
  public update(
    dtSec: number,
    state: TrainingStateSnapshot,
    scenarioPieceTransforms: ReadonlyArray<{
      id: string;
      position: Vec3;
      quaternion: { x: number; y: number; z: number; w: number };
    }> = [],
  ): void {
    this.animTimeSec += dtSec;
    const pulse = 0.5 + 0.5 * Math.sin(this.animTimeSec * 5.2);

    // 1. Update gate states (completed vs active vs next vs upcoming)
    const activeGateIdx = state.id === 'free' ? -1 : state.progressIndex;
    this.gates.forEach((gv, idx) => {
      if (idx < activeGateIdx || state.status === 'completed') {
        // Completed gate: subtle soft emerald
        gv.ringMat.color.set('#10b981');
        gv.ringMat.emissive.set('#059669');
        gv.ringMat.emissiveIntensity = 0.35;
        gv.ringMat.opacity = 0.28;
        gv.floorMat.color.set('#10b981');
        gv.floorMat.opacity = 0.18;
        gv.group.position.y = gv.baseY;
      } else if (idx === activeGateIdx) {
        // Active gate: bright pulsing neon cyan
        gv.ringMat.color.set('#38bdf8');
        gv.ringMat.emissive.set('#06b6d4');
        gv.ringMat.emissiveIntensity = 1.6 + pulse * 1.1;
        gv.ringMat.opacity = 0.96;
        gv.floorMat.color.set('#22d3ee');
        gv.floorMat.opacity = 0.65 + pulse * 0.25;
        gv.group.position.y = gv.baseY + pulse * 0.04;
      } else if (idx === activeGateIdx + 1) {
        // Next gate preview: warm amber
        gv.ringMat.color.set('#fbbf24');
        gv.ringMat.emissive.set('#d97706');
        gv.ringMat.emissiveIntensity = 0.85;
        gv.ringMat.opacity = 0.65;
        gv.floorMat.color.set('#f59e0b');
        gv.floorMat.opacity = 0.32;
        gv.group.position.y = gv.baseY;
      } else {
        // Future gates: subdued slate blue
        gv.ringMat.color.set('#64748b');
        gv.ringMat.emissive.set('#334155');
        gv.ringMat.emissiveIntensity = 0.25;
        gv.ringMat.opacity = 0.3;
        gv.floorMat.color.set('#475569');
        gv.floorMat.opacity = 0.15;
        gv.group.position.y = gv.baseY;
      }
    });

    // 2. Update docking pads + live radial progress ring
    const gateCount = this.gates.length;
    const activeDockIdx = state.progressIndex - gateCount;
    this.docks.forEach((dv, idx) => {
      const isDone = idx < activeDockIdx || state.status === 'completed';
      const isActive = idx === activeDockIdx && state.status === 'running';
      const isNext = idx === activeDockIdx + 1 && state.status === 'running';

      if (isDone) {
        dv.frameMat.color.set('#22c55e');
        dv.frameMat.emissive.set('#16a34a');
        dv.frameMat.emissiveIntensity = 0.5;
        dv.frameMat.opacity = 0.4;
        dv.fillMat.color.set('#22c55e');
        dv.fillMat.opacity = 0.14;
        dv.arrowMat.opacity = 0.35;
      } else if (isActive) {
        const aligned = state.dockAligned;
        dv.frameMat.color.set(aligned ? '#4ade80' : '#38bdf8');
        dv.frameMat.emissive.set(aligned ? '#22c55e' : '#0284c7');
        dv.frameMat.emissiveIntensity = aligned ? 2.1 : 1.3 + pulse * 0.8;
        dv.frameMat.opacity = 0.98;
        dv.fillMat.color.set(aligned ? '#22c55e' : '#0ea5e9');
        dv.fillMat.opacity = aligned ? 0.38 : 0.22 + pulse * 0.1;
        dv.arrowMat.color.set(aligned ? '#bbf7d0' : '#4ade80');
        dv.arrowMat.opacity = 0.98;
      } else if (isNext) {
        dv.frameMat.color.set('#f59e0b');
        dv.frameMat.emissive.set('#b45309');
        dv.frameMat.emissiveIntensity = 0.7;
        dv.frameMat.opacity = 0.55;
        dv.fillMat.color.set('#f59e0b');
        dv.fillMat.opacity = 0.12;
        dv.arrowMat.opacity = 0.45;
      } else {
        dv.frameMat.color.set('#64748b');
        dv.frameMat.emissive.set('#334155');
        dv.frameMat.emissiveIntensity = 0.2;
        dv.frameMat.opacity = 0.28;
        dv.fillMat.opacity = 0.08;
        dv.arrowMat.opacity = 0.25;
      }

      const filledCount = isDone
        ? dv.progressSegments.length
        : isActive
          ? Math.round(state.dockHoldProgress * dv.progressSegments.length)
          : 0;

      for (let s = 0; s < dv.progressSegments.length; s++) {
        const seg = dv.progressSegments[s];
        seg.visible = isActive || isDone;
        seg.material = s < filledCount ? dv.progressActiveMat : dv.progressIdleMat;
      }
    });

    // 3. Animate Scoring Zone beacons
    for (const beacon of this.zoneBeacons) {
      const scaleY = 0.85 + pulse * 0.35;
      beacon.scale.set(1, scaleY, 1);
      beacon.position.y = 0.36 * scaleY;
    }

    // 4. Sync target piece meshes from Rapier3D physics + scored highlight
    const scoredSet = new Set(state.scoredPieceIds);
    for (const tf of scenarioPieceTransforms) {
      const pv = this.targetPieces.get(tf.id);
      if (!pv) continue;
      pv.wrapper.position.set(tf.position.x, tf.position.y, tf.position.z);
      pv.wrapper.quaternion.set(tf.quaternion.x, tf.quaternion.y, tf.quaternion.z, tf.quaternion.w);
      pv.haloMesh.position.y = 0.22 + pulse * 0.06;

      if (scoredSet.has(tf.id)) {
        pv.haloMat.color.set('#4ade80');
        pv.haloMat.emissive.set('#22c55e');
        pv.haloMat.emissiveIntensity = 2.0;
        pv.noteMat.emissive.set('#16a34a');
        pv.noteMat.emissiveIntensity = 0.55;
      } else {
        pv.haloMat.color.set('#facc15');
        pv.haloMat.emissive.set('#eab308');
        pv.haloMat.emissiveIntensity = 1.4 + pulse * 0.6;
        pv.noteMat.emissive.set('#ea580c');
        pv.noteMat.emissiveIntensity = 0.5;
      }
    }

    // 5. Update patrolling Red-bumper Defender robots
    for (const dLive of state.defenders) {
      const dv = this.defenders.get(dLive.id);
      if (!dv) continue;
      const pos = wpiToThree(dLive.wpiX, dLive.wpiY, 0);
      dv.group.position.set(pos.x, 0, pos.z);
      dv.group.rotation.y = wpiHeadingToThreeYawRad(dLive.headingDeg);
      const beaconMat = dv.beaconMesh.material as THREE.MeshStandardMaterial;
      beaconMat.emissiveIntensity = 1.4 + pulse * 1.8;
    }
  }
}
