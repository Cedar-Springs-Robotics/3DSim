import {
  BLUE_AMP_WPI,
  BLUE_SPEAKER_WPI,
  FIELD_LENGTH_M,
  FIELD_WIDTH_M,
  RED_AMP_WPI,
  RED_SPEAKER_WPI,
  ROBOT_BUMPER_SIZE_M,
  STAGE_PILLAR_SPAWNS,
} from '../core/constants';
import type { SimStateSnapshot } from '../core/types';
import { getScenarioDefinition } from '../training/scenarios';

/**
 * Feature 2: Live 2D Overhead FRC Field Mini-Map PiP (`N` hotkey + toggle button).
 * Renders field lines, Speakers/Amps, stage pillars, dynamic Notes/Cubes,
 * active Training gates/docks/cones/scoring zone/defenders, PB Ghost robot,
 * and live player robot footprint + heading arrow + carried Note indicator.
 */
export class FieldMiniMap {
  private containerEl: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private visible = true;

  private readonly cssW = 224;
  private readonly cssH = 112;

  constructor(containerEl: HTMLElement, canvas: HTMLCanvasElement) {
    this.containerEl = containerEl;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');

    const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);
    this.canvas.width = Math.round(this.cssW * dpr);
    this.canvas.height = Math.round(this.cssH * dpr);
    this.canvas.style.width = `${this.cssW}px`;
    this.canvas.style.height = `${this.cssH}px`;
    if (this.ctx) {
      this.ctx.scale(dpr, dpr);
    }

    // Default visible on desktop (>900px), compactly hidden on small screens until toggled
    const defaultOpen = typeof window === 'undefined' ? true : window.innerWidth > 900;
    this.setVisible(defaultOpen);
  }

  public isVisible(): boolean {
    return this.visible;
  }

  public setVisible(visible: boolean): void {
    this.visible = visible;
    this.containerEl.classList.toggle('hidden', !visible);
  }

  public toggle(): boolean {
    this.setVisible(!this.visible);
    return this.visible;
  }

  private toCanvas(wpiX: number, wpiY: number): { x: number; y: number } {
    const pad = 6;
    const drawW = this.cssW - pad * 2;
    const drawH = this.cssH - pad * 2;
    const x = pad + (wpiX / FIELD_LENGTH_M) * drawW;
    // WPILib +Y is Left wall (top of overhead map)
    const y = pad + ((FIELD_WIDTH_M - wpiY) / FIELD_WIDTH_M) * drawH;
    return { x, y };
  }

  private metersToPx(m: number): number {
    const pad = 6;
    return (m / FIELD_LENGTH_M) * (this.cssW - pad * 2);
  }

  public render(snap: SimStateSnapshot): void {
    if (!this.visible || !this.ctx) return;
    const ctx = this.ctx;
    const w = this.cssW;
    const h = this.cssH;
    const pad = 6;
    const drawW = w - pad * 2;
    const drawH = h - pad * 2;

    ctx.clearRect(0, 0, w, h);

    // 1. Field Carpet
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(pad, pad, drawW, drawH);

    // Blue & Red alliance wing tinting
    const wingPx = this.metersToPx(3.3);
    ctx.fillStyle = 'rgba(37, 99, 235, 0.22)';
    ctx.fillRect(pad, pad, wingPx, drawH);
    ctx.fillStyle = 'rgba(220, 38, 38, 0.22)';
    ctx.fillRect(pad + drawW - wingPx, pad, wingPx, drawH);

    // Field border & center line
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)';
    ctx.lineWidth = 1;
    ctx.strokeRect(pad, pad, drawW, drawH);

    ctx.beginPath();
    ctx.moveTo(w / 2, pad);
    ctx.lineTo(w / 2, pad + drawH);
    ctx.stroke();

    // Auto lines
    ctx.strokeStyle = 'rgba(96, 165, 250, 0.5)';
    ctx.beginPath();
    ctx.moveTo(pad + wingPx, pad);
    ctx.lineTo(pad + wingPx, pad + drawH);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(248, 113, 113, 0.5)';
    ctx.beginPath();
    ctx.moveTo(pad + drawW - wingPx, pad);
    ctx.lineTo(pad + drawW - wingPx, pad + drawH);
    ctx.stroke();

    // 2. Speakers & Amps
    const bSpk = this.toCanvas(BLUE_SPEAKER_WPI.x, BLUE_SPEAKER_WPI.y);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(pad, bSpk.y - 10, 6, 20);

    const rSpk = this.toCanvas(RED_SPEAKER_WPI.x, RED_SPEAKER_WPI.y);
    ctx.fillStyle = '#fb7185';
    ctx.fillRect(pad + drawW - 6, rSpk.y - 10, 6, 20);

    const bAmp = this.toCanvas(BLUE_AMP_WPI.x, BLUE_AMP_WPI.y);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(bAmp.x - 6, pad, 12, 4);

    const rAmp = this.toCanvas(RED_AMP_WPI.x, RED_AMP_WPI.y);
    ctx.fillStyle = '#fb7185';
    ctx.fillRect(rAmp.x - 6, pad, 12, 4);

    // Stage pillars
    ctx.fillStyle = 'rgba(148, 163, 184, 0.65)';
    for (const p of STAGE_PILLAR_SPAWNS) {
      const pos = this.toCanvas(p.wpiX, p.wpiY);
      ctx.fillRect(pos.x - 2, pos.y - 2, 4, 4);
    }

    // 3. Active Training Scenario Props (gates, docks, cones, scoring zone, defenders)
    const training = snap.training;
    if (training.id !== 'free') {
      const def = getScenarioDefinition(training.id);
      if (def) {
        if (def.scoringZone) {
          const tl = this.toCanvas(def.scoringZone.xMin, def.scoringZone.yMax);
          const br = this.toCanvas(def.scoringZone.xMax, def.scoringZone.yMin);
          ctx.fillStyle = 'rgba(16, 185, 129, 0.25)';
          ctx.strokeStyle = '#34d399';
          ctx.lineWidth = 1.2;
          ctx.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
          ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
        }

        // Cones
        for (const c of def.cones) {
          const pos = this.toCanvas(c.wpiX, c.wpiY);
          ctx.fillStyle = '#fb923c';
          ctx.beginPath();
          ctx.moveTo(pos.x, pos.y - 3.5);
          ctx.lineTo(pos.x - 3, pos.y + 2.5);
          ctx.lineTo(pos.x + 3, pos.y + 2.5);
          ctx.closePath();
          ctx.fill();
        }

        // Gates
        def.gates.forEach((g, idx) => {
          const pos = this.toCanvas(g.wpiX, g.wpiY);
          const isDone = idx < training.progressIndex || training.status === 'completed';
          const isActive = idx === training.progressIndex && training.status === 'running';
          ctx.strokeStyle = isDone ? '#22c55e' : isActive ? '#38bdf8' : 'rgba(148, 163, 184, 0.5)';
          ctx.lineWidth = isActive ? 2 : 1.1;
          ctx.beginPath();
          ctx.arc(pos.x, pos.y, isActive ? 6 : 4.2, 0, Math.PI * 2);
          ctx.stroke();
        });

        // Docks
        const activeDockIdx = training.progressIndex - def.gates.length;
        def.docks.forEach((d, idx) => {
          const pos = this.toCanvas(d.wpiX, d.wpiY);
          const isDone = idx < activeDockIdx || training.status === 'completed';
          const isActive = idx === activeDockIdx && training.status === 'running';
          ctx.strokeStyle = isDone ? '#22c55e' : isActive ? '#38bdf8' : 'rgba(148, 163, 184, 0.5)';
          ctx.lineWidth = isActive ? 1.8 : 1;
          ctx.strokeRect(pos.x - 5, pos.y - 5, 10, 10);
        });
      }

      // Patrolling Red Defenders
      for (const d of training.defenders) {
        const pos = this.toCanvas(d.wpiX, d.wpiY);
        ctx.fillStyle = '#ef4444';
        ctx.strokeStyle = '#fecaca';
        ctx.lineWidth = 1;
        ctx.fillRect(pos.x - 5, pos.y - 5, 10, 10);
        ctx.strokeRect(pos.x - 5, pos.y - 5, 10, 10);
      }
    }

    // 4. Dynamic Field Game Pieces (Notes & Cubes)
    for (const piece of snap.gamePieces) {
      const pos = this.toCanvas(piece.wpiPosition.x, piece.wpiPosition.y);
      if (piece.kind === 'note') {
        ctx.strokeStyle = '#ff6a1a';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, 2.7, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = '#a855f7';
        ctx.fillRect(pos.x - 2.3, pos.y - 2.3, 4.6, 4.6);
      }
    }

    // 5. PB Ghost Robot (when racing a saved Personal Best ghost!)
    if (snap.ghost.active && snap.ghost.currentPose) {
      this.drawRobotFootprint(
        ctx,
        snap.ghost.currentPose.x,
        snap.ghost.currentPose.y,
        snap.ghost.currentPose.headingDeg,
        'rgba(34, 211, 238, 0.28)',
        '#22d3ee',
        false,
      );
    }

    // 5b. Remote Multiplayer Robots (3v3 Blue vs Red!)
    if (snap.remoteRobots.length > 0) {
      for (const bot of snap.remoteRobots) {
        const fillBot = bot.alliance === 'blue' ? '#2563eb' : '#dc2626';
        const strokeBot = bot.alliance === 'blue' ? '#93c5fd' : '#fca5a5';
        this.drawRobotFootprint(
          ctx,
          bot.wpiX,
          bot.wpiY,
          bot.headingDeg,
          fillBot,
          strokeBot,
          bot.hasGamePiece,
        );
      }
    }

    // 6. Live Player Robot Footprint + Heading Arrow + Carried Note dot
    const isSpectating =
      snap.sessionMode === 'multiplayer' &&
      snap.multiplayer.inRoom &&
      snap.multiplayer.yourRole === 'spectator';
    if (!isSpectating) {
      const robotPose =
        snap.mode === 'physics'
          ? {
              x: snap.renderedPose.wpiX,
              y: snap.renderedPose.wpiY,
              headingDeg: snap.renderedPose.headingDeg,
            }
          : {
              x: snap.telemetry.x,
              y: snap.telemetry.y,
              headingDeg: snap.telemetry.headingDeg,
            };

      const fill = snap.alliance === 'blue' ? '#3b82f6' : '#ef4444';
      const stroke = '#facc15'; // Gold outline distinguishes your own robot in multiplayer!
      this.drawRobotFootprint(
        ctx,
        robotPose.x,
        robotPose.y,
        robotPose.headingDeg,
        fill,
        snap.remoteRobots.length > 0 ? stroke : snap.alliance === 'blue' ? '#93c5fd' : '#fca5a5',
        snap.match.hasGamePiece,
      );
    }
  }

  private drawRobotFootprint(
    ctx: CanvasRenderingContext2D,
    wpiX: number,
    wpiY: number,
    headingDeg: number,
    fillStyle: string,
    strokeStyle: string,
    hasNote: boolean,
  ): void {
    const pos = this.toCanvas(wpiX, wpiY);
    const sizePx = Math.max(9, this.metersToPx(ROBOT_BUMPER_SIZE_M));
    const half = sizePx / 2;

    ctx.save();
    ctx.translate(pos.x, pos.y);
    // Canvas Y is inverted relative to WPILib +Y, so CCW+ headingDeg rotates by -rad
    ctx.rotate((-headingDeg * Math.PI) / 180);

    ctx.fillStyle = fillStyle;
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = 1.5;
    ctx.fillRect(-half, -half, sizePx, sizePx);
    ctx.strokeRect(-half, -half, sizePx, sizePx);

    // Directional heading arrow (+X forward)
    ctx.fillStyle = '#4ade80';
    ctx.beginPath();
    ctx.moveTo(half + 4, 0);
    ctx.lineTo(half - 1.5, -3);
    ctx.lineTo(half - 1.5, 3);
    ctx.closePath();
    ctx.fill();

    // Orange Note dot when carrying
    if (hasNote) {
      ctx.fillStyle = '#ff6a1a';
      ctx.beginPath();
      ctx.arc(0, 0, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }
}
