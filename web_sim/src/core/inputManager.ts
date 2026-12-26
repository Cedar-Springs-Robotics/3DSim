import {
  PRECISION_SPEED_SCALE,
  SPEED_PROFILES,
} from './constants';
import {
  BINDABLE_ACTION_IDS,
  cloneControlBindings,
  DEFAULT_CONTROL_BINDINGS,
  reassignBinding,
  sanitizeControlBindings,
  type BindableActionId,
  type ControlBindings,
} from './controlBindings';
import type {
  CameraId,
  DriveCommand,
  DriveMode,
  GamepadCalibration,
  SpeedProfile,
} from './types';

export type ModalOverlayState =
  | 'none'
  | 'confirm'
  | 'training'
  | 'gamepad'
  | 'controls'
  | 'auton'
  | 'match-complete'
  | 'multiplayer'
  | 'admin'
  | 'auth';

export const GAMEPAD_CAL_STORAGE_KEY = 'frc_sim_gamepad_cal_v1';
export const CONTROL_BINDINGS_STORAGE_KEY = 'frc_sim_control_bindings_v1';

export const DEFAULT_GAMEPAD_CALIBRATION: GamepadCalibration = {
  deadband: 0.08,
  expo: 1.0,
  invertX: false,
  invertY: false,
  invertRot: false,
};

export interface InputCallbacks {
  onSelectCamera: (camera: CameraId) => void;
  onToggleMode: () => void;
  onToggleFieldRelative: () => void;
  onReset: () => void;
  onToggleTrainingDrawer?: () => void;
  onToggleMiniMap?: () => void;
  onRestartScenario?: () => void;
  onEscape?: () => void;
  onCycleDriveMode?: () => void;
  onToggleMatchPanel?: () => void;
  onToggleBotConfig?: () => void;
  onToggleMultiplayerModal?: () => void;
  onIntake?: () => void;
  onShootSpeaker?: () => void;
  onScoreAmp?: () => void;
  onSmartAction?: () => void;
  onPreferencesChanged?: () => void;
  onControlBindingsChanged?: (bindings: ControlBindings) => void;
  onGamepadConnectionChange?: (connected: boolean, padId: string) => void;
  getModalState?: () => ModalOverlayState;
}

const STATION_KEY_TO_CAMERA: Record<string, CameraId> = {
  Digit1: 'red-left',
  Digit2: 'red-center',
  Digit3: 'red-right',
  Digit4: 'blue-left',
  Digit5: 'blue-center',
  Digit6: 'blue-right',
};

/**
 * Applies symmetric deadband, NaN/Infinity clamping to [-1, 1], and exponential response curve.
 */
export function applyDeadband(val: number, deadband = 0.08, expo = 1.0): number {
  if (!Number.isFinite(val)) return 0;
  const clamped = Math.max(-1, Math.min(1, val));
  const db = Number.isFinite(deadband) ? Math.max(0, Math.min(0.95, deadband)) : 0.08;
  const abs = Math.abs(clamped);
  if (abs < db) return 0;
  const linear = (abs - db) / (1 - db);
  const exp = Number.isFinite(expo) ? Math.max(1.0, Math.min(2.5, expo)) : 1.0;
  return Math.sign(clamped) * Math.pow(linear, exp);
}

export function sanitizeGamepadCalibration(
  raw: Partial<GamepadCalibration> | null | undefined,
): GamepadCalibration {
  const base = { ...DEFAULT_GAMEPAD_CALIBRATION };
  if (!raw || typeof raw !== 'object') return base;
  if (typeof raw.deadband === 'number' && Number.isFinite(raw.deadband)) {
    base.deadband = Math.max(0.02, Math.min(0.25, Number(raw.deadband.toFixed(2))));
  }
  if (typeof raw.expo === 'number' && Number.isFinite(raw.expo)) {
    base.expo = Math.max(1.0, Math.min(2.5, Number(raw.expo.toFixed(2))));
  }
  if (typeof raw.invertX === 'boolean') base.invertX = raw.invertX;
  if (typeof raw.invertY === 'boolean') base.invertY = raw.invertY;
  if (typeof raw.invertRot === 'boolean') base.invertRot = raw.invertRot;
  return base;
}

/**
 * Handles keyboard driving across all 4 Drive Modes (`swerve-field`, `swerve-robot`, `arcade`, `tank`),
 * hotkeys (`1-6`, `R`, `0`, `P`, `F`, `T`, `G`, `B`, `M`, `N`, `Z`, `X`, `C`, `Space`, `Enter`, `Esc`, `Backspace`),
 * Web Gamepad API, and deterministic programmatic drive overrides (for QA automation).
 */
export class InputManager {
  private pressedKeys = new Set<string>();
  private driveMode: DriveMode = 'swerve-robot';
  private lastSwerveMode: 'swerve-field' | 'swerve-robot' = 'swerve-robot';
  private speedProfile: SpeedProfile = 'standard';

  private overrideSwerve: { vx: number; vy: number; omega: number } | null = null;
  private overrideArcade: { throttle: number; turn: number } | null = null;
  private overrideTank: { leftTrack: number; rightTrack: number } | null = null;

  // Virtual touch joystick state (lx/ly = left stick [-1..1], rx/ry = right stick [-1..1])
  private touchInput = { lx: 0, ly: 0, rx: 0, ry: 0 };
  private touchPrecision = false;

  // User-scoped localStorage persistence
  private userScope = 'guest';
  private gamepadCal: GamepadCalibration = { ...DEFAULT_GAMEPAD_CALIBRATION };
  private controlBindings: ControlBindings = cloneControlBindings(DEFAULT_CONTROL_BINDINGS);
  private prevGamepadButtons: boolean[] = [];

  private callbacks: InputCallbacks;
  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundKeyUp: (e: KeyboardEvent) => void;
  private boundBlur: () => void;
  private boundVisibilityChange: () => void;
  private boundGamepadConnected: (e: GamepadEvent) => void;
  private boundGamepadDisconnected: (e: GamepadEvent) => void;

  constructor(callbacks: InputCallbacks) {
    this.callbacks = callbacks;
    this.boundKeyDown = this.handleKeyDown.bind(this);
    this.boundKeyUp = this.handleKeyUp.bind(this);
    this.boundBlur = () => this.pressedKeys.clear();
    this.boundVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        this.pressedKeys.clear();
      }
    };
    this.boundGamepadConnected = (e: GamepadEvent) => {
      this.prevGamepadButtons = [];
      this.callbacks.onGamepadConnectionChange?.(true, e.gamepad?.id || 'Controller');
    };
    this.boundGamepadDisconnected = (e: GamepadEvent) => {
      this.prevGamepadButtons = [];
      this.callbacks.onGamepadConnectionChange?.(false, e.gamepad?.id || 'Controller');
    };
    this.loadGamepadCalibration();
    this.loadControlBindings();
  }

  private getGamepadCalKey(): string {
    return `${GAMEPAD_CAL_STORAGE_KEY}:${this.userScope}`;
  }

  private getControlBindingsKey(): string {
    return `${CONTROL_BINDINGS_STORAGE_KEY}:${this.userScope}`;
  }

  public getUserScope(): string {
    return this.userScope;
  }

  public setUserScope(userId: string | null): void {
    const scope = userId && userId.trim() ? userId.trim() : 'guest';
    this.userScope = scope;
    this.gamepadCal = { ...DEFAULT_GAMEPAD_CALIBRATION };
    this.controlBindings = cloneControlBindings(DEFAULT_CONTROL_BINDINGS);
    this.loadGamepadCalibration();
    this.loadControlBindings();
    this.callbacks.onControlBindingsChanged?.(this.getControlBindings());
  }

  private loadGamepadCalibration(): void {
    try {
      if (typeof window === 'undefined' || !('localStorage' in window) || !window.localStorage) {
        return;
      }
      let raw = window.localStorage.getItem(this.getGamepadCalKey());
      if (raw === null && this.userScope === 'guest') {
        raw = window.localStorage.getItem(GAMEPAD_CAL_STORAGE_KEY);
      }
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<GamepadCalibration>;
      this.gamepadCal = sanitizeGamepadCalibration(parsed);
    } catch {
      // Ignore corrupt or blocked localStorage
    }
  }

  private saveGamepadCalibration(): void {
    try {
      if (typeof window !== 'undefined' && 'localStorage' in window && window.localStorage) {
        window.localStorage.setItem(this.getGamepadCalKey(), JSON.stringify(this.gamepadCal));
      }
    } catch {
      // Ignore storage quota or security errors
    }
  }

  private loadControlBindings(): void {
    try {
      if (typeof window === 'undefined' || !('localStorage' in window) || !window.localStorage) {
        return;
      }
      let raw = window.localStorage.getItem(this.getControlBindingsKey());
      if (raw === null && this.userScope === 'guest') {
        raw = window.localStorage.getItem(CONTROL_BINDINGS_STORAGE_KEY);
      }
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<Record<string, unknown>>;
      this.controlBindings = sanitizeControlBindings(parsed);
    } catch {
      // Ignore corrupt or blocked localStorage
    }
  }

  private saveControlBindings(): void {
    try {
      if (typeof window !== 'undefined' && 'localStorage' in window && window.localStorage) {
        window.localStorage.setItem(
          this.getControlBindingsKey(),
          JSON.stringify(this.controlBindings),
        );
      }
    } catch {
      // Ignore storage quota or security errors
    }
  }

  public getGamepadCalibration(): GamepadCalibration {
    return { ...this.gamepadCal };
  }

  public setGamepadCalibration(
    partial: Partial<GamepadCalibration>,
    opts?: { notify?: boolean },
  ): GamepadCalibration {
    this.gamepadCal = sanitizeGamepadCalibration({ ...this.gamepadCal, ...partial });
    this.saveGamepadCalibration();
    if (opts?.notify !== false) {
      this.callbacks.onPreferencesChanged?.();
    }
    return { ...this.gamepadCal };
  }

  public resetGamepadCalibration(opts?: { notify?: boolean }): GamepadCalibration {
    this.gamepadCal = { ...DEFAULT_GAMEPAD_CALIBRATION };
    this.saveGamepadCalibration();
    if (opts?.notify !== false) {
      this.callbacks.onPreferencesChanged?.();
    }
    return { ...this.gamepadCal };
  }

  public getControlBindings(): ControlBindings {
    return cloneControlBindings(this.controlBindings);
  }

  public setControlBindings(
    partial: Partial<ControlBindings> | null | undefined,
    opts?: { notify?: boolean },
  ): ControlBindings {
    this.controlBindings = sanitizeControlBindings(
      partial as Partial<Record<string, unknown>> | null | undefined,
    );
    this.saveControlBindings();
    const cloned = this.getControlBindings();
    this.callbacks.onControlBindingsChanged?.(cloned);
    if (opts?.notify !== false) {
      this.callbacks.onPreferencesChanged?.();
    }
    return cloned;
  }

  public setActionBinding(
    actionId: BindableActionId,
    slot: 'key' | 'gamepadButton',
    value: string | number | null,
    opts?: { notify?: boolean },
  ): { bindings: ControlBindings; clearedActionId: BindableActionId | null } {
    const result = reassignBinding(this.controlBindings, actionId, slot, value);
    this.controlBindings = result.bindings;
    this.saveControlBindings();
    const cloned = this.getControlBindings();
    this.callbacks.onControlBindingsChanged?.(cloned);
    if (opts?.notify !== false) {
      this.callbacks.onPreferencesChanged?.();
    }
    return { bindings: cloned, clearedActionId: result.clearedActionId };
  }

  public resetControlBindings(opts?: { notify?: boolean }): ControlBindings {
    this.controlBindings = cloneControlBindings(DEFAULT_CONTROL_BINDINGS);
    this.saveControlBindings();
    const cloned = this.getControlBindings();
    this.callbacks.onControlBindingsChanged?.(cloned);
    if (opts?.notify !== false) {
      this.callbacks.onPreferencesChanged?.();
    }
    return cloned;
  }

  public setTouchInput(lx: number, ly: number, rx = 0, ry = 0): void {
    const clampAxis = (v: number) => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);
    this.touchInput = {
      lx: clampAxis(lx),
      ly: clampAxis(ly),
      rx: clampAxis(rx),
      ry: clampAxis(ry),
    };
  }

  public setTouchPrecision(active: boolean): void {
    this.touchPrecision = active;
  }

  public clearTouchInput(): void {
    this.touchInput = { lx: 0, ly: 0, rx: 0, ry: 0 };
    this.touchPrecision = false;
  }

  public attach(): void {
    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);
    window.addEventListener('blur', this.boundBlur);
    window.addEventListener('gamepadconnected', this.boundGamepadConnected);
    window.addEventListener('gamepaddisconnected', this.boundGamepadDisconnected);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.boundVisibilityChange);
    }
  }

  public detach(): void {
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    window.removeEventListener('blur', this.boundBlur);
    window.removeEventListener('gamepadconnected', this.boundGamepadConnected);
    window.removeEventListener('gamepaddisconnected', this.boundGamepadDisconnected);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.boundVisibilityChange);
    }
  }

  public getDriveMode(): DriveMode {
    return this.driveMode;
  }

  public isSwerveMode(): boolean {
    return this.driveMode === 'swerve-field' || this.driveMode === 'swerve-robot';
  }

  public setDriveMode(mode: DriveMode): void {
    this.driveMode = mode;
    if (mode === 'swerve-field' || mode === 'swerve-robot') {
      this.lastSwerveMode = mode;
    }
  }

  public cycleDriveMode(): DriveMode {
    const next: DriveMode =
      this.driveMode === 'arcade'
        ? 'tank'
        : this.driveMode === 'tank'
          ? this.lastSwerveMode
          : 'arcade';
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
    const mode: DriveMode = value ? 'swerve-field' : 'swerve-robot';
    this.driveMode = mode;
    this.lastSwerveMode = mode;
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

  private dispatchAction(actionId: BindableActionId): void {
    switch (actionId) {
      case 'intake':
        this.callbacks.onIntake?.();
        return;
      case 'shootSpeaker':
        this.callbacks.onShootSpeaker?.();
        return;
      case 'scoreAmp':
        this.callbacks.onScoreAmp?.();
        return;
      case 'smartAction':
        this.callbacks.onSmartAction?.();
        return;
      case 'precisionSlow':
        return;
      case 'toggleMode':
        this.callbacks.onToggleMode();
        return;
      case 'toggleFieldRelative':
        if (!this.isSwerveMode()) return;
        this.setFieldRelative(!this.isFieldRelative());
        this.callbacks.onToggleFieldRelative();
        return;
      case 'cycleDriveMode':
        this.callbacks.onCycleDriveMode?.();
        return;
      case 'resetField':
        this.callbacks.onReset();
        return;
      case 'restartDrill':
        this.callbacks.onRestartScenario?.();
        return;
      case 'cameraRobot':
        this.callbacks.onSelectCamera('robot');
        return;
      case 'cameraOverhead':
        this.callbacks.onSelectCamera('overhead');
        return;
      case 'toggleTraining':
        this.callbacks.onToggleTrainingDrawer?.();
        return;
      case 'toggleMatch':
        this.callbacks.onToggleMatchPanel?.();
        return;
      case 'toggleBotConfig':
        this.callbacks.onToggleBotConfig?.();
        return;
      case 'toggleMiniMap':
        this.callbacks.onToggleMiniMap?.();
        return;
      case 'toggleMultiplayer':
        this.callbacks.onToggleMultiplayerModal?.();
        return;
    }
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
      const trainingKey = this.controlBindings.toggleTraining.key;
      if (modalState === 'training' && trainingKey !== null && e.code === trainingKey && !e.repeat) {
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

    if (e.code === 'Escape') {
      e.preventDefault();
      this.callbacks.onEscape?.();
      return;
    }

    // Check customizable action bindings first so user overrides take priority over fixed defaults
    for (const actionId of BINDABLE_ACTION_IDS) {
      if (actionId === 'precisionSlow') continue;
      const boundKey = this.controlBindings[actionId].key;
      if (boundKey !== null && boundKey === e.code) {
        e.preventDefault();
        this.dispatchAction(actionId);
        return;
      }
    }

    // Fixed 1-6 Alliance Station POV cameras
    const stationCam = STATION_KEY_TO_CAMERA[e.code];
    if (stationCam) {
      e.preventDefault();
      this.callbacks.onSelectCamera(stationCam);
      return;
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.pressedKeys.delete(e.code);
  }

  private readConnectedGamepads(): Gamepad[] {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return [];
    }
    try {
      const raw = navigator.getGamepads();
      if (!raw) return [];
      const pads: Gamepad[] = [];
      for (let i = 0; i < raw.length; i++) {
        const pad = raw[i];
        if (pad && pad.connected) {
          pads.push(pad);
        }
      }
      // Prefer real controllers that expose stick axes over phantom/virtual HID slots
      pads.sort((a, b) => (b.axes?.length ?? 0) - (a.axes?.length ?? 0));
      return pads;
    } catch {
      return [];
    }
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

    // Poll active gamepad buttons for hold-to-slow precision AND rising-edge bound action triggers
    let gamepadPrecision = false;
    const connectedPads = this.readConnectedGamepads();
    const activePad: Gamepad | null = connectedPads[0] ?? null;

    if (activePad && activePad.buttons && activePad.buttons.length > 0) {
      const modalState = this.callbacks.getModalState?.() ?? 'none';
      const slowBtn = this.controlBindings.precisionSlow.gamepadButton;
      const nextPressed: boolean[] = [];

      for (let i = 0; i < activePad.buttons.length; i++) {
        const btn = activePad.buttons[i];
        const isPressed = Boolean(btn && (btn.pressed || btn.value > 0.5));
        nextPressed[i] = isPressed;

        if (slowBtn !== null && i === slowBtn && isPressed) {
          gamepadPrecision = true;
        }

        const wasPressed = this.prevGamepadButtons[i] ?? false;
        if (isPressed && !wasPressed && modalState === 'none') {
          for (const actionId of BINDABLE_ACTION_IDS) {
            if (actionId === 'precisionSlow') continue;
            if (this.controlBindings[actionId].gamepadButton === i) {
              try {
                this.dispatchAction(actionId);
              } catch (err) {
                console.warn('[sim3d] Gamepad action dispatch error:', err);
              }
              break;
            }
          }
        }
      }

      this.prevGamepadButtons = nextPressed;
    } else if (this.prevGamepadButtons.length > 0) {
      this.prevGamepadButtons = [];
    }

    const slowKey = this.controlBindings.precisionSlow.key;
    const keyPrecision =
      (slowKey !== null && this.pressedKeys.has(slowKey)) ||
      (slowKey === 'ShiftLeft' && this.pressedKeys.has('ShiftRight'));

    const precision =
      keyPrecision || this.touchPrecision || gamepadPrecision
        ? PRECISION_SPEED_SCALE
        : 1.0;

    const cal = this.gamepadCal;
    const invX = cal.invertX ? -1 : 1;
    const invY = cal.invertY ? -1 : 1;
    const invRot = cal.invertRot ? -1 : 1;
    const hasTouch =
      Math.abs(this.touchInput.lx) > 0.01 ||
      Math.abs(this.touchInput.ly) > 0.01 ||
      Math.abs(this.touchInput.rx) > 0.01 ||
      Math.abs(this.touchInput.ry) > 0.01;

    // 2. Tank Drive Mode: W/S = Left Track, ArrowUp/ArrowDown or I/K = Right Track; Touch / Gamepad L-Y + R-Y
    if (this.driveMode === 'tank') {
      let leftTrack = 0;
      let rightTrack = 0;
      if (this.pressedKeys.has('KeyW')) leftTrack += 1;
      if (this.pressedKeys.has('KeyS')) leftTrack -= 1;
      if (this.pressedKeys.has('ArrowUp') || this.pressedKeys.has('KeyI')) rightTrack += 1;
      if (this.pressedKeys.has('ArrowDown') || this.pressedKeys.has('KeyK')) rightTrack -= 1;

      if (leftTrack === 0 && rightTrack === 0 && hasTouch) {
        leftTrack = this.touchInput.ly;
        rightTrack = this.touchInput.ry;
      }

      leftTrack *= precision;
      rightTrack *= precision;

      for (const pad of connectedPads) {
        const gL = applyDeadband(-(pad.axes[1] ?? 0) * invY, cal.deadband, cal.expo);
        const gR = applyDeadband(-(pad.axes[3] ?? 0) * invY, cal.deadband, cal.expo);
        if (Math.abs(gL) > 0 || Math.abs(gR) > 0) {
          leftTrack = gL * precision;
          rightTrack = gR * precision;
          break;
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

      if (throttle === 0 && turn === 0 && hasTouch) {
        throttle = this.touchInput.ly;
        turn = Math.abs(this.touchInput.rx) > 0.02 ? -this.touchInput.rx : -this.touchInput.lx;
      }

      throttle *= precision;
      turn *= precision;

      for (const pad of connectedPads) {
        const gThrottle = applyDeadband(-(pad.axes[1] ?? 0) * invY, cal.deadband, cal.expo);
        const rawTurnAxis =
          Math.abs(pad.axes[2] ?? 0) > 0.05 ? (pad.axes[2] ?? 0) : (pad.axes[0] ?? 0);
        const gTurn = applyDeadband(-rawTurnAxis * invRot, cal.deadband, cal.expo);
        if (Math.abs(gThrottle) > 0 || Math.abs(gTurn) > 0) {
          throttle = gThrottle * precision;
          turn = gTurn * precision;
          break;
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

    if (fwd === 0 && strafe === 0 && rot === 0 && hasTouch) {
      fwd = this.touchInput.ly;
      strafe = -this.touchInput.lx;
      rot = -this.touchInput.rx;
    }

    const mag = Math.hypot(fwd, strafe);
    if (mag > 1) {
      fwd /= mag;
      strafe /= mag;
    }

    let vx = fwd * maxLin * precision;
    let vy = strafe * maxLin * precision;
    let omega = rot * maxAng * precision;

    for (const pad of connectedPads) {
      let gFwd = applyDeadband(-(pad.axes[1] ?? 0) * invY, cal.deadband, cal.expo);
      let gStrafe = applyDeadband(-(pad.axes[0] ?? 0) * invX, cal.deadband, cal.expo);
      const gMag = Math.hypot(gFwd, gStrafe);
      if (gMag > 1) {
        gFwd /= gMag;
        gStrafe /= gMag;
      }
      const gRot = applyDeadband(-(pad.axes[2] ?? 0) * invRot, cal.deadband, cal.expo);
      if (Math.abs(gFwd) > 0 || Math.abs(gStrafe) > 0 || Math.abs(gRot) > 0) {
        vx = gFwd * maxLin * precision;
        vy = gStrafe * maxLin * precision;
        omega = gRot * maxAng * precision;
        break;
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
