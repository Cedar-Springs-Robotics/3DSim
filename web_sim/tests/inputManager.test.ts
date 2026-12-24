import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyDeadband,
  InputManager,
  type ModalOverlayState,
} from '../src/core/inputManager';

class FakeHTMLElement {
  public tagName: string;
  public isContentEditable = false;
  private attrs = new Map<string, string>();

  constructor(tagName: string, attrs: Record<string, string> = {}) {
    this.tagName = tagName.toUpperCase();
    for (const [k, v] of Object.entries(attrs)) {
      this.attrs.set(k, v);
    }
  }

  public getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }
}

type Listener = (e: unknown) => void;

function createFakeWindow() {
  const listeners = new Map<string, Set<Listener>>();
  return {
    addEventListener(type: string, fn: Listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: Listener) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type: string, event: unknown) {
      for (const fn of listeners.get(type) ?? []) {
        fn(event);
      }
    },
  };
}

function makeKeyEvent(
  code: string,
  target: unknown = null,
  opts: { repeat?: boolean; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean } = {},
) {
  let prevented = false;
  return {
    code,
    target,
    repeat: opts.repeat ?? false,
    metaKey: opts.metaKey ?? false,
    ctrlKey: opts.ctrlKey ?? false,
    altKey: opts.altKey ?? false,
    preventDefault: () => {
      prevented = true;
    },
    get defaultPrevented() {
      return prevented;
    },
  };
}

describe('InputManager — keyboard focus guards & modal isolation', () => {
  const origWindow = (globalThis as Record<string, unknown>).window;
  const origHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
  let fakeWin: ReturnType<typeof createFakeWindow>;

  beforeEach(() => {
    fakeWin = createFakeWindow();
    (globalThis as Record<string, unknown>).window = fakeWin;
    (globalThis as Record<string, unknown>).HTMLElement = FakeHTMLElement;
  });

  afterEach(() => {
    (globalThis as Record<string, unknown>).window = origWindow;
    (globalThis as Record<string, unknown>).HTMLElement = origHTMLElement;
  });

  it('triggers smart action on Space and restart on Enter when canvas/body has focus', () => {
    const onSmartAction = vi.fn();
    const onRestartScenario = vi.fn();
    const onToggleMode = vi.fn();
    const onToggleBotConfig = vi.fn();
    const onToggleMatchPanel = vi.fn();
    const input = new InputManager({
      onSelectCamera: vi.fn(),
      onToggleMode,
      onToggleFieldRelative: vi.fn(),
      onReset: vi.fn(),
      onSmartAction,
      onRestartScenario,
      onToggleBotConfig,
      onToggleMatchPanel,
    });
    input.attach();

    const body = new FakeHTMLElement('body');
    const evSpace = makeKeyEvent('Space', body);
    fakeWin.dispatch('keydown', evSpace);
    expect(onSmartAction).toHaveBeenCalledTimes(1);
    expect(evSpace.defaultPrevented).toBe(true);

    const evEnter = makeKeyEvent('Enter', body);
    fakeWin.dispatch('keydown', evEnter);
    expect(onRestartScenario).toHaveBeenCalledTimes(1);

    fakeWin.dispatch('keydown', makeKeyEvent('KeyP', body));
    expect(onToggleMode).toHaveBeenCalledTimes(1);

    fakeWin.dispatch('keydown', makeKeyEvent('KeyB', body));
    expect(onToggleBotConfig).toHaveBeenCalledTimes(1);

    fakeWin.dispatch('keydown', makeKeyEvent('KeyM', body));
    expect(onToggleMatchPanel).toHaveBeenCalledTimes(1);

    input.detach();
  });

  it('preserves native Enter and Space activation on focused buttons without firing simulator actions', () => {
    const onSmartAction = vi.fn();
    const onRestartScenario = vi.fn();
    const input = new InputManager({
      onSelectCamera: vi.fn(),
      onToggleMode: vi.fn(),
      onToggleFieldRelative: vi.fn(),
      onReset: vi.fn(),
      onSmartAction,
      onRestartScenario,
    });
    input.attach();

    const btn = new FakeHTMLElement('button');
    const evSpace = makeKeyEvent('Space', btn);
    fakeWin.dispatch('keydown', evSpace);
    expect(onSmartAction).not.toHaveBeenCalled();
    expect(evSpace.defaultPrevented).toBe(false);

    const evEnter = makeKeyEvent('Enter', btn);
    fakeWin.dispatch('keydown', evEnter);
    expect(onRestartScenario).not.toHaveBeenCalled();
    expect(evEnter.defaultPrevented).toBe(false);

    input.detach();
  });

  it('ignores driving/hotkeys inside text inputs except Escape', () => {
    const onToggleMode = vi.fn();
    const onEscape = vi.fn();
    const input = new InputManager({
      onSelectCamera: vi.fn(),
      onToggleMode,
      onToggleFieldRelative: vi.fn(),
      onReset: vi.fn(),
      onEscape,
    });
    input.attach();

    const textInput = new FakeHTMLElement('input');
    fakeWin.dispatch('keydown', makeKeyEvent('KeyP', textInput));
    fakeWin.dispatch('keydown', makeKeyEvent('KeyW', textInput));
    expect(onToggleMode).not.toHaveBeenCalled();
    expect(input.sampleDriveCommand().vx).toBe(0);

    fakeWin.dispatch('keydown', makeKeyEvent('Escape', textInput));
    expect(onEscape).toHaveBeenCalledTimes(1);

    input.detach();
  });

  it('blocks simulator driving & hotkeys while confirm or training modals are open', () => {
    let modalState: ModalOverlayState = 'confirm';
    const onToggleMode = vi.fn();
    const onReset = vi.fn();
    const onToggleTrainingDrawer = vi.fn();
    const onEscape = vi.fn();

    const input = new InputManager({
      onSelectCamera: vi.fn(),
      onToggleMode,
      onToggleFieldRelative: vi.fn(),
      onReset,
      onToggleTrainingDrawer,
      onEscape,
      getModalState: () => modalState,
    });
    input.attach();

    const body = new FakeHTMLElement('body');
    // Confirm dialog blocks P, Backspace, T, and W driving
    fakeWin.dispatch('keydown', makeKeyEvent('KeyP', body));
    fakeWin.dispatch('keydown', makeKeyEvent('Backspace', body));
    fakeWin.dispatch('keydown', makeKeyEvent('KeyT', body));
    fakeWin.dispatch('keydown', makeKeyEvent('KeyW', body));
    expect(onToggleMode).not.toHaveBeenCalled();
    expect(onReset).not.toHaveBeenCalled();
    expect(onToggleTrainingDrawer).not.toHaveBeenCalled();
    expect(input.sampleDriveCommand().vx).toBe(0);

    // Escape still closes confirm dialog
    fakeWin.dispatch('keydown', makeKeyEvent('Escape', body));
    expect(onEscape).toHaveBeenCalledTimes(1);

    // Training drawer blocks P/Backspace/W, but allows T toggle and Escape
    modalState = 'training';
    fakeWin.dispatch('keydown', makeKeyEvent('KeyP', body));
    fakeWin.dispatch('keydown', makeKeyEvent('Backspace', body));
    fakeWin.dispatch('keydown', makeKeyEvent('KeyW', body));
    expect(onToggleMode).not.toHaveBeenCalled();
    expect(onReset).not.toHaveBeenCalled();
    expect(input.sampleDriveCommand().vx).toBe(0);

    fakeWin.dispatch('keydown', makeKeyEvent('KeyT', body));
    expect(onToggleTrainingDrawer).toHaveBeenCalledTimes(1);

    fakeWin.dispatch('keydown', makeKeyEvent('Escape', body));
    expect(onEscape).toHaveBeenCalledTimes(2);

    // Gamepad and Auton modals also block driving while allowing Escape
    modalState = 'gamepad';
    fakeWin.dispatch('keydown', makeKeyEvent('KeyW', body));
    expect(input.sampleDriveCommand().vx).toBe(0);
    fakeWin.dispatch('keydown', makeKeyEvent('Escape', body));
    expect(onEscape).toHaveBeenCalledTimes(3);

    modalState = 'auton';
    fakeWin.dispatch('keydown', makeKeyEvent('KeyP', body));
    expect(onToggleMode).not.toHaveBeenCalled();

    modalState = 'match-complete';
    fakeWin.dispatch('keydown', makeKeyEvent('KeyW', body));
    fakeWin.dispatch('keydown', makeKeyEvent('KeyB', body));
    expect(input.sampleDriveCommand().vx).toBe(0);
    fakeWin.dispatch('keydown', makeKeyEvent('Escape', body));
    expect(onEscape).toHaveBeenCalledTimes(4);

    input.detach();
  });

  it('releases stuck pressed keys when document visibilitychange hides the tab', () => {
    const origDoc = (globalThis as Record<string, unknown>).document;
    const fakeDoc = {
      ...createFakeWindow(),
      hidden: false,
    };
    (globalThis as Record<string, unknown>).document = fakeDoc;
    try {
      const input = new InputManager({
        onSelectCamera: vi.fn(),
        onToggleMode: vi.fn(),
        onToggleFieldRelative: vi.fn(),
        onReset: vi.fn(),
      });
      input.attach();

      const body = new FakeHTMLElement('body');
      fakeWin.dispatch('keydown', makeKeyEvent('KeyW', body));
      expect(input.sampleDriveCommand().vx).toBeGreaterThan(0);

      fakeDoc.hidden = true;
      fakeDoc.dispatch('visibilitychange', {});
      expect(input.sampleDriveCommand().vx).toBe(0);

      input.detach();
    } finally {
      (globalThis as Record<string, unknown>).document = origDoc;
    }
  });

  it('guards applyDeadband against NaN/Infinity, clamps [-1,1], and applies expo curve', () => {
    expect(applyDeadband(Number.NaN, 0.08, 1.5)).toBe(0);
    expect(applyDeadband(Number.POSITIVE_INFINITY, 0.08, 1.5)).toBe(0);
    expect(applyDeadband(0.05, 0.08, 1.0)).toBe(0);
    expect(applyDeadband(2.5, 0.08, 1.0)).toBe(1);
    expect(applyDeadband(-2.5, 0.08, 1.0)).toBe(-1);

    const linear = applyDeadband(0.54, 0.08, 1.0); // (0.54 - 0.08) / 0.92 = 0.5
    const expo2 = applyDeadband(0.54, 0.08, 2.0); // 0.5^2 = 0.25
    expect(linear).toBeCloseTo(0.5, 4);
    expect(expo2).toBeCloseTo(0.25, 4);
    expect(applyDeadband(-0.54, 0.08, 2.0)).toBeCloseTo(-0.25, 4);
  });

  it('normalizes gamepad diagonal swerve to unit circle, fixes arcade steering axis, and applies calibration', () => {
    const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    let mockAxes = [-1, -1, 0, 0];
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        getGamepads: () => [{ connected: true, axes: mockAxes, buttons: [] }],
      },
    });

    try {
      const input = new InputManager({
        onSelectCamera: vi.fn(),
        onToggleMode: vi.fn(),
        onToggleFieldRelative: vi.fn(),
        onReset: vi.fn(),
      });
      input.setSpeedProfile('standard'); // 4.8 m/s max

      // 1. Diagonal swerve (-1, -1) must be normalized so hypot(vx, vy) <= maxLin (4.8)
      const swerveCmd = input.sampleDriveCommand();
      expect(Math.hypot(swerveCmd.vx, swerveCmd.vy)).toBeCloseTo(4.8, 3);
      expect(swerveCmd.vx).toBeCloseTo(4.8 / Math.SQRT2, 3);
      expect(swerveCmd.vy).toBeCloseTo(4.8 / Math.SQRT2, 3);

      // 2. Invert X & Y + Expo 2.0 calibration
      input.setGamepadCalibration({ deadband: 0.1, expo: 2.0, invertX: true, invertY: true });
      mockAxes = [0.55, 0.55, 0, 0];
      const calCmd = input.sampleDriveCommand();
      expect(calCmd.vx).toBeGreaterThan(0); // raw +0.55 negated -> -0.55, inverted -> +0.55
      expect(calCmd.vy).toBeGreaterThan(0);

      // 3. Standard gamepad Arcade steering: uses axes[2] when moved, falls back to axes[0] when axes[2] is 0!
      input.resetGamepadCalibration();
      input.setDriveMode('arcade');
      mockAxes = [-0.8, -0.5, 0.0, 0.0]; // left stick X = -0.8, right stick X (axes[2]) = 0
      const arcadeLeftStick = input.sampleDriveCommand();
      expect(arcadeLeftStick.throttle).toBeGreaterThan(0.4);
      expect(arcadeLeftStick.turn).toBeGreaterThan(0.7);

      mockAxes = [-0.8, -0.5, 0.9, 0.0]; // axes[2] moved -> takes priority over axes[0]
      const arcadeRightStick = input.sampleDriveCommand();
      expect(arcadeRightStick.turn).toBeLessThan(-0.8);
    } finally {
      if (origNav) {
        Object.defineProperty(globalThis, 'navigator', origNav);
      } else {
        delete (globalThis as Record<string, unknown>).navigator;
      }
    }
  });

  it('supports virtual touch joystick inputs and precision toggle across drive modes', () => {
    const input = new InputManager({
      onSelectCamera: vi.fn(),
      onToggleMode: vi.fn(),
      onToggleFieldRelative: vi.fn(),
      onReset: vi.fn(),
    });
    input.setSpeedProfile('standard');
    input.setTouchInput(0, 1, -0.5, 0);
    const full = input.sampleDriveCommand();
    expect(full.vx).toBeCloseTo(4.8, 3);
    expect(full.omega).toBeGreaterThan(2.0);

    input.setTouchPrecision(true);
    const slow = input.sampleDriveCommand();
    expect(slow.vx).toBeCloseTo(4.8 * 0.35, 3);

    input.setDriveMode('tank');
    input.setTouchPrecision(false);
    input.setTouchInput(0, 0.6, 0, -0.6);
    const tank = input.sampleDriveCommand();
    expect(tank.leftTrack).toBeCloseTo(0.6, 3);
    expect(tank.rightTrack).toBeCloseTo(-0.6, 3);
  });

  it('cycles Drive Type orthogonally (Swerve -> Arcade -> Tank -> Swerve) while remembering last Swerve frame, and restricts KeyF to Swerve', () => {
    const onToggleFieldRelative = vi.fn();
    const onCycleDriveMode = vi.fn();
    const input = new InputManager({
      onSelectCamera: vi.fn(),
      onToggleMode: vi.fn(),
      onToggleFieldRelative,
      onCycleDriveMode,
      onReset: vi.fn(),
    });
    input.attach();

    const body = new FakeHTMLElement('body');

    // Starts in swerve-robot; cycleDriveMode steps Swerve -> Arcade -> Tank -> Swerve (robot)
    expect(input.getDriveMode()).toBe('swerve-robot');
    expect(input.isSwerveMode()).toBe(true);
    expect(input.isFieldRelative()).toBe(false);
    expect(input.cycleDriveMode()).toBe('arcade');
    expect(input.isSwerveMode()).toBe(false);
    expect(input.cycleDriveMode()).toBe('tank');
    expect(input.isSwerveMode()).toBe(false);
    expect(input.cycleDriveMode()).toBe('swerve-robot');
    expect(input.isSwerveMode()).toBe(true);

    // KeyF toggles Robot-Rel <-> Field-Rel while in Swerve
    fakeWin.dispatch('keydown', makeKeyEvent('KeyF', body));
    expect(input.getDriveMode()).toBe('swerve-field');
    expect(input.isFieldRelative()).toBe(true);
    expect(onToggleFieldRelative).toHaveBeenCalledTimes(1);

    // Cycling G after switching to swerve-field remembers swerve-field when returning from Tank
    expect(input.cycleDriveMode()).toBe('arcade');

    // KeyF must NOT hijack the user out of Arcade or Tank
    fakeWin.dispatch('keydown', makeKeyEvent('KeyF', body));
    expect(input.getDriveMode()).toBe('arcade');
    expect(onToggleFieldRelative).toHaveBeenCalledTimes(1);

    expect(input.cycleDriveMode()).toBe('tank');
    fakeWin.dispatch('keydown', makeKeyEvent('KeyF', body));
    expect(input.getDriveMode()).toBe('tank');
    expect(onToggleFieldRelative).toHaveBeenCalledTimes(1);

    // Returning from Tank restores remembered swerve-field
    expect(input.cycleDriveMode()).toBe('swerve-field');
    expect(input.isSwerveMode()).toBe(true);
    expect(input.isFieldRelative()).toBe(true);

    // KeyF works again once back in Swerve
    fakeWin.dispatch('keydown', makeKeyEvent('KeyF', body));
    expect(input.getDriveMode()).toBe('swerve-robot');
    expect(input.isFieldRelative()).toBe(false);
    expect(onToggleFieldRelative).toHaveBeenCalledTimes(2);

    // KeyG invokes onCycleDriveMode callback
    fakeWin.dispatch('keydown', makeKeyEvent('KeyG', body));
    expect(onCycleDriveMode).toHaveBeenCalledTimes(1);

    input.detach();
  });
});
