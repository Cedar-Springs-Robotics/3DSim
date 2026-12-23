import {
  AUTO_LEAVE_X_M,
  BLUE_AMP_WPI,
  BLUE_SPEAKER_WPI,
  FIELD_LENGTH_M,
  FIELD_WIDTH_M,
  GAME_PIECE_SPAWNS,
  RED_AMP_WPI,
  RED_AUTO_LEAVE_X_M,
  RED_SPEAKER_WPI,
  ROBOT_BUMPER_HALF_M,
} from '../core/constants';
import {
  exportCustomAutonToJava,
  isCustomWaypointAction,
  sanitizeCustomWaypoints,
  STARTER_CUSTOM_AUTON,
  type CustomAutonWaypoint,
  type CustomWaypointAction,
} from '../core/customAuton';
import { isKeyboardFocused, trapFocusInContainer } from './focusTrap';

export {
  exportCustomAutonToJava,
  sanitizeCustomWaypoints,
  STARTER_CUSTOM_AUTON,
  type CustomAutonWaypoint,
  type CustomWaypointAction,
};

export interface AutonBuilderCallbacks {
  onRunCustomAuton: (waypoints: CustomAutonWaypoint[], preload: boolean) => void;
  onOpenChange?: (open: boolean) => void;
}

const ACTION_LABELS: Record<CustomWaypointAction, string> = {
  move: 'Move',
  intake: 'Intake',
  'shoot-speaker': 'Shoot Speaker',
  'score-amp': 'Score Amp',
};

/**
 * Feature 5: Interactive Custom Autonomous Path Builder Modal.
 * - Click 2D FRC field canvas to add waypoints, click nodes to select/edit
 * - Edit Heading (-180°..180°) & Action (Move / Intake / Shoot Speaker / Score Amp)
 * - Toggle Start with Preload, Load Starter Template, Undo, Clear
 * - Run Custom Auto Live in the 3D simulator
 * - Export clean WPILib `AutonEngine.java` code with one-click Copy to Clipboard
 */
export class AutonBuilderModal {
  private backdropEl: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private listEl: HTMLElement;
  private preloadCheckEl: HTMLInputElement;
  private headingRangeEl: HTMLInputElement;
  private headingValEl: HTMLElement;
  private actionSelectEl: HTMLSelectElement;
  private inspectorWrapEl: HTMLElement;
  private inspectorTitleEl: HTMLElement;
  private javaWrapEl: HTMLElement;
  private javaCodeEl: HTMLElement;
  private copyStatusEl: HTMLElement;
  private closeBtnEl: HTMLButtonElement;
  private runBtnEl: HTMLButtonElement;

  private callbacks: AutonBuilderCallbacks;
  private abort = new AbortController();
  private open = false;
  private lastFocused: HTMLElement | null = null;
  private restoreFocus = false;
  private copyTimer: ReturnType<typeof setTimeout> | null = null;

  private waypoints: CustomAutonWaypoint[] = STARTER_CUSTOM_AUTON.map((w) => ({ ...w }));
  private selectedIndex = 0;
  private preload = true;

  private readonly cssW = 540;
  private readonly cssH = 270;

  constructor(backdropEl: HTMLElement, callbacks: AutonBuilderCallbacks) {
    this.backdropEl = backdropEl;
    this.callbacks = callbacks;

    this.canvas = backdropEl.querySelector('#auton-builder-canvas') as HTMLCanvasElement;
    this.ctx = this.canvas.getContext('2d');
    this.listEl = backdropEl.querySelector('#auton-wp-list')!;
    this.preloadCheckEl = backdropEl.querySelector('#auton-preload-check') as HTMLInputElement;
    this.headingRangeEl = backdropEl.querySelector('#auton-wp-heading') as HTMLInputElement;
    this.headingValEl = backdropEl.querySelector('#auton-wp-heading-val')!;
    this.actionSelectEl = backdropEl.querySelector('#auton-wp-action') as HTMLSelectElement;
    this.inspectorWrapEl = backdropEl.querySelector('#auton-wp-inspector')!;
    this.inspectorTitleEl = backdropEl.querySelector('#auton-wp-inspector-title')!;
    this.javaWrapEl = backdropEl.querySelector('#auton-java-wrap')!;
    this.javaCodeEl = backdropEl.querySelector('#auton-java-code')!;
    this.copyStatusEl = backdropEl.querySelector('#auton-copy-status')!;
    this.closeBtnEl = backdropEl.querySelector('#btn-auton-builder-close') as HTMLButtonElement;
    this.runBtnEl = backdropEl.querySelector('#btn-auton-run-live') as HTMLButtonElement;

    const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);
    this.canvas.width = Math.round(this.cssW * dpr);
    this.canvas.height = Math.round(this.cssH * dpr);
    if (this.ctx) {
      this.ctx.scale(dpr, dpr);
    }

    this.wireEvents();
    this.renderAll();
  }

  public isOpen(): boolean {
    return this.open;
  }

  public setOpen(open: boolean): void {
    const wasOpen = this.open;
    this.open = open;
    this.backdropEl.classList.toggle('hidden', !open);

    if (open && !wasOpen) {
      const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      this.lastFocused = activeEl;
      this.restoreFocus = isKeyboardFocused(activeEl);
      this.renderAll();
      this.closeBtnEl.focus();
      this.callbacks.onOpenChange?.(true);
    } else if (!open && wasOpen) {
      if (this.restoreFocus && this.lastFocused && document.contains(this.lastFocused)) {
        this.lastFocused.focus();
      } else if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      this.lastFocused = null;
      this.restoreFocus = false;
      this.callbacks.onOpenChange?.(false);
    }
  }

  public getWaypoints(): CustomAutonWaypoint[] {
    return this.waypoints.map((w) => ({ ...w }));
  }

  public setWaypoints(waypoints: ReadonlyArray<CustomAutonWaypoint>, preload?: boolean): void {
    this.waypoints = sanitizeCustomWaypoints(waypoints);
    if (typeof preload === 'boolean') {
      this.preload = preload;
      this.preloadCheckEl.checked = preload;
    }
    this.selectedIndex = Math.min(this.selectedIndex, Math.max(0, this.waypoints.length - 1));
    this.renderAll();
  }

  private toCanvas(wpiX: number, wpiY: number): { x: number; y: number } {
    const pad = 14;
    const drawW = this.cssW - pad * 2;
    const drawH = this.cssH - pad * 2;
    return {
      x: pad + (wpiX / FIELD_LENGTH_M) * drawW,
      y: pad + ((FIELD_WIDTH_M - wpiY) / FIELD_WIDTH_M) * drawH,
    };
  }

  private canvasToWpi(cssX: number, cssY: number): { x: number; y: number } {
    const pad = 14;
    const drawW = this.cssW - pad * 2;
    const drawH = this.cssH - pad * 2;
    const rawX = ((cssX - pad) / drawW) * FIELD_LENGTH_M;
    const rawY = FIELD_WIDTH_M - ((cssY - pad) / drawH) * FIELD_WIDTH_M;
    const x = Math.max(ROBOT_BUMPER_HALF_M, Math.min(FIELD_LENGTH_M - ROBOT_BUMPER_HALF_M, rawX));
    const y = Math.max(ROBOT_BUMPER_HALF_M, Math.min(FIELD_WIDTH_M - ROBOT_BUMPER_HALF_M, rawY));
    return { x: Number(x.toFixed(2)), y: Number(y.toFixed(2)) };
  }

  private wireEvents(): void {
    const { signal } = this.abort;

    this.closeBtnEl.addEventListener('click', () => this.setOpen(false), { signal });
    this.backdropEl.addEventListener(
      'click',
      (e) => {
        if (e.target === this.backdropEl) this.setOpen(false);
      },
      { signal },
    );
    this.backdropEl.addEventListener(
      'keydown',
      (e) => {
        if (this.open) trapFocusInContainer(this.backdropEl, e);
      },
      { signal },
    );

    this.canvas.addEventListener(
      'click',
      (e) => {
        const rect = this.canvas.getBoundingClientRect();
        const scaleX = this.cssW / rect.width;
        const scaleY = this.cssH / rect.height;
        const cx = (e.clientX - rect.left) * scaleX;
        const cy = (e.clientY - rect.top) * scaleY;

        // Check if clicking an existing waypoint node first
        for (let i = 0; i < this.waypoints.length; i++) {
          const pt = this.toCanvas(this.waypoints[i].x, this.waypoints[i].y);
          if (Math.hypot(cx - pt.x, cy - pt.y) <= 13) {
            this.selectedIndex = i;
            this.renderAll();
            return;
          }
        }

        // Otherwise append a new waypoint at clicked field coordinate
        const wpi = this.canvasToWpi(cx, cy);
        let defaultHeading = 0;
        if (this.waypoints.length > 0) {
          const prev = this.waypoints[this.waypoints.length - 1];
          defaultHeading = Math.round(
            (Math.atan2(wpi.y - prev.y, wpi.x - prev.x) * 180) / Math.PI,
          );
        }
        this.waypoints.push({
          x: wpi.x,
          y: wpi.y,
          headingDeg: defaultHeading,
          action: 'move',
        });
        this.selectedIndex = this.waypoints.length - 1;
        this.renderAll();
      },
      { signal },
    );

    this.preloadCheckEl.addEventListener(
      'change',
      () => {
        this.preload = this.preloadCheckEl.checked;
        this.refreshJavaPreviewIfVisible();
      },
      { signal },
    );

    this.headingRangeEl.addEventListener(
      'input',
      () => {
        const wp = this.waypoints[this.selectedIndex];
        if (!wp) return;
        wp.headingDeg = Number(this.headingRangeEl.value);
        this.headingValEl.textContent = `${wp.headingDeg}°`;
        this.drawCanvas();
        this.renderWaypointList();
        this.refreshJavaPreviewIfVisible();
      },
      { signal },
    );

    this.actionSelectEl.addEventListener(
      'change',
      () => {
        const wp = this.waypoints[this.selectedIndex];
        if (!wp) return;
        const val = this.actionSelectEl.value;
        if (isCustomWaypointAction(val)) {
          wp.action = val;
          this.drawCanvas();
          this.renderWaypointList();
          this.refreshJavaPreviewIfVisible();
        }
      },
      { signal },
    );

    this.backdropEl.querySelector('#btn-auton-template')?.addEventListener(
      'click',
      () => {
        this.waypoints = STARTER_CUSTOM_AUTON.map((w) => ({ ...w }));
        this.preload = true;
        this.preloadCheckEl.checked = true;
        this.selectedIndex = 0;
        this.renderAll();
      },
      { signal },
    );

    this.backdropEl.querySelector('#btn-auton-undo')?.addEventListener(
      'click',
      () => {
        if (this.waypoints.length > 0) {
          this.waypoints.pop();
          this.selectedIndex = Math.max(0, Math.min(this.selectedIndex, this.waypoints.length - 1));
          this.renderAll();
        }
      },
      { signal },
    );

    this.backdropEl.querySelector('#btn-auton-clear')?.addEventListener(
      'click',
      () => {
        this.waypoints = [];
        this.selectedIndex = 0;
        this.renderAll();
      },
      { signal },
    );

    this.backdropEl.querySelector('#btn-auton-delete-wp')?.addEventListener(
      'click',
      () => {
        if (this.selectedIndex >= 0 && this.selectedIndex < this.waypoints.length) {
          this.waypoints.splice(this.selectedIndex, 1);
          this.selectedIndex = Math.max(0, Math.min(this.selectedIndex, this.waypoints.length - 1));
          this.renderAll();
        }
      },
      { signal },
    );

    this.runBtnEl.addEventListener(
      'click',
      () => {
        if (this.waypoints.length === 0) return;
        const copy = this.getWaypoints();
        const preload = this.preload;
        this.setOpen(false);
        this.callbacks.onRunCustomAuton(copy, preload);
      },
      { signal },
    );

    this.backdropEl.querySelector('#btn-auton-export-java')?.addEventListener(
      'click',
      () => {
        this.javaWrapEl.classList.remove('hidden');
        this.javaCodeEl.textContent = exportCustomAutonToJava(this.waypoints, this.preload);
      },
      { signal },
    );

    this.backdropEl.querySelector('#btn-auton-copy-java')?.addEventListener(
      'click',
      async () => {
        const code = exportCustomAutonToJava(this.waypoints, this.preload);
        this.javaCodeEl.textContent = code;
        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(code);
          }
          this.showCopiedFeedback('Copied!');
        } catch {
          this.showCopiedFeedback('Select & copy code');
        }
      },
      { signal },
    );
  }

  private showCopiedFeedback(text: string): void {
    this.copyStatusEl.textContent = text;
    this.copyStatusEl.classList.remove('hidden');
    if (this.copyTimer !== null) clearTimeout(this.copyTimer);
    this.copyTimer = setTimeout(() => {
      this.copyStatusEl.classList.add('hidden');
      this.copyTimer = null;
    }, 2000);
  }

  private refreshJavaPreviewIfVisible(): void {
    if (!this.javaWrapEl.classList.contains('hidden')) {
      this.javaCodeEl.textContent = exportCustomAutonToJava(this.waypoints, this.preload);
    }
  }

  private renderAll(): void {
    this.runBtnEl.disabled = this.waypoints.length === 0;
    this.drawCanvas();
    this.renderWaypointList();
    this.renderInspector();
    this.refreshJavaPreviewIfVisible();
  }

  private renderInspector(): void {
    const wp = this.waypoints[this.selectedIndex];
    this.inspectorWrapEl.classList.toggle('hidden', !wp);
    if (!wp) return;
    this.inspectorTitleEl.textContent = `WP #${this.selectedIndex + 1} (${wp.x.toFixed(2)}m, ${wp.y.toFixed(2)}m)`;
    this.headingRangeEl.value = String(wp.headingDeg);
    this.headingValEl.textContent = `${wp.headingDeg}°`;
    this.actionSelectEl.value = wp.action;
  }

  private renderWaypointList(): void {
    this.listEl.textContent = '';
    if (this.waypoints.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'auton-wp-empty';
      empty.textContent = 'Click anywhere on the FRC field to place your start pose & waypoints.';
      this.listEl.appendChild(empty);
      return;
    }

    this.waypoints.forEach((wp, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `auton-wp-item${idx === this.selectedIndex ? ' active' : ''}`;

      const badge = document.createElement('span');
      badge.className = 'auton-wp-num';
      badge.textContent = String(idx + 1);

      const coords = document.createElement('span');
      coords.className = 'auton-wp-coords';
      coords.textContent = `(${wp.x.toFixed(1)}, ${wp.y.toFixed(1)}) · ${wp.headingDeg}°`;

      const act = document.createElement('span');
      act.className = `auton-wp-action action-${wp.action}`;
      act.textContent = ACTION_LABELS[wp.action];

      btn.append(badge, coords, act);
      btn.addEventListener('click', () => {
        this.selectedIndex = idx;
        this.renderAll();
      });
      this.listEl.appendChild(btn);
    });
  }

  private drawCanvas(): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const pad = 14;
    const drawW = this.cssW - pad * 2;
    const drawH = this.cssH - pad * 2;

    ctx.clearRect(0, 0, this.cssW, this.cssH);

    // Carpet background
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(pad, pad, drawW, drawH);

    // Alliance Auto Zones
    const blueAutoPt = this.toCanvas(AUTO_LEAVE_X_M, 0);
    const redAutoPt = this.toCanvas(RED_AUTO_LEAVE_X_M, 0);
    ctx.fillStyle = 'rgba(37, 99, 235, 0.16)';
    ctx.fillRect(pad, pad, blueAutoPt.x - pad, drawH);
    ctx.fillStyle = 'rgba(220, 38, 38, 0.16)';
    ctx.fillRect(redAutoPt.x, pad, pad + drawW - redAutoPt.x, drawH);

    // Field border & center line
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(pad, pad, drawW, drawH);

    ctx.beginPath();
    ctx.moveTo(this.cssW / 2, pad);
    ctx.lineTo(this.cssW / 2, pad + drawH);
    ctx.stroke();

    // Auto Leave Lines
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = '#60a5fa';
    ctx.beginPath();
    ctx.moveTo(blueAutoPt.x, pad);
    ctx.lineTo(blueAutoPt.x, pad + drawH);
    ctx.stroke();

    ctx.strokeStyle = '#f87171';
    ctx.beginPath();
    ctx.moveTo(redAutoPt.x, pad);
    ctx.lineTo(redAutoPt.x, pad + drawH);
    ctx.stroke();
    ctx.restore();

    // Landmarks: Speakers & Amps
    const bSpk = this.toCanvas(BLUE_SPEAKER_WPI.x, BLUE_SPEAKER_WPI.y);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(pad, bSpk.y - 24, 10, 48);

    const rSpk = this.toCanvas(RED_SPEAKER_WPI.x, RED_SPEAKER_WPI.y);
    ctx.fillStyle = '#fb7185';
    ctx.fillRect(pad + drawW - 10, rSpk.y - 24, 10, 48);

    const bAmp = this.toCanvas(BLUE_AMP_WPI.x, BLUE_AMP_WPI.y);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(bAmp.x - 14, pad, 28, 8);

    const rAmp = this.toCanvas(RED_AMP_WPI.x, RED_AMP_WPI.y);
    ctx.fillStyle = '#fb7185';
    ctx.fillRect(rAmp.x - 14, pad, 28, 8);

    // Labels for landmarks
    ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
    ctx.font = '700 9px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('BLUE AMP', bAmp.x, pad + 18);
    ctx.fillText('RED AMP', rAmp.x, pad + 18);
    ctx.fillText('AUTO', blueAutoPt.x + 16, pad + drawH - 6);
    ctx.fillText('AUTO', redAutoPt.x - 16, pad + drawH - 6);

    // Field Notes
    for (const piece of GAME_PIECE_SPAWNS) {
      if (piece.kind !== 'note') continue;
      const pt = this.toCanvas(piece.wpiX, piece.wpiY);
      ctx.strokeStyle = 'rgba(255, 106, 26, 0.72)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 4.5, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Connecting path lines
    if (this.waypoints.length >= 2) {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      this.waypoints.forEach((wp, idx) => {
        const pt = this.toCanvas(wp.x, wp.y);
        if (idx === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      });
      ctx.stroke();
    }

    // Waypoint nodes + heading arrows
    this.waypoints.forEach((wp, idx) => {
      const pt = this.toCanvas(wp.x, wp.y);
      const isSelected = idx === this.selectedIndex;
      const rad = (-wp.headingDeg * Math.PI) / 180;

      // Heading arrow ray
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y);
      ctx.lineTo(pt.x + Math.cos(rad) * 18, pt.y + Math.sin(rad) * 18);
      ctx.stroke();

      // Node circle colored by action
      const fill =
        wp.action === 'shoot-speaker'
          ? '#f97316'
          : wp.action === 'score-amp'
            ? '#eab308'
            : wp.action === 'intake'
              ? '#22c55e'
              : '#3b82f6';
      ctx.fillStyle = fill;
      ctx.strokeStyle = isSelected ? '#ffffff' : '#0f172a';
      ctx.lineWidth = isSelected ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, isSelected ? 10.5 : 8.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Number label
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 10px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(idx + 1), pt.x, pt.y + 0.5);
    });
  }

  public dispose(): void {
    this.abort.abort();
    if (this.copyTimer !== null) {
      clearTimeout(this.copyTimer);
      this.copyTimer = null;
    }
  }
}
