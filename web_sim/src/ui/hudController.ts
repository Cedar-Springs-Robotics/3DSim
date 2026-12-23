import { CAMERA_PRESETS } from '../core/constants';
import type {
  CadRotationPreset,
  CadScalePreset,
  CameraId,
  SimStateSnapshot,
} from '../core/types';
import type { SimEngine } from '../scene/simEngine';

const CAMERA_ORDER: CameraId[] = [
  'red-left',
  'red-center',
  'red-right',
  'blue-left',
  'blue-center',
  'blue-right',
  'robot',
  'overhead',
];

/**
 * Dark-glass FRC Telemetry HUD & Controls Overlay:
 * - Connection badge (NT4 LIVE 50 Hz / LOCAL SIM) + editable NT4 WebSocket URL
 * - Robot Pose (X, Y, Heading), Speeds, FPS, Mode toggle pill, Field-Relative toggle, Alliance bumper toggle
 * - 4-module live SVG swerve compass widget (shows real-time steer angle + speed vector for FL/FR/BL/BR)
 * - Camera switcher bar (1–6 Alliance Stations, R Robot POV, 0 Overhead Orbit)
 * - Collapsible CAD Import panel (.glb/.gltf file picker + drag-drop + scale/rotation presets + reset)
 */
export class HudController {
  private engine: SimEngine;
  private statusBadgeEl!: HTMLElement;
  private statusMetaEl!: HTMLElement;
  private ntUrlInputEl!: HTMLInputElement;
  private fpsEl!: HTMLElement;
  private poseXEl!: HTMLElement;
  private poseYEl!: HTMLElement;
  private poseHeadingEl!: HTMLElement;
  private speedLinEl!: HTMLElement;
  private speedOmegaEl!: HTMLElement;
  private activeCamBadgeEl!: HTMLElement;
  private modeBtnEl!: HTMLButtonElement;
  private fieldRelBtnEl!: HTMLButtonElement;
  private allianceBtnEl!: HTMLButtonElement;
  private cadStatusEl!: HTMLElement;
  private cadScaleSelectEl!: HTMLSelectElement;
  private cadRotSelectEl!: HTMLSelectElement;
  private dropOverlayEl!: HTMLElement;
  private cameraButtons = new Map<CameraId, HTMLButtonElement>();
  private swerveVectors: SVGLineElement[] = [];
  private swerveLabels: HTMLElement[] = [];

  constructor(engine: SimEngine) {
    this.engine = engine;
    this.bindElements();
    this.wireEvents();
  }

  private bindElements(): void {
    this.statusBadgeEl = document.getElementById('hud-conn-badge')!;
    this.statusMetaEl = document.getElementById('hud-conn-meta')!;
    this.ntUrlInputEl = document.getElementById('hud-nt-url') as HTMLInputElement;
    this.fpsEl = document.getElementById('hud-fps')!;
    this.poseXEl = document.getElementById('hud-pose-x')!;
    this.poseYEl = document.getElementById('hud-pose-y')!;
    this.poseHeadingEl = document.getElementById('hud-pose-heading')!;
    this.speedLinEl = document.getElementById('hud-speed-lin')!;
    this.speedOmegaEl = document.getElementById('hud-speed-omega')!;
    this.activeCamBadgeEl = document.getElementById('hud-active-cam')!;
    this.modeBtnEl = document.getElementById('btn-mode-toggle') as HTMLButtonElement;
    this.fieldRelBtnEl = document.getElementById('btn-field-rel') as HTMLButtonElement;
    this.allianceBtnEl = document.getElementById('btn-alliance') as HTMLButtonElement;
    this.cadStatusEl = document.getElementById('cad-status')!;
    this.cadScaleSelectEl = document.getElementById('cad-scale') as HTMLSelectElement;
    this.cadRotSelectEl = document.getElementById('cad-rotation') as HTMLSelectElement;
    this.dropOverlayEl = document.getElementById('drop-overlay')!;

    this.ntUrlInputEl.value = this.engine.nt4.getUrl();

    // Build camera switcher buttons
    const camBar = document.getElementById('camera-bar')!;
    camBar.innerHTML = '';
    for (const id of CAMERA_ORDER) {
      const preset = CAMERA_PRESETS[id];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cam-btn ${preset.alliance ? `cam-${preset.alliance}` : 'cam-util'}`;
      btn.dataset.camera = id;
      btn.textContent = preset.shortLabel;
      btn.title = `${preset.label} (Key ${preset.hotkey})`;
      btn.addEventListener('click', () => this.engine.setCamera(id));
      camBar.appendChild(btn);
      this.cameraButtons.set(id, btn);
    }

    // Bind 4 swerve compass SVG lines and text labels
    for (let i = 0; i < 4; i++) {
      this.swerveVectors.push(
        document.getElementById(`swerve-vec-${i}`) as unknown as SVGLineElement,
      );
      this.swerveLabels.push(document.getElementById(`swerve-lbl-${i}`)!);
    }
  }

  private wireEvents(): void {
    // NT4 URL connect button + Enter key
    const connectBtn = document.getElementById('btn-nt-connect')!;
    const applyNtUrl = () => {
      const nextUrl = this.ntUrlInputEl.value.trim();
      if (nextUrl) {
        this.engine.nt4.setUrl(nextUrl);
      }
    };
    connectBtn.addEventListener('click', applyNtUrl);
    this.ntUrlInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        applyNtUrl();
        this.ntUrlInputEl.blur();
      }
    });

    // Mode toggle (Visual vs Physics)
    this.modeBtnEl.addEventListener('click', () => this.engine.toggleMode());

    // Field-Relative toggle
    this.fieldRelBtnEl.addEventListener('click', () => {
      this.engine.setFieldRelative(!this.engine.input.isFieldRelative());
    });

    // Alliance bumper color toggle
    this.allianceBtnEl.addEventListener('click', () => this.engine.toggleAlliance());

    // Reset robot & field game pieces
    document.getElementById('btn-reset')!.addEventListener('click', () => {
      this.engine.resetAll();
    });

    // Collapsible CAD panel
    const cadToggleBtn = document.getElementById('btn-cad-panel-toggle')!;
    const cadBody = document.getElementById('cad-panel-body')!;
    cadToggleBtn.addEventListener('click', () => {
      const collapsed = cadBody.classList.toggle('collapsed');
      cadToggleBtn.textContent = collapsed ? 'CAD Import ▸' : 'CAD Import ▾';
    });

    // CAD File input
    const fileInput = document.getElementById('cad-file-input') as HTMLInputElement;
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      await this.handleCadFile(file);
      fileInput.value = '';
    });

    // CAD Scale & Rotation presets
    this.cadScaleSelectEl.addEventListener('change', () => {
      this.engine.cadLoader.setScalePreset(this.cadScaleSelectEl.value as CadScalePreset);
    });
    this.cadRotSelectEl.addEventListener('change', () => {
      this.engine.cadLoader.setRotationPreset(this.cadRotSelectEl.value as CadRotationPreset);
    });

    // Reset CAD back to default MAXSwerve robot
    document.getElementById('btn-cad-reset')!.addEventListener('click', () => {
      this.engine.cadLoader.resetToDefault();
      this.cadStatusEl.textContent = 'Default REV MAXSwerve (9721)';
    });

    // Drag-and-drop .glb / .gltf anywhere onto viewport
    let dragDepth = 0;
    window.addEventListener('dragenter', (e) => {
      e.preventDefault();
      dragDepth += 1;
      this.dropOverlayEl.classList.add('visible');
    });
    window.addEventListener('dragover', (e) => {
      e.preventDefault();
    });
    window.addEventListener('dragleave', () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        this.dropOverlayEl.classList.remove('visible');
      }
    });
    window.addEventListener('drop', async (e) => {
      e.preventDefault();
      dragDepth = 0;
      this.dropOverlayEl.classList.remove('visible');
      const file = e.dataTransfer?.files?.[0];
      if (file && /\.(glb|gltf)$/i.test(file.name)) {
        await this.handleCadFile(file);
      }
    });
  }

  private async handleCadFile(file: File): Promise<void> {
    this.cadStatusEl.textContent = `Loading ${file.name}...`;
    try {
      const res = await this.engine.cadLoader.loadFromFile(file);
      this.cadStatusEl.textContent = `${res.fileName} (${res.meshCount} meshes, ${res.sizeMeters.x.toFixed(2)}×${res.sizeMeters.z.toFixed(2)}m)`;
    } catch (err) {
      this.cadStatusEl.textContent = `Load error: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  public render(snap: SimStateSnapshot): void {
    // 1. Connection badge
    const isLive = snap.connection.source === 'NT4 LIVE';
    this.statusBadgeEl.textContent = isLive
      ? `NT4 LIVE · ${snap.connection.telemetryHz} Hz`
      : 'LOCAL SIM';
    this.statusBadgeEl.className = `conn-badge ${isLive ? 'live' : 'local'}`;
    this.statusMetaEl.textContent = isLive
      ? `Heartbeat ${snap.connection.heartbeat.toFixed(1)}s`
      : 'Fallback kinematics (waiting for NT4)';

    // 2. FPS
    this.fpsEl.textContent = `${snap.fps} FPS`;

    // 3. Pose & Speeds
    const pose = snap.mode === 'physics' ? snap.renderedPose : {
      wpiX: snap.telemetry.x,
      wpiY: snap.telemetry.y,
      headingDeg: snap.telemetry.headingDeg,
    };
    this.poseXEl.textContent = `${pose.wpiX.toFixed(2)} m`;
    this.poseYEl.textContent = `${pose.wpiY.toFixed(2)} m`;
    this.poseHeadingEl.textContent = `${pose.headingDeg.toFixed(1)}°`;

    const linSpeed = Math.hypot(snap.telemetry.vx, snap.telemetry.vy);
    this.speedLinEl.textContent = `${linSpeed.toFixed(2)} m/s`;
    this.speedOmegaEl.textContent = `${snap.telemetry.omegaDegPerSec.toFixed(0)} °/s`;

    // 4. Active Camera badge & button highlight
    this.activeCamBadgeEl.textContent = CAMERA_PRESETS[snap.camera].label;
    for (const [id, btn] of this.cameraButtons.entries()) {
      btn.classList.toggle('active', id === snap.camera);
    }

    // 5. Mode toggle pill (Physics vs Visual-Only)
    const isPhys = snap.mode === 'physics';
    this.modeBtnEl.textContent = isPhys
      ? 'PHYSICS INTERACTION (P)'
      : 'VISUAL ONLY (P)';
    this.modeBtnEl.className = `pill-btn mode-pill ${isPhys ? 'mode-physics' : 'mode-visual'}`;

    // 6. Field-Relative toggle
    this.fieldRelBtnEl.textContent = snap.fieldRelative ? 'FIELD-REL (F)' : 'ROBOT-REL (F)';
    this.fieldRelBtnEl.classList.toggle('active-blue', snap.fieldRelative);

    // 7. Alliance Bumper toggle
    this.allianceBtnEl.textContent = snap.alliance === 'blue' ? 'BLUE 9721' : 'RED 9721';
    this.allianceBtnEl.className = `pill-btn alliance-${snap.alliance}`;

    // 8. CAD status sync
    if (snap.cad.loaded && snap.cad.fileName) {
      if (!this.cadStatusEl.textContent?.includes(snap.cad.fileName)) {
        this.cadStatusEl.textContent = `CAD: ${snap.cad.fileName}`;
      }
    }

    // 9. Update 4-module SVG swerve compass widget
    //    SVG frame: +up is robot forward (+X), +left is robot left (+Y), so angle 0 points UP (0, -len)
    const centers: Array<[number, number]> = [
      [30, 30], // 0: FL (top-left)
      [90, 30], // 1: FR (top-right)
      [30, 90], // 2: BL (bottom-left)
      [90, 90], // 3: BR (bottom-right)
    ];

    for (let i = 0; i < 4; i++) {
      const mod = snap.telemetry.modules[i];
      const [cx, cy] = centers[i];
      const rad = (mod.angleDeg * Math.PI) / 180;
      const speedNorm = Math.min(1, Math.abs(mod.speedMps) / 4.2);
      const len = 10 + speedNorm * 11;
      const dirSign = mod.speedMps < -0.02 ? -1 : 1;

      // In SVG: forward (+X_wpi) is -Y_svg, left (+Y_wpi) is -X_svg
      const dx = -Math.sin(rad) * len * dirSign;
      const dy = -Math.cos(rad) * len * dirSign;

      const line = this.swerveVectors[i];
      if (line) {
        line.setAttribute('x1', String(cx));
        line.setAttribute('y1', String(cy));
        line.setAttribute('x2', (cx + dx).toFixed(1));
        line.setAttribute('y2', (cy + dy).toFixed(1));
        line.setAttribute(
          'stroke',
          Math.abs(mod.speedMps) > 0.08 ? '#38bdf8' : '#f97316',
        );
      }

      const lbl = this.swerveLabels[i];
      if (lbl) {
        lbl.textContent = `${mod.angleDeg.toFixed(0)}° · ${mod.speedMps.toFixed(1)}`;
      }
    }
  }
}
