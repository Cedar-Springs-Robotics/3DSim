import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BINDABLE_ACTION_IDS,
  DEFAULT_CONTROL_BINDINGS,
  formatGamepadButton,
  formatKeyCode,
  hasCustomControlBindings,
  reassignBinding,
  sanitizeControlBindings,
} from '../src/core/controlBindings';
import {
  InputManager,
  type ModalOverlayState,
} from '../src/core/inputManager';
import {
  TrainingManager,
  type StorageLike,
} from '../src/training/trainingManager';

class FakeHTMLElement {
  public tagName: string;
  public isContentEditable = false;
  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
  }
  public getAttribute(): string | null {
    return null;
  }
}

type Listener = (e: unknown) => void;

function createFakeWindowWithStorage() {
  const listeners = new Map<string, Set<Listener>>();
  const store = new Map<string, string>();
  return {
    store,
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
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

function makeKeyEvent(code: string, target: unknown = new FakeHTMLElement('body')) {
  let prevented = false;
  return {
    code,
    target,
    repeat: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    preventDefault: () => {
      prevented = true;
    },
    get defaultPrevented() {
      return prevented;
    },
  };
}

function createMemoryStorage(): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
}

describe('controlBindings — sanitization, formatting & conflict resolution', () => {
  it('sanitizes partial, invalid, and null bindings cleanly while rejecting Escape and out-of-range buttons', () => {
    expect(BINDABLE_ACTION_IDS).toHaveLength(17);

    const sanitized = sanitizeControlBindings({
      intake: { key: 'KeyJ', gamepadButton: 6 },
      shootSpeaker: { key: null, gamepadButton: null },
      scoreAmp: { key: 'Escape', gamepadButton: 99 }, // both invalid -> keep defaults
      smartAction: { key: 'invalid key!!', gamepadButton: -1 }, // invalid -> keep defaults
      precisionSlow: { key: 'ControlLeft', gamepadButton: 7 },
      unknownAction: { key: 'KeyQ', gamepadButton: 0 },
    });

    expect(sanitized.intake).toEqual({ key: 'KeyJ', gamepadButton: 6 });
    expect(sanitized.shootSpeaker).toEqual({ key: null, gamepadButton: null });
    expect(sanitized.scoreAmp).toEqual(DEFAULT_CONTROL_BINDINGS.scoreAmp);
    expect(sanitized.smartAction).toEqual(DEFAULT_CONTROL_BINDINGS.smartAction);
    expect(sanitized.precisionSlow).toEqual({ key: 'ControlLeft', gamepadButton: 7 });
    expect(hasCustomControlBindings(DEFAULT_CONTROL_BINDINGS)).toBe(false);
    expect(hasCustomControlBindings(sanitized)).toBe(true);
  });

  it('resolves duplicate key and gamepadButton conflicts cleanly via reassignBinding', () => {
    // Reassign KeyX (currently shootSpeaker) to intake -> clears shootSpeaker.key
    const keyRes = reassignBinding(DEFAULT_CONTROL_BINDINGS, 'intake', 'key', 'KeyX');
    expect(keyRes.clearedActionId).toBe('shootSpeaker');
    expect(keyRes.bindings.intake.key).toBe('KeyX');
    expect(keyRes.bindings.shootSpeaker.key).toBeNull();
    // Gamepad bindings untouched
    expect(keyRes.bindings.shootSpeaker.gamepadButton).toBe(1);

    // Reassign B5 (currently smartAction) to scoreAmp -> clears smartAction.gamepadButton
    const gpRes = reassignBinding(keyRes.bindings, 'scoreAmp', 'gamepadButton', 5);
    expect(gpRes.clearedActionId).toBe('smartAction');
    expect(gpRes.bindings.scoreAmp.gamepadButton).toBe(5);
    expect(gpRes.bindings.smartAction.gamepadButton).toBeNull();

    // Unbinding returns clearedActionId: null
    const clearRes = reassignBinding(gpRes.bindings, 'intake', 'key', null);
    expect(clearRes.clearedActionId).toBeNull();
    expect(clearRes.bindings.intake.key).toBeNull();
  });

  it('formats key codes and gamepad button indices into human-readable labels', () => {
    expect(formatKeyCode('KeyZ')).toBe('Z');
    expect(formatKeyCode('Space')).toBe('Space');
    expect(formatKeyCode('ShiftLeft')).toBe('Shift');
    expect(formatKeyCode('Backspace')).toBe('⌫');
    expect(formatKeyCode('Digit0')).toBe('0');
    expect(formatKeyCode(null)).toBe('Unbound');

    expect(formatGamepadButton(0)).toBe('A / Cross (B0)');
    expect(formatGamepadButton(1)).toBe('B / Circle (B1)');
    expect(formatGamepadButton(2)).toBe('X / Square (B2)');
    expect(formatGamepadButton(3)).toBe('Y / Triangle (B3)');
    expect(formatGamepadButton(4)).toBe('LB / L1 (B4)');
    expect(formatGamepadButton(5)).toBe('RB / R1 (B5)');
    expect(formatGamepadButton(8)).toBe('Back (B8)');
    expect(formatGamepadButton(9)).toBe('Start (B9)');
    expect(formatGamepadButton(12)).toBe('D-Pad Up (B12)');
    expect(formatGamepadButton(14)).toBe('D-Pad Left (B14)');
    expect(formatGamepadButton(15)).toBe('D-Pad Right (B15)');
    expect(formatGamepadButton(20)).toBe('Button 20');
    expect(formatGamepadButton(null)).toBe('Unbound');
  });
});

describe('InputManager — custom keybinds, user-scoped storage & live gamepad triggers', () => {
  const origWindow = (globalThis as Record<string, unknown>).window;
  const origHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
  const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let fakeWin: ReturnType<typeof createFakeWindowWithStorage>;

  beforeEach(() => {
    fakeWin = createFakeWindowWithStorage();
    (globalThis as Record<string, unknown>).window = fakeWin;
    (globalThis as Record<string, unknown>).HTMLElement = FakeHTMLElement;
  });

  afterEach(() => {
    (globalThis as Record<string, unknown>).window = origWindow;
    (globalThis as Record<string, unknown>).HTMLElement = origHTMLElement;
    if (origNav) {
      Object.defineProperty(globalThis, 'navigator', origNav);
    } else {
      delete (globalThis as Record<string, unknown>).navigator;
    }
  });

  it('dispatches custom keyboard bindings, isolates per-user localStorage scopes, and suppresses unbound keys', () => {
    const onIntake = vi.fn();
    const onShootSpeaker = vi.fn();
    const onPreferencesChanged = vi.fn();

    const input = new InputManager({
      onSelectCamera: vi.fn(),
      onToggleMode: vi.fn(),
      onToggleFieldRelative: vi.fn(),
      onReset: vi.fn(),
      onIntake,
      onShootSpeaker,
      onPreferencesChanged,
    });
    input.attach();

    // Switch to user-1 and customize intake -> KeyJ, unbind shootSpeaker
    input.setUserScope('user-1');
    const res = input.setActionBinding('intake', 'key', 'KeyJ');
    expect(res.clearedActionId).toBeNull();
    input.setActionBinding('shootSpeaker', 'key', null);
    expect(onPreferencesChanged).toHaveBeenCalledTimes(2);

    // Old KeyZ should no longer fire intake; new KeyJ MUST fire intake
    fakeWin.dispatch('keydown', makeKeyEvent('KeyZ'));
    expect(onIntake).not.toHaveBeenCalled();

    fakeWin.dispatch('keydown', makeKeyEvent('KeyJ'));
    expect(onIntake).toHaveBeenCalledTimes(1);

    // Unbound KeyX should not fire shootSpeaker
    fakeWin.dispatch('keydown', makeKeyEvent('KeyX'));
    expect(onShootSpeaker).not.toHaveBeenCalled();

    // Switching to user-2 restores clean default bindings
    input.setUserScope('user-2');
    expect(input.getControlBindings().intake.key).toBe('KeyZ');
    fakeWin.dispatch('keydown', makeKeyEvent('KeyZ'));
    expect(onIntake).toHaveBeenCalledTimes(2);

    // Switching back to user-1 restores user-1's persisted KeyJ binding
    input.setUserScope('user-1');
    expect(input.getControlBindings().intake.key).toBe('KeyJ');

    input.detach();
  });

  it('triggers bound gamepad actions on rising edge only and scales speed while precisionSlow button is held', () => {
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
    let modalState: ModalOverlayState = 'none';

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        getGamepads: () => [{ connected: true, axes: [0, -1, 0, 0], buttons }],
      },
    });

    const onIntake = vi.fn();
    const onSmartAction = vi.fn();
    const onSelectCamera = vi.fn();

    const input = new InputManager({
      onSelectCamera,
      onToggleMode: vi.fn(),
      onToggleFieldRelative: vi.fn(),
      onReset: vi.fn(),
      onIntake,
      onSmartAction,
      getModalState: () => modalState,
    });
    input.setSpeedProfile('standard'); // 4.8 m/s

    // Full forward speed without precision button
    const fullCmd = input.sampleDriveCommand();
    expect(fullCmd.vx).toBeCloseTo(4.8, 3);
    expect(onIntake).not.toHaveBeenCalled();

    // Press B0 (intake) and B4 (precisionSlow)
    buttons[0] = { pressed: true, value: 1 };
    buttons[4] = { pressed: true, value: 1 };
    const slowCmd = input.sampleDriveCommand();
    expect(slowCmd.vx).toBeCloseTo(4.8 * 0.35, 3);
    expect(onIntake).toHaveBeenCalledTimes(1);

    // Holding B0 on next frame must NOT re-trigger intake; B4 keeps precision active
    const heldCmd = input.sampleDriveCommand();
    expect(heldCmd.vx).toBeCloseTo(4.8 * 0.35, 3);
    expect(onIntake).toHaveBeenCalledTimes(1);

    // Release B0 and B4; press B14 (cameraRobot) while modal is open -> must NOT fire
    buttons[0] = { pressed: false, value: 0 };
    buttons[4] = { pressed: false, value: 0 };
    modalState = 'controls';
    buttons[14] = { pressed: true, value: 1 };
    input.sampleDriveCommand();
    expect(onSelectCamera).not.toHaveBeenCalled();

    // Close modal while B14 is still held -> no phantom rising edge!
    modalState = 'none';
    input.sampleDriveCommand();
    expect(onSelectCamera).not.toHaveBeenCalled();

    // Release and press B5 (smartAction) -> fires once
    buttons[5] = { pressed: true, value: 1 };
    input.sampleDriveCommand();
    expect(onSmartAction).toHaveBeenCalledTimes(1);
  });
});

describe('TrainingManager — per-user localStorage scoping & remote PB merging', () => {
  it('isolates personal bests per userScope and merges remote PBs keeping strictly faster times', () => {
    const storage = createMemoryStorage();
    const mgr = new TrainingManager(storage);

    // User A completes figure8 locally in ~14s
    mgr.setUserScope('alice');
    const def = mgr.startScenario('figure8')!;
    for (let i = 0; i < 60; i++) {
      mgr.step(0.22, { wpiX: 2.5, wpiY: 4.115, headingDeg: 0, speedMps: 0 });
    }
    for (const g of def.gates) {
      mgr.step(0.1, { wpiX: g.wpiX, wpiY: g.wpiY, headingDeg: 0, speedMps: 3.0 });
    }
    const aliceLocalTime = mgr.getState().personalBests.figure8!.bestTimeSec;
    expect(aliceLocalTime).toBeGreaterThan(13);
    expect(aliceLocalTime).toBeLessThan(15);

    // Switching to Bob gives clean empty PBs
    mgr.setUserScope('bob');
    expect(mgr.getState().personalBests).toEqual({});

    // Switching back to Alice restores Alice's scoped PB
    mgr.setUserScope('alice');
    expect(mgr.getState().personalBests.figure8?.bestTimeSec).toBeCloseTo(aliceLocalTime, 3);

    // Merge remote PBs:
    // - figure8: remote is SLOWER (20.0s) -> keep Alice's faster local time & return localHasFaster = true
    // - box-dock: remote has 15.5s gold -> adopt remote PB
    const localHasFaster = mgr.mergeRemotePBs({
      figure8: { bestTimeSec: 20.0, medal: 'silver', attempts: 3 },
      'box-dock': { bestTimeSec: 15.5, medal: 'gold', attempts: 2 },
    });
    expect(localHasFaster).toBe(true);
    expect(mgr.getState().personalBests.figure8?.bestTimeSec).toBeCloseTo(aliceLocalTime, 3);
    expect(mgr.getState().personalBests['box-dock']?.bestTimeSec).toBeCloseTo(15.5, 3);
    expect(mgr.getState().personalBests['box-dock']?.medal).toBe('gold');

    // Merge when remote is strictly faster on all drills -> returns localHasFaster = false
    const localFasterAfter = mgr.mergeRemotePBs({
      figure8: { bestTimeSec: 10.25, medal: 'gold', attempts: 5 },
      'box-dock': { bestTimeSec: 14.0, medal: 'gold', attempts: 4 },
    });
    expect(localFasterAfter).toBe(false);
    expect(mgr.getState().personalBests.figure8?.bestTimeSec).toBe(10.25);
    expect(mgr.getState().personalBests['box-dock']?.bestTimeSec).toBe(14.0);

    const exported = mgr.exportPBs();
    expect(exported.figure8.bestTimeSec).toBe(10.25);
    expect(exported['box-dock'].bestTimeSec).toBe(14.0);
  });
});
