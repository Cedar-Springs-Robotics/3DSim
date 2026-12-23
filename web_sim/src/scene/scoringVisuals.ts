import * as THREE from 'three';
import {
  AMP_SCORE_RANGE_M,
  BLUE_AMP_WPI,
  BLUE_SPEAKER_WPI,
  RED_AMP_WPI,
  RED_SPEAKER_WPI,
  SPEAKER_SCORE_RANGE_M,
} from '../core/constants';
import { wpiToThree } from '../core/axisConverter';
import type { ScoringTargetId } from '../core/localMatchEngine';
import type { ArenaAssets } from './arenaBuilder';

export interface ScoringAimContext {
  hasGamePiece: boolean;
  robotWpiX: number;
  robotWpiY: number;
}

interface RangeRingVisual {
  id: ScoringTargetId;
  wpiX: number;
  wpiY: number;
  rangeM: number;
  isBlue: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
}

interface ActiveShotArc {
  mesh: THREE.Group;
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
  peakHeight: number;
  elapsed: number;
  duration: number;
  target: ScoringTargetId;
  hitFlashed: boolean;
}

interface ActiveImpactRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  elapsed: number;
  duration: number;
}

/**
 * Animates crisp 3D parabolic flying orange Notes from the robot into the Speaker hood
 * or Amp pocket, plus glowing target impact flashes and expanding score rings!
 */
export class ScoringVisuals {
  private group: THREE.Group;
  private arena: ArenaAssets;
  private shots: ActiveShotArc[] = [];
  private rings: ActiveImpactRing[] = [];
  private goalFlashTimers = new Map<ScoringTargetId, number>();

  private noteGeo: THREE.TorusGeometry;
  private noteMat: THREE.MeshStandardMaterial;
  private ringGeo: THREE.RingGeometry;
  private rangeRings: RangeRingVisual[] = [];
  private animTimeSec = 0;

  constructor(scene: THREE.Scene, arena: ArenaAssets) {
    this.arena = arena;
    this.group = new THREE.Group();
    this.group.name = 'Scoring_Visuals_FX';
    scene.add(this.group);

    this.noteGeo = new THREE.TorusGeometry(0.148, 0.035, 16, 32);
    this.noteMat = new THREE.MeshStandardMaterial({
      color: '#ff6419',
      emissive: '#f97316',
      emissiveIntensity: 1.15,
      roughness: 0.35,
      metalness: 0.05,
    });
    this.ringGeo = new THREE.RingGeometry(0.22, 0.36, 32);

    this.buildSightlineRangeRings();
  }

  private buildSightlineRangeRings(): void {
    const specs: Array<{
      id: ScoringTargetId;
      wpiX: number;
      wpiY: number;
      rangeM: number;
      isBlue: boolean;
      thetaStart: number;
      thetaLength: number;
    }> = [
      {
        id: 'blue-speaker',
        wpiX: BLUE_SPEAKER_WPI.x,
        wpiY: BLUE_SPEAKER_WPI.y,
        rangeM: SPEAKER_SCORE_RANGE_M,
        isBlue: true,
        thetaStart: -Math.PI / 2,
        thetaLength: Math.PI,
      },
      {
        id: 'red-speaker',
        wpiX: RED_SPEAKER_WPI.x,
        wpiY: RED_SPEAKER_WPI.y,
        rangeM: SPEAKER_SCORE_RANGE_M,
        isBlue: false,
        thetaStart: Math.PI / 2,
        thetaLength: Math.PI,
      },
      {
        id: 'blue-amp',
        wpiX: BLUE_AMP_WPI.x,
        wpiY: BLUE_AMP_WPI.y,
        rangeM: AMP_SCORE_RANGE_M,
        isBlue: true,
        thetaStart: Math.PI,
        thetaLength: Math.PI,
      },
      {
        id: 'red-amp',
        wpiX: RED_AMP_WPI.x,
        wpiY: RED_AMP_WPI.y,
        rangeM: AMP_SCORE_RANGE_M,
        isBlue: false,
        thetaStart: Math.PI,
        thetaLength: Math.PI,
      },
    ];

    for (const s of specs) {
      const geo = new THREE.RingGeometry(
        s.rangeM - 0.11,
        s.rangeM,
        48,
        1,
        s.thetaStart,
        s.thetaLength,
      );
      const mat = new THREE.MeshBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0.3,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      const center = wpiToThree(s.wpiX, s.wpiY, 0.018);
      mesh.position.set(center.x, center.y, center.z);
      mesh.visible = false;
      this.group.add(mesh);
      this.rangeRings.push({
        id: s.id,
        wpiX: s.wpiX,
        wpiY: s.wpiY,
        rangeM: s.rangeM,
        isBlue: s.isBlue,
        mesh,
        mat,
      });
    }
  }

  public launchShot(startWorldPos: THREE.Vector3, target: ScoringTargetId): void {
    const targetVisual = this.arena.scoringTargets[target];
    if (!targetVisual) return;

    const endPos = targetVisual.targetPosThree.clone();
    const isAmp = target.endsWith('amp');
    const duration = isAmp ? 0.36 : 0.56;
    const peakHeight = Math.max(startWorldPos.y, endPos.y) + (isAmp ? 0.42 : 0.72);

    const wrapper = new THREE.Group();
    const torus = new THREE.Mesh(this.noteGeo, this.noteMat);
    torus.rotation.x = Math.PI / 2;
    torus.castShadow = true;
    wrapper.add(torus);
    wrapper.position.copy(startWorldPos);
    this.group.add(wrapper);

    this.shots.push({
      mesh: wrapper,
      startPos: startWorldPos.clone(),
      endPos,
      peakHeight,
      elapsed: 0,
      duration,
      target,
      hitFlashed: false,
    });
  }

  public triggerGoalFlash(target: ScoringTargetId): void {
    this.goalFlashTimers.set(target, 0.85);
    const targetVisual = this.arena.scoringTargets[target];
    if (!targetVisual) return;

    const isBlue = target.startsWith('blue');
    const mat = new THREE.MeshBasicMaterial({
      color: isBlue ? '#38bdf8' : '#fb7185',
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(this.ringGeo, mat);
    ring.position.copy(targetVisual.targetPosThree);
    if (target.endsWith('speaker')) {
      ring.rotation.y = Math.PI / 2;
      ring.position.x += isBlue ? 0.38 : -0.38;
    } else {
      ring.position.z += 0.22;
    }
    this.group.add(ring);

    this.rings.push({
      mesh: ring,
      mat,
      elapsed: 0,
      duration: 0.58,
    });
  }

  public getActiveShotCount(): number {
    return this.shots.length;
  }

  public update(dtSec: number, aimCtx?: ScoringAimContext): void {
    const dt = Math.min(Math.max(dtSec, 0), 0.1);
    this.animTimeSec += dt;
    const pulse = 0.5 + 0.5 * Math.sin(this.animTimeSec * 5.0);

    // 0. Update 3D Aim & Scoring Sightline Range Rings when carrying a Note
    const showRings = Boolean(aimCtx?.hasGamePiece);
    for (const rr of this.rangeRings) {
      rr.mesh.visible = showRings;
      if (!showRings || !aimCtx) continue;
      const dist = Math.hypot(aimCtx.robotWpiX - rr.wpiX, aimCtx.robotWpiY - rr.wpiY);
      const inRange = dist <= rr.rangeM;
      const approaching = dist <= rr.rangeM + 2.4;
      if (inRange) {
        rr.mat.color.set('#22c55e');
        rr.mat.opacity = 0.62 + pulse * 0.26;
      } else if (approaching) {
        rr.mat.color.set('#f59e0b');
        rr.mat.opacity = 0.36 + pulse * 0.14;
      } else {
        rr.mat.color.set(rr.isBlue ? '#38bdf8' : '#fb7185');
        rr.mat.opacity = 0.18 + pulse * 0.06;
      }
    }

    // 1. Advance flying Note parabolic arcs
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i];
      s.elapsed += dt;
      const t = Math.min(1, s.elapsed / s.duration);

      const x = THREE.MathUtils.lerp(s.startPos.x, s.endPos.x, t);
      const z = THREE.MathUtils.lerp(s.startPos.z, s.endPos.z, t);
      // Smooth quadratic Bezier arc peaking at peakHeight
      const yLinear = THREE.MathUtils.lerp(s.startPos.y, s.endPos.y, t);
      const arcBoost = 4 * t * (1 - t) * (s.peakHeight - (s.startPos.y + s.endPos.y) / 2);
      const y = yLinear + Math.max(0, arcBoost);

      s.mesh.position.set(x, y, z);
      s.mesh.rotation.y += dt * 14;
      s.mesh.rotation.z = Math.sin(t * Math.PI) * 0.45;

      if (t >= 0.92 && !s.hitFlashed) {
        s.hitFlashed = true;
        this.triggerGoalFlash(s.target);
      }

      if (t >= 1) {
        this.group.remove(s.mesh);
        this.shots.splice(i, 1);
      }
    }

    // 2. Advance expanding score impact rings
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.elapsed += dt;
      const t = Math.min(1, r.elapsed / r.duration);
      const scale = 1 + t * 2.8;
      r.mesh.scale.set(scale, scale, 1);
      r.mat.opacity = (1 - t) * 0.9;
      if (t >= 1) {
        this.group.remove(r.mesh);
        r.mat.dispose();
        this.rings.splice(i, 1);
      }
    }

    // 3. Decay Speaker/Amp emissive hit flashes back to baseline
    for (const [targetId, remaining] of this.goalFlashTimers.entries()) {
      const next = Math.max(0, remaining - dt);
      const targetVisual = this.arena.scoringTargets[targetId];
      if (targetVisual) {
        const pulse = next > 0 ? Math.sin((next / 0.85) * Math.PI) * 3.8 : 0;
        targetVisual.glowMat.emissiveIntensity = targetVisual.baseEmissiveIntensity + pulse;
      }
      if (next <= 0) {
        this.goalFlashTimers.delete(targetId);
      } else {
        this.goalFlashTimers.set(targetId, next);
      }
    }
  }

  public clear(): void {
    for (const s of this.shots) {
      this.group.remove(s.mesh);
    }
    this.shots = [];
    for (const r of this.rings) {
      this.group.remove(r.mesh);
      r.mat.dispose();
    }
    this.rings = [];
    for (const targetId of this.goalFlashTimers.keys()) {
      const tv = this.arena.scoringTargets[targetId];
      if (tv) tv.glowMat.emissiveIntensity = tv.baseEmissiveIntensity;
    }
    this.goalFlashTimers.clear();
    for (const rr of this.rangeRings) {
      rr.mesh.visible = false;
    }
  }

  public dispose(): void {
    this.clear();
    for (const rr of this.rangeRings) {
      this.group.remove(rr.mesh);
      rr.mesh.geometry.dispose();
      rr.mat.dispose();
    }
    this.rangeRings = [];
    this.noteGeo.dispose();
    this.noteMat.dispose();
    this.ringGeo.dispose();
    this.group.parent?.remove(this.group);
  }
}
