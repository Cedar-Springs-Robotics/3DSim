import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InputManager, type ModalOverlayState } from '../src/core/inputManager';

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
    const input = new InputManager({
      onSelectCamera: vi.fn(),
      onToggleMode,
      onToggleFieldRelative: vi.fn(),
      onReset: vi.fn(),
      onSmartAction,
      onRestartScenario,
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

    input.detach();
  });
});
