import { applyDeadband } from '../core/inputManager';
import type { GamepadCalibration } from '../core/types';
import { isKeyboardFocused, trapFocusInContainer } from './focusTrap';

export interface GamepadModalCallbacks {
  getCalibration: () => GamepadCalibration;
  setCalibration: (partial: Partial<GamepadCalibration>) => GamepadCalibration;
  resetCalibration: () => GamepadCalibration;
  getLiveDriveDiag?: () => string;
  onOpenChange?: (open: boolean) => void;
}

/**
 * Feature 4: Gamepad Mapping Visualizer & Live Calibration Modal.
 * Displays live connected controller name, real-time Left/Right stick crosshairs
 * with deadzone circle overlay, LT/RT trigger meters, and persisted Deadband /
 * Expo / Invert controls. Includes Escape + Tab focus trap.
 */
export class GamepadCalibrationModal {
  private backdropEl: HTMLElement;
  private statusEl: HTMLElement;
  private leftDotEl: SVGCircleElement;
  private rightDotEl: SVGCircleElement;
  private leftDeadzoneEl: SVGCircleElement;
  private rightDeadzoneEl: SVGCircleElement;
  private leftReadoutEl: HTMLElement;
  private rightReadoutEl: HTMLElement;
  private ltBarEl: HTMLElement;
  private rtBarEl: HTMLElement;
  private buttonsReadoutEl: HTMLElement;
  private driveDiagEl: HTMLElement | null;

  private deadbandSliderEl: HTMLInputElement;
  private deadbandValEl: HTMLElement;
  private expoSliderEl: HTMLInputElement;
  private expoValEl: HTMLElement;
  private invertXEl: HTMLInputElement;
  private invertYEl: HTMLInputElement;
  private invertRotEl: HTMLInputElement;
  private closeBtnEl: HTMLButtonElement;

  private callbacks: GamepadModalCallbacks;
  private abort = new AbortController();
  private open = false;
  private pollRafId: number | null = null;
  private lastFocused: HTMLElement | null = null;
  private restoreFocus = false;

  constructor(backdropEl: HTMLElement, callbacks: GamepadModalCallbacks) {
    this.backdropEl = backdropEl;
    this.callbacks = callbacks;

    this.statusEl = backdropEl.querySelector('#gamepad-conn-status')!;
    this.leftDotEl = backdropEl.querySelector('#gp-left-dot') as unknown as SVGCircleElement;
    this.rightDotEl = backdropEl.querySelector('#gp-right-dot') as unknown as SVGCircleElement;
    this.leftDeadzoneEl = backdropEl.querySelector('#gp-left-dz') as unknown as SVGCircleElement;
    this.rightDeadzoneEl = backdropEl.querySelector('#gp-right-dz') as unknown as SVGCircleElement;
    this.leftReadoutEl = backdropEl.querySelector('#gp-left-readout')!;
    this.rightReadoutEl = backdropEl.querySelector('#gp-right-readout')!;
    this.ltBarEl = backdropEl.querySelector('#gp-lt-bar')!;
    this.rtBarEl = backdropEl.querySelector('#gp-rt-bar')!;
    this.buttonsReadoutEl = backdropEl.querySelector('#gp-buttons-readout')!;
    this.driveDiagEl = backdropEl.querySelector('#gp-drive-diag');

    this.deadbandSliderEl = backdropEl.querySelector('#gp-deadband') as HTMLInputElement;
    this.deadbandValEl = backdropEl.querySelector('#gp-deadband-val')!;
    this.expoSliderEl = backdropEl.querySelector('#gp-expo') as HTMLInputElement;
    this.expoValEl = backdropEl.querySelector('#gp-expo-val')!;
    this.invertXEl = backdropEl.querySelector('#gp-invert-x') as HTMLInputElement;
    this.invertYEl = backdropEl.querySelector('#gp-invert-y') as HTMLInputElement;
    this.invertRotEl = backdropEl.querySelector('#gp-invert-rot') as HTMLInputElement;
    this.closeBtnEl = backdropEl.querySelector('#btn-gamepad-close') as HTMLButtonElement;

    this.wireEvents();
    this.syncControlsFromCalibration(this.callbacks.getCalibration());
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
      this.syncControlsFromCalibration(this.callbacks.getCalibration());
      this.startPolling();
      this.closeBtnEl.focus();
      this.callbacks.onOpenChange?.(true);
    } else if (!open && wasOpen) {
      this.stopPolling();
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

  public syncControlsFromCalibration(cal: GamepadCalibration): void {
    this.deadbandSliderEl.value = cal.deadband.toFixed(2);
    this.deadbandValEl.textContent = cal.deadband.toFixed(2);
    this.expoSliderEl.value = cal.expo.toFixed(1);
    this.expoValEl.textContent = cal.expo.toFixed(1);
    this.invertXEl.checked = cal.invertX;
    this.invertYEl.checked = cal.invertY;
    this.invertRotEl.checked = cal.invertRot;

    const dzR = (cal.deadband * 42).toFixed(1);
    this.leftDeadzoneEl.setAttribute('r', dzR);
    this.rightDeadzoneEl.setAttribute('r', dzR);
  }

  private startPolling(): void {
    if (this.pollRafId !== null) return;
    const tick = () => {
      if (!this.open) {
        this.pollRafId = null;
        return;
      }
      this.updateLiveGamepadDisplay();
      this.pollRafId = requestAnimationFrame(tick);
    };
    this.pollRafId = requestAnimationFrame(tick);
  }

  private stopPolling(): void {
    if (this.pollRafId !== null) {
      cancelAnimationFrame(this.pollRafId);
      this.pollRafId = null;
    }
  }

  private updateLiveGamepadDisplay(): void {
    const cal = this.callbacks.getCalibration();
    let activePad: Gamepad | null = null;
    if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
      for (const pad of navigator.getGamepads()) {
        if (pad && pad.connected) {
          activePad = pad;
          break;
        }
      }
    }

    if (!activePad) {
      this.statusEl.textContent =
        'Connect an Xbox / PS / USB FRC controller & press any button';
      this.statusEl.className = 'gp-status disconnected';
      this.setStickSvg(this.leftDotEl, 0, 0);
      this.setStickSvg(this.rightDotEl, 0, 0);
      this.leftReadoutEl.textContent = 'X: 0.00 · Y: 0.00';
      this.rightReadoutEl.textContent = 'X: 0.00 · Y: 0.00';
      this.ltBarEl.style.width = '0%';
      this.rtBarEl.style.width = '0%';
      this.buttonsReadoutEl.textContent = 'No buttons pressed';
      if (this.driveDiagEl) {
        this.driveDiagEl.textContent = 'Drive output: idle';
      }
      return;
    }

    this.statusEl.textContent = `Connected: ${activePad.id}`;
    this.statusEl.className = 'gp-status connected';

    const invX = cal.invertX ? -1 : 1;
    const invY = cal.invertY ? -1 : 1;
    const invRot = cal.invertRot ? -1 : 1;

    const lx = applyDeadband((activePad.axes[0] ?? 0) * invX, cal.deadband, cal.expo);
    const ly = applyDeadband(-(activePad.axes[1] ?? 0) * invY, cal.deadband, cal.expo);
    const rx = applyDeadband((activePad.axes[2] ?? 0) * invRot, cal.deadband, cal.expo);
    const ry = applyDeadband(-(activePad.axes[3] ?? 0) * invY, cal.deadband, cal.expo);

    this.setStickSvg(this.leftDotEl, lx, ly);
    this.setStickSvg(this.rightDotEl, rx, ry);
    this.leftReadoutEl.textContent = `X: ${lx.toFixed(2)} · Y: ${ly.toFixed(2)}`;
    this.rightReadoutEl.textContent = `X: ${rx.toFixed(2)} · Y: ${ry.toFixed(2)}`;

    const lt = Math.max(0, Math.min(1, activePad.buttons[6]?.value ?? 0));
    const rt = Math.max(0, Math.min(1, activePad.buttons[7]?.value ?? 0));
    this.ltBarEl.style.width = `${Math.round(lt * 100)}%`;
    this.rtBarEl.style.width = `${Math.round(rt * 100)}%`;

    const pressedIndices: string[] = [];
    for (let idx = 0; idx < activePad.buttons.length; idx++) {
      const btn = activePad.buttons[idx];
      if (btn && (btn.pressed || btn.value > 0.5)) pressedIndices.push(`B${idx}`);
    }
    this.buttonsReadoutEl.textContent =
      pressedIndices.length > 0 ? `Pressed: ${pressedIndices.join(', ')}` : 'No buttons pressed';
    if (this.driveDiagEl) {
      const diag = this.callbacks.getLiveDriveDiag?.() ?? '';
      const rawAxes = Array.from(activePad.axes ?? [])
        .slice(0, 6)
        .map((v, i) => `A${i}:${Number(v).toFixed(2)}`)
        .join(' ');
      this.driveDiagEl.textContent = `${diag}${diag ? ' · ' : ''}map=${activePad.mapping || 'raw'} · ${rawAxes}`;
    }
  }

  private setStickSvg(dot: SVGCircleElement, x: number, y: number): void {
    const cx = 50 + x * 42;
    const cy = 50 - y * 42;
    dot.setAttribute('cx', cx.toFixed(1));
    dot.setAttribute('cy', cy.toFixed(1));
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

    const pushUpdate = () => {
      const updated = this.callbacks.setCalibration({
        deadband: Number(this.deadbandSliderEl.value),
        expo: Number(this.expoSliderEl.value),
        invertX: this.invertXEl.checked,
        invertY: this.invertYEl.checked,
        invertRot: this.invertRotEl.checked,
      });
      this.syncControlsFromCalibration(updated);
    };

    this.deadbandSliderEl.addEventListener('input', pushUpdate, { signal });
    this.expoSliderEl.addEventListener('input', pushUpdate, { signal });
    this.invertXEl.addEventListener('change', pushUpdate, { signal });
    this.invertYEl.addEventListener('change', pushUpdate, { signal });
    this.invertRotEl.addEventListener('change', pushUpdate, { signal });

    const resetBtn = this.backdropEl.querySelector('#btn-gamepad-reset');
    resetBtn?.addEventListener(
      'click',
      () => {
        const defaults = this.callbacks.resetCalibration();
        this.syncControlsFromCalibration(defaults);
      },
      { signal },
    );
  }

  public dispose(): void {
    this.stopPolling();
    this.abort.abort();
  }
}
