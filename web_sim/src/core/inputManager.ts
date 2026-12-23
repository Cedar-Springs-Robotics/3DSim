import {
  DRIVE_MODE_ORDER,
  PRECISION_SPEED_SCALE,
  SPEED_PROFILES,
} from './constants';
import type { CameraId, DriveCommand, DriveMode, SpeedProfile } from './types';

export type ModalOverlayState = 'none' | 'confirm' | 'training';

export interface InputCallbacks {
  onSelectCamera: (camera: CameraId) => void;
  onToggleMode: () => void;
  onToggleFieldRelative: () => void;
  onReset: () => void;
  onToggleTrainingDrawer?: () => void;
  onRestartScenario?: () => void;
  onEscape?: () => void;
  onCycleDriveMode?: () => void;
  onToggleMatchPanel?: () => void;
  onIntake?: () => void;
  onShootSpeaker?: () => void;
  onScoreAmp?: () => void;
  onSmartAction?: () => void;
  getModalState?: () => ModalOverlayState;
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
 * Handles keyboard driving across all 4 Drive Modes (`swerve-field`, `swerve-robot`, `arcade`, `tank`),
 * hotkeys (`1-6`, `R`, `0`, `P`, `F`, `T`, `G`, `M`, `Z`, `X`, `C`, `Space`, `Enter`, `Esc`, `Backspace`),
 * Web Gamepad API, and deterministic programmatic drive overrides (for QA automation).
 */
export class InputManager {
  private pressedKeys = new Set<string>();
  private driveMode: DriveMode = 'swerve-field';
  private speedProfile: SpeedProfile = 'standard';

  private overrideSwerve: { vx: number; vy: number; omega: number } | null = null;
  private overrideArcade: { throttle: number; turn: number } | null = null;
  private overrideTank: { leftTrack: number; rightTrack: number } | null = null;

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

  public getDriveMode(): DriveMode {
    return this.driveMode;
  }

  public setDriveMode(mode: DriveMode): void {
    this.driveMode = mode;
  }

  public cycleDriveMode(): DriveMode {
    const idx = DRIVE_MODE_ORDER.indexOf(this.driveMode);
    const next = DRIVE_MODE_ORDER[(idx + 1) % DRIVE_MODE_ORDER.length];
    this.driveMode = next;
    return next;
  }

  public getSpeedProfile(): SpeedProfile {
    return this.speedProfile;
  }

  public setSpeedProfile(profile: SpeedProfile): void {
    this.speedProfile = profile;
  }

  public isFieldRelative(): boolean {
    return this.driveMode === 'swerve-field';
  }

  public setFieldRelative(value: boolean): void {
    this.driveMode = value ? 'swerve-field' : 'swerve-robot';
  }

  public setProgrammaticDrive(vx: number | null, vy = 0, omega = 0): void {
    if (vx === null) {
      this.overrideSwerve = null;
      this.overrideArcade = null;
      this.overrideTank = null;
      return;
    }
    this.overrideArcade = null;
    this.overrideTank = null;
    this.overrideSwerve = { vx, vy, omega };
  }

  public setProgrammaticArcade(throttle: number | null, turn = 0): void {
    if (throttle === null) {
      this.overrideArcade = null;
      return;
    }
    this.overrideSwerve = null;
    this.overrideTank = null;
    this.overrideArcade = { throttle, turn };
  }

  public setProgrammaticTank(leftTrack: number | null, rightTrack = 0): void {
    if (leftTrack === null) {
      this.overrideTank = null;
      return;
    }
    this.overrideSwerve = null;
    this.overrideArcade = null;
    this.overrideTank = { leftTrack, rightTrack };
  }

  public clearAllOverrides(): void {
    this.overrideSwerve = null;
    this.overrideArcade = null;
    this.overrideTank = null;
  }

  public clearPressedKeys(): void {
    this.pressedKeys.clear();
  }

  private isTypingInInput(target: EventTarget | null): boolean {
    if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  private isInteractiveControl(target: EventTarget | null): boolean {
    if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    if (tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY') return true;
    const role = target.getAttribute('role');
    return role === 'button' || role === 'menuitem' || role === 'tab';
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (this.isTypingInInput(e.target)) {
      if (e.code === 'Escape') {
        this.callbacks.onEscape?.();
      }
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    // Suppress simulator driving & hotkeys whenever a modal overlay is open
    const modalState = this.callbacks.getModalState?.() ?? 'none';
    if (modalState !== 'none') {
      this.pressedKeys.clear();
      if (e.code === 'Escape') {
        e.preventDefault();
        this.callbacks.onEscape?.();
        return;
      }
      if (modalState === 'training' && e.code === 'KeyT' && !e.repeat) {
        e.preventDefault();
        this.callbacks.onToggleTrainingDrawer?.();
        return;
      }
      return;
    }

    const onControl = this.isInteractiveControl(e.target);

    // Preserve native keyboard activation (Enter / Space) on focused buttons and controls
    if (onControl && (e.code === 'Enter' || e.code === 'Space')) {
      return;
    }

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
      this.setFieldRelative(!this.isFieldRelative());
      this.callbacks.onToggleFieldRelative();
      return;
    }

    if (e.code === 'KeyG') {
      e.preventDefault();
      this.callbacks.onCycleDriveMode?.();
      return;
    }

    if (e.code === 'KeyM') {
      e.preventDefault();
      this.callbacks.onToggleMatchPanel?.();
      return;
    }

    if (e.code === 'KeyZ') {
      e.preventDefault();
      this.callbacks.onIntake?.();
      return;
    }

    if (e.code === 'KeyX') {
      e.preventDefault();
      this.callbacks.onShootSpeaker?.();
      return;
    }

    if (e.code === 'KeyC') {
      e.preventDefault();
      this.callbacks.onScoreAmp?.();
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
      this.callbacks.onSmartAction?.();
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
    const profileCfg = SPEED_PROFILES[this.speedProfile];
    const maxLin = profileCfg.maxLinearMps;
    const maxAng = profileCfg.maxAngularRadps;
    const fieldRel = this.driveMode === 'swerve-field';

    // 1. Programmatic QA overrides take highest priority
    if (this.overrideTank !== null) {
      return {
        vx: ((this.overrideTank.leftTrack + this.overrideTank.rightTrack) / 2) * maxLin,
        vy: 0,
        omega: 0,
        fieldRelative: false,
        driveMode: 'tank',
        speedProfile: this.speedProfile,
        leftTrack: this.overrideTank.leftTrack,
        rightTrack: this.overrideTank.rightTrack,
        throttle: 0,
        turn: 0,
      };
    }

    if (this.overrideArcade !== null) {
      return {
        vx: this.overrideArcade.throttle * maxLin,
        vy: 0,
        omega: this.overrideArcade.turn * maxAng,
        fieldRelative: false,
        driveMode: 'arcade',
        speedProfile: this.speedProfile,
        throttle: this.overrideArcade.throttle,
        turn: this.overrideArcade.turn,
        leftTrack: 0,
        rightTrack: 0,
      };
    }

    if (this.overrideSwerve !== null) {
      return {
        vx: this.overrideSwerve.vx,
        vy: this.overrideSwerve.vy,
        omega: this.overrideSwerve.omega,
        fieldRelative: fieldRel,
        driveMode: this.driveMode,
        speedProfile: this.speedProfile,
        throttle: 0,
        turn: 0,
        leftTrack: 0,
        rightTrack: 0,
      };
    }

    const precision =
      this.pressedKeys.has('ShiftLeft') || this.pressedKeys.has('ShiftRight')
        ? PRECISION_SPEED_SCALE
        : 1.0;

    // 2. Tank Drive Mode: W/S = Left Track, ArrowUp/ArrowDown or I/K = Right Track; Gamepad L-Y + R-Y
    if (this.driveMode === 'tank') {
      let leftTrack = 0;
      let rightTrack = 0;
      if (this.pressedKeys.has('KeyW')) leftTrack += 1;
      if (this.pressedKeys.has('KeyS')) leftTrack -= 1;
      if (this.pressedKeys.has('ArrowUp') || this.pressedKeys.has('KeyI')) rightTrack += 1;
      if (this.pressedKeys.has('ArrowDown') || this.pressedKeys.has('KeyK')) rightTrack -= 1;

      leftTrack *= precision;
      rightTrack *= precision;

      if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
        for (const pad of navigator.getGamepads()) {
          if (!pad || !pad.connected) continue;
          const gL = applyDeadband(-(pad.axes[1] ?? 0));
          const gR = applyDeadband(-(pad.axes[3] ?? 0));
          if (Math.abs(gL) > 0 || Math.abs(gR) > 0) {
            leftTrack = gL * precision;
            rightTrack = gR * precision;
            break;
          }
        }
      }

      return {
        vx: ((leftTrack + rightTrack) / 2) * maxLin,
        vy: 0,
        omega: 0,
        fieldRelative: false,
        driveMode: 'tank',
        speedProfile: this.speedProfile,
        leftTrack,
        rightTrack,
        throttle: 0,
        turn: 0,
      };
    }

    // 3. Arcade Drive Mode: W/S (or Up/Down) throttle + A/D (or Left/Right, Q/E) turn
    if (this.driveMode === 'arcade') {
      let throttle = 0;
      let turn = 0;
      if (this.pressedKeys.has('KeyW') || this.pressedKeys.has('ArrowUp')) throttle += 1;
      if (this.pressedKeys.has('KeyS') || this.pressedKeys.has('ArrowDown')) throttle -= 1;
      if (
        this.pressedKeys.has('KeyA') ||
        this.pressedKeys.has('ArrowLeft') ||
        this.pressedKeys.has('KeyQ')
      ) {
        turn += 1;
      }
      if (
        this.pressedKeys.has('KeyD') ||
        this.pressedKeys.has('ArrowRight') ||
        this.pressedKeys.has('KeyE')
      ) {
        turn -= 1;
      }

      throttle *= precision;
      turn *= precision;

      if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
        for (const pad of navigator.getGamepads()) {
          if (!pad || !pad.connected) continue;
          const gThrottle = applyDeadband(-(pad.axes[1] ?? 0));
          const gTurn = applyDeadband(-(pad.axes[2] ?? pad.axes[0] ?? 0));
          if (Math.abs(gThrottle) > 0 || Math.abs(gTurn) > 0) {
            throttle = gThrottle * precision;
            turn = gTurn * precision;
            break;
          }
        }
      }

      return {
        vx: throttle * maxLin,
        vy: 0,
        omega: turn * maxAng,
        fieldRelative: false,
        driveMode: 'arcade',
        speedProfile: this.speedProfile,
        throttle,
        turn,
        leftTrack: 0,
        rightTrack: 0,
      };
    }

    // 4. Full Swerve (Field-Relative or Robot-Relative)
    let fwd = 0;
    let strafe = 0;
    let rot = 0;

    if (this.pressedKeys.has('KeyW') || this.pressedKeys.has('ArrowUp')) fwd += 1;
    if (this.pressedKeys.has('KeyS') || this.pressedKeys.has('ArrowDown')) fwd -= 1;
    if (this.pressedKeys.has('KeyA') || this.pressedKeys.has('ArrowLeft')) strafe += 1;
    if (this.pressedKeys.has('KeyD') || this.pressedKeys.has('ArrowRight')) strafe -= 1;
    if (this.pressedKeys.has('KeyQ')) rot += 1;
    if (this.pressedKeys.has('KeyE')) rot -= 1;

    const mag = Math.hypot(fwd, strafe);
    if (mag > 1) {
      fwd /= mag;
      strafe /= mag;
    }

    let vx = fwd * maxLin * precision;
    let vy = strafe * maxLin * precision;
    let omega = rot * maxAng * precision;

    if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
      const pads = navigator.getGamepads();
      for (const pad of pads) {
        if (!pad || !pad.connected) continue;
        const gFwd = applyDeadband(-(pad.axes[1] ?? 0));
        const gStrafe = applyDeadband(-(pad.axes[0] ?? 0));
        const gRot = applyDeadband(-(pad.axes[2] ?? 0));
        if (Math.abs(gFwd) > 0 || Math.abs(gStrafe) > 0 || Math.abs(gRot) > 0) {
          vx = gFwd * maxLin * precision;
          vy = gStrafe * maxLin * precision;
          omega = gRot * maxAng * precision;
          break;
        }
      }
    }

    return {
      vx,
      vy,
      omega,
      fieldRelative: fieldRel,
      driveMode: this.driveMode,
      speedProfile: this.speedProfile,
      throttle: 0,
      turn: 0,
      leftTrack: 0,
      rightTrack: 0,
    };
  }
}
