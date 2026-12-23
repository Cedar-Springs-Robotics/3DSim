import type { DriveMode } from '../core/types';

export interface TouchControlsCallbacks {
  onStickChange: (lx: number, ly: number, rx: number, ry: number) => void;
  onPrecisionChange: (active: boolean) => void;
  onIntake: () => void;
  onShootSpeaker: () => void;
  onScoreAmp: () => void;
}

interface StickState {
  pointerId: number | null;
  x: number; // [-1, 1], +right
  y: number; // [-1, 1], +up
}

const STICK_MAX_RADIUS_PX = 40;

/**
 * Feature 1: Dual virtual thumbsticks & tactile FRC scoring action pad for
 * tablets, phones, pit touchscreens, or desktop testing.
 * Uses Pointer Capture for buttery touch + mouse drag with zero page scrolling.
 */
export class TouchControlsOverlay {
  private rootEl: HTMLElement;
  private leftZoneEl: HTMLElement;
  private rightZoneEl: HTMLElement;
  private leftNubEl: HTMLElement;
  private rightNubEl: HTMLElement;
  private leftLabelEl: HTMLElement;
  private rightLabelEl: HTMLElement;
  private slowBtnEl: HTMLButtonElement;

  private callbacks: TouchControlsCallbacks;
  private abort = new AbortController();
  private visible = false;
  private slowActive = false;
  private currentDriveMode: DriveMode = 'swerve-field';

  private left: StickState = { pointerId: null, x: 0, y: 0 };
  private right: StickState = { pointerId: null, x: 0, y: 0 };

  constructor(rootEl: HTMLElement, callbacks: TouchControlsCallbacks) {
    this.rootEl = rootEl;
    this.callbacks = callbacks;

    this.leftZoneEl = rootEl.querySelector('#touch-stick-left')!;
    this.rightZoneEl = rootEl.querySelector('#touch-stick-right')!;
    this.leftNubEl = rootEl.querySelector('#touch-nub-left')!;
    this.rightNubEl = rootEl.querySelector('#touch-nub-right')!;
    this.leftLabelEl = rootEl.querySelector('#touch-label-left')!;
    this.rightLabelEl = rootEl.querySelector('#touch-label-right')!;
    this.slowBtnEl = rootEl.querySelector('#btn-touch-slow') as HTMLButtonElement;

    this.wireEvents();

    // Auto-enable on coarse-pointer touch devices (tablets / phones)
    const isCoarse =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;
    this.setVisible(isCoarse);
    this.setDriveMode('swerve-field');
  }

  public isVisible(): boolean {
    return this.visible;
  }

  public setVisible(visible: boolean): void {
    this.visible = visible;
    this.rootEl.classList.toggle('hidden', !visible);
    if (!visible) {
      this.resetAllInputs();
    }
  }

  public setDriveMode(mode: DriveMode): void {
    this.currentDriveMode = mode;
    if (mode === 'arcade') {
      this.leftLabelEl.textContent = 'THROTTLE';
      this.rightLabelEl.textContent = 'TURN';
    } else if (mode === 'tank') {
      this.leftLabelEl.textContent = 'LEFT TRACK';
      this.rightLabelEl.textContent = 'RIGHT TRACK';
    } else {
      this.leftLabelEl.textContent = mode === 'swerve-field' ? 'STRAFE (FLD)' : 'STRAFE (RBT)';
      this.rightLabelEl.textContent = 'ROTATE';
    }
  }

  public getDriveMode(): DriveMode {
    return this.currentDriveMode;
  }

  public setProgrammaticPreview(lx: number, ly: number, rx: number, ry: number): void {
    this.left.x = Math.max(-1, Math.min(1, lx));
    this.left.y = Math.max(-1, Math.min(1, ly));
    this.right.x = Math.max(-1, Math.min(1, rx));
    this.right.y = Math.max(-1, Math.min(1, ry));
    this.updateNubVisual(this.leftNubEl, this.left.x, this.left.y);
    this.updateNubVisual(this.rightNubEl, this.right.x, this.right.y);
  }

  private resetAllInputs(): void {
    this.left = { pointerId: null, x: 0, y: 0 };
    this.right = { pointerId: null, x: 0, y: 0 };
    this.slowActive = false;
    this.slowBtnEl.classList.remove('active');
    this.updateNubVisual(this.leftNubEl, 0, 0);
    this.updateNubVisual(this.rightNubEl, 0, 0);
    this.callbacks.onPrecisionChange(false);
    this.callbacks.onStickChange(0, 0, 0, 0);
  }

  private updateNubVisual(nub: HTMLElement, x: number, y: number): void {
    const px = x * STICK_MAX_RADIUS_PX;
    const py = -y * STICK_MAX_RADIUS_PX;
    nub.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`;
  }

  private emitSticks(): void {
    this.callbacks.onStickChange(this.left.x, this.left.y, this.right.x, this.right.y);
  }

  private bindStick(zone: HTMLElement, nub: HTMLElement, state: StickState): void {
    const { signal } = this.abort;

    const updateFromClient = (clientX: number, clientY: number) => {
      const rect = zone.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      let dx = (clientX - cx) / STICK_MAX_RADIUS_PX;
      let dy = -(clientY - cy) / STICK_MAX_RADIUS_PX; // +up
      const mag = Math.hypot(dx, dy);
      if (mag > 1) {
        dx /= mag;
        dy /= mag;
      }
      state.x = Math.abs(dx) < 0.06 ? 0 : dx;
      state.y = Math.abs(dy) < 0.06 ? 0 : dy;
      this.updateNubVisual(nub, state.x, state.y);
      this.emitSticks();
    };

    const release = (pointerId: number) => {
      if (state.pointerId !== pointerId) return;
      state.pointerId = null;
      state.x = 0;
      state.y = 0;
      zone.classList.remove('dragging');
      this.updateNubVisual(nub, 0, 0);
      this.emitSticks();
    };

    zone.addEventListener(
      'pointerdown',
      (e) => {
        if (state.pointerId !== null) return;
        e.preventDefault();
        state.pointerId = e.pointerId;
        zone.classList.add('dragging');
        try {
          zone.setPointerCapture(e.pointerId);
        } catch {
          // Ignore environments without pointer capture
        }
        updateFromClient(e.clientX, e.clientY);
      },
      { signal },
    );

    zone.addEventListener(
      'pointermove',
      (e) => {
        if (state.pointerId !== e.pointerId) return;
        e.preventDefault();
        updateFromClient(e.clientX, e.clientY);
      },
      { signal },
    );

    zone.addEventListener('pointerup', (e) => release(e.pointerId), { signal });
    zone.addEventListener('pointercancel', (e) => release(e.pointerId), { signal });
  }

  private wireEvents(): void {
    const { signal } = this.abort;

    this.bindStick(this.leftZoneEl, this.leftNubEl, this.left);
    this.bindStick(this.rightZoneEl, this.rightNubEl, this.right);

    const intakeBtn = this.rootEl.querySelector('#btn-touch-intake');
    const speakerBtn = this.rootEl.querySelector('#btn-touch-speaker');
    const ampBtn = this.rootEl.querySelector('#btn-touch-amp');

    intakeBtn?.addEventListener('click', () => this.callbacks.onIntake(), { signal });
    speakerBtn?.addEventListener('click', () => this.callbacks.onShootSpeaker(), { signal });
    ampBtn?.addEventListener('click', () => this.callbacks.onScoreAmp(), { signal });

    // Slow button toggles precision mode cleanly for one-handed or two-thumb pit operation
    this.slowBtnEl.addEventListener(
      'click',
      () => {
        this.slowActive = !this.slowActive;
        this.slowBtnEl.classList.toggle('active', this.slowActive);
        this.slowBtnEl.setAttribute('aria-pressed', String(this.slowActive));
        this.callbacks.onPrecisionChange(this.slowActive);
      },
      { signal },
    );
  }

  public dispose(): void {
    this.abort.abort();
    this.resetAllInputs();
  }
}
