import {
  MAX_ANGULAR_SPEED_RADPS,
  MAX_LINEAR_SPEED_MPS,
  PRECISION_SPEED_SCALE,
} from './constants';
import type { CameraId, DriveCommand } from './types';

export interface InputCallbacks {
  onSelectCamera: (camera: CameraId) => void;
  onToggleMode: () => void;
  onToggleFieldRelative: () => void;
  onReset: () => void;
  onToggleTrainingDrawer?: () => void;
  onRestartScenario?: () => void;
  onEscape?: () => void;
}

const KEY_TO_CAMERA: Record<string, CameraId> = {
  Digit1: 'red-left',
  Digit2: 'red-center',
  Digit3: 'red-right',
  Digit4: 'blue-left',
  Digit5: 'blue-center',
  Digit6: 'blue-right',
  KeyR: 'robot',
  Digit0: 'overhead',
};

function applyDeadband(val: number, deadband = 0.08): number {
  if (Math.abs(val) < deadband) return 0;
  return ((Math.abs(val) - deadband) / (1 - deadband)) * Math.sign(val);
}

/**
 * Handles keyboard driving (WASD / Arrows / Q-E / Shift), hotkeys (1-6, R, 0, P, F, Backspace),
 * Web Gamepad API, and deterministic programmatic drive overrides (for QA automation).
 */
export class InputManager {
  private pressedKeys = new Set<string>();
  private fieldRelative = true;
  private overrideDrive: { vx: number; vy: number; omega: number } | null = null;
  private callbacks: InputCallbacks;
  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundKeyUp: (e: KeyboardEvent) => void;
  private boundBlur: () => void;

  constructor(callbacks: InputCallbacks) {
    this.callbacks = callbacks;
    this.boundKeyDown = this.handleKeyDown.bind(this);
    this.boundKeyUp = this.handleKeyUp.bind(this);
    this.boundBlur = () => this.pressedKeys.clear();
  }

  public attach(): void {
    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);
    window.addEventListener('blur', this.boundBlur);
  }

  public detach(): void {
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    window.removeEventListener('blur', this.boundBlur);
  }

  public isFieldRelative(): boolean {
    return this.fieldRelative;
  }

  public setFieldRelative(value: boolean): void {
    this.fieldRelative = value;
  }

  public setProgrammaticDrive(vx: number | null, vy = 0, omega = 0): void {
    if (vx === null) {
      this.overrideDrive = null;
      return;
    }
    this.overrideDrive = { vx, vy, omega };
  }

  private isTypingInInput(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (this.isTypingInInput(e.target)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    this.pressedKeys.add(e.code);

    if (e.repeat) return;

    const cam = KEY_TO_CAMERA[e.code];
    if (cam) {
      e.preventDefault();
      this.callbacks.onSelectCamera(cam);
      return;
    }

    if (e.code === 'KeyP') {
      e.preventDefault();
      this.callbacks.onToggleMode();
      return;
    }

    if (e.code === 'KeyF') {
      e.preventDefault();
      this.fieldRelative = !this.fieldRelative;
      this.callbacks.onToggleFieldRelative();
      return;
    }

    if (e.code === 'KeyT') {
      e.preventDefault();
      this.callbacks.onToggleTrainingDrawer?.();
      return;
    }

    if (e.code === 'Enter') {
      e.preventDefault();
      this.callbacks.onRestartScenario?.();
      return;
    }

    if (e.code === 'Escape') {
      e.preventDefault();
      this.callbacks.onEscape?.();
      return;
    }

    if (e.code === 'Backspace') {
      e.preventDefault();
      this.callbacks.onReset();
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.pressedKeys.delete(e.code);
  }

  public sampleDriveCommand(): DriveCommand {
    if (this.overrideDrive !== null) {
      return {
        vx: this.overrideDrive.vx,
        vy: this.overrideDrive.vy,
        omega: this.overrideDrive.omega,
        fieldRelative: this.fieldRelative,
      };
    }

    // Keyboard input: W/Up (+X fwd), S/Down (-X back), A/Left (+Y left), D/Right (-Y right), Q (+CCW), E (-CW)
    let fwd = 0;
    let strafe = 0;
    let rot = 0;

    if (this.pressedKeys.has('KeyW') || this.pressedKeys.has('ArrowUp')) fwd += 1;
    if (this.pressedKeys.has('KeyS') || this.pressedKeys.has('ArrowDown')) fwd -= 1;
    if (this.pressedKeys.has('KeyA') || this.pressedKeys.has('ArrowLeft')) strafe += 1;
    if (this.pressedKeys.has('KeyD') || this.pressedKeys.has('ArrowRight')) strafe -= 1;
    if (this.pressedKeys.has('KeyQ')) rot += 1;
    if (this.pressedKeys.has('KeyE')) rot -= 1;

    // Normalize diagonal keyboard input
    const mag = Math.hypot(fwd, strafe);
    if (mag > 1) {
      fwd /= mag;
      strafe /= mag;
    }

    const precision =
      this.pressedKeys.has('ShiftLeft') || this.pressedKeys.has('ShiftRight')
        ? PRECISION_SPEED_SCALE
        : 1.0;

    let vx = fwd * MAX_LINEAR_SPEED_MPS * precision;
    let vy = strafe * MAX_LINEAR_SPEED_MPS * precision;
    let omega = rot * MAX_ANGULAR_SPEED_RADPS * precision;

    // Web Gamepad API support (Xbox/PS standard mapping)
    if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
      const pads = navigator.getGamepads();
      for (const pad of pads) {
        if (!pad || !pad.connected) continue;
        const gFwd = applyDeadband(-(pad.axes[1] ?? 0));
        const gStrafe = applyDeadband(-(pad.axes[0] ?? 0));
        const gRot = applyDeadband(-(pad.axes[2] ?? 0));
        if (Math.abs(gFwd) > 0 || Math.abs(gStrafe) > 0 || Math.abs(gRot) > 0) {
          vx = gFwd * MAX_LINEAR_SPEED_MPS * precision;
          vy = gStrafe * MAX_LINEAR_SPEED_MPS * precision;
          omega = gRot * MAX_ANGULAR_SPEED_RADPS * precision;
          break;
        }
      }
    }

    return {
      vx,
      vy,
      omega,
      fieldRelative: this.fieldRelative,
    };
  }
}
