import * as THREE from 'three';
import type { ScoringTargetId } from '../core/localMatchEngine';
import type { ArenaAssets } from './arenaBuilder';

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

  public update(dtSec: number): void {
    const dt = Math.min(Math.max(dtSec, 0), 0.1);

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
  }
}
