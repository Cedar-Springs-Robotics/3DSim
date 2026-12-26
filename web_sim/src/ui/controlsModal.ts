import {
  ACTION_METADATA,
  ACTION_METADATA_BY_ID,
  formatGamepadButton,
  formatKeyCode,
  isValidKeyCode,
  type BindableActionId,
  type ControlActionCategory,
  type ControlBindings,
} from '../core/controlBindings';
import { isKeyboardFocused, trapFocusInContainer } from './focusTrap';

export interface ControlsModalCallbacks {
  getBindings: () => ControlBindings;
  onReassign: (
    actionId: BindableActionId,
    slot: 'key' | 'gamepadButton',
    value: string | number | null,
  ) => { bindings: ControlBindings; clearedActionId: BindableActionId | null };
  onResetDefaults: () => ControlBindings;
  onOpenChange?: (open: boolean) => void;
}

type ListeningState =
  | { kind: 'key'; actionId: BindableActionId }
  | { kind: 'gamepad'; actionId: BindableActionId; baseline: boolean[] }
  | null;

const CATEGORY_HEADINGS: ReadonlyArray<{ id: ControlActionCategory; title: string }> = [
  { id: 'actions', title: 'Robot Actions' },
  { id: 'robot', title: 'Drivetrain & Simulation' },
  { id: 'views', title: 'Cameras & Panels' },
];

export class ControlsModal {
  private backdropEl: HTMLElement;
  private cardEl: HTMLElement;
  private syncBadgeEl: HTMLElement;
  private gpStatusEl: HTMLElement;
  private bannerEl: HTMLElement;
  private listEl: HTMLElement;
  private closeBtnEl: HTMLButtonElement;
  private doneBtnEl: HTMLButtonElement;
  private resetBtnEl: HTMLButtonElement;

  private callbacks: ControlsModalCallbacks;
  private abort = new AbortController();
  private open = false;
  private listening: ListeningState = null;
  private pollRafId: number | null = null;
  private bannerTimer: ReturnType<typeof setTimeout> | null = null;
  private lastFocused: HTMLElement | null = null;
  private restoreFocus = false;
  private syncUsername: string | null = null;

  private keyBtns = new Map<BindableActionId, HTMLButtonElement>();
  private keyClearBtns = new Map<BindableActionId, HTMLButtonElement>();
  private gpBtns = new Map<BindableActionId, HTMLButtonElement>();
  private gpClearBtns = new Map<BindableActionId, HTMLButtonElement>();

  constructor(backdropEl: HTMLElement, callbacks: ControlsModalCallbacks) {
    this.backdropEl = backdropEl;
    this.callbacks = callbacks;

    this.cardEl = backdropEl.querySelector('.controls-modal') as HTMLElement;
    this.syncBadgeEl = backdropEl.querySelector('#controls-sync-badge')!;
    this.gpStatusEl = backdropEl.querySelector('#controls-gp-status')!;
    this.bannerEl = backdropEl.querySelector('#controls-status-banner')!;
    this.listEl = backdropEl.querySelector('#controls-bindings-list')!;
    this.closeBtnEl = backdropEl.querySelector('#btn-controls-close') as HTMLButtonElement;
    this.doneBtnEl = backdropEl.querySelector('#btn-controls-done') as HTMLButtonElement;
    this.resetBtnEl = backdropEl.querySelector('#btn-controls-reset') as HTMLButtonElement;

    this.buildList();
    this.wireEvents();
    this.render();
  }

  public isOpen(): boolean {
    return this.open;
  }

  public isListening(): boolean {
    return this.listening !== null;
  }

  public setSyncUsername(username: string | null): void {
    this.syncUsername = username && username.trim() ? username.trim() : null;
    if (this.syncUsername) {
      this.syncBadgeEl.textContent = `Synced to @${this.syncUsername}`;
      this.syncBadgeEl.className = 'sync-pill synced';
    } else {
      this.syncBadgeEl.textContent = 'Saved on this device';
      this.syncBadgeEl.className = 'sync-pill local';
    }
  }

  public setOpen(open: boolean): void {
    const wasOpen = this.open;
    this.open = open;
    this.backdropEl.classList.toggle('hidden', !open);

    if (open && !wasOpen) {
      const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      this.lastFocused = activeEl;
      this.restoreFocus = isKeyboardFocused(activeEl);
      this.cancelListening();
      this.clearBanner();
      this.render();
      this.startPolling();
      this.closeBtnEl.focus();
      this.callbacks.onOpenChange?.(true);
    } else if (!open && wasOpen) {
      this.cancelListening();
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

  public handleEscape(): void {
    if (this.listening) {
      this.cancelListening();
      this.showBanner('Binding cancelled.', 'info');
      return;
    }
    this.setOpen(false);
  }

  public render(): void {
    const bindings = this.callbacks.getBindings();
    for (const meta of ACTION_METADATA) {
      const b = bindings[meta.id];
      const keyBtn = this.keyBtns.get(meta.id);
      const keyClear = this.keyClearBtns.get(meta.id);
      const gpBtn = this.gpBtns.get(meta.id);
      const gpClear = this.gpClearBtns.get(meta.id);

      const isListeningKey =
        this.listening?.kind === 'key' && this.listening.actionId === meta.id;
      const isListeningGp =
        this.listening?.kind === 'gamepad' && this.listening.actionId === meta.id;

      if (keyBtn) {
        keyBtn.textContent = isListeningKey ? 'Press key… (Esc)' : formatKeyCode(b.key);
        keyBtn.classList.toggle('listening', isListeningKey);
        keyBtn.classList.toggle('unbound', !isListeningKey && b.key === null);
        keyBtn.setAttribute('aria-pressed', String(isListeningKey));
      }
      if (keyClear) {
        keyClear.disabled = b.key === null;
      }

      if (gpBtn) {
        gpBtn.textContent = isListeningGp
          ? 'Press button… (Esc)'
          : formatGamepadButton(b.gamepadButton);
        gpBtn.classList.toggle('listening', isListeningGp);
        gpBtn.classList.toggle('unbound', !isListeningGp && b.gamepadButton === null);
        gpBtn.setAttribute('aria-pressed', String(isListeningGp));
      }
      if (gpClear) {
        gpClear.disabled = b.gamepadButton === null;
      }
    }
  }

  private buildList(): void {
    this.listEl.textContent = '';
    this.keyBtns.clear();
    this.keyClearBtns.clear();
    this.gpBtns.clear();
    this.gpClearBtns.clear();

    for (const cat of CATEGORY_HEADINGS) {
      const group = document.createElement('div');
      group.className = 'controls-group';

      const heading = document.createElement('div');
      heading.className = 'controls-group-head';
      const titleSpan = document.createElement('span');
      titleSpan.textContent = cat.title;
      const colKey = document.createElement('span');
      colKey.className = 'controls-col-label';
      colKey.textContent = 'Keyboard';
      const colGp = document.createElement('span');
      colGp.className = 'controls-col-label';
      colGp.textContent = 'Controller';
      heading.append(titleSpan, colKey, colGp);
      group.appendChild(heading);

      const items = ACTION_METADATA.filter((m) => m.category === cat.id);
      for (const meta of items) {
        const row = document.createElement('div');
        row.className = 'controls-row';
        row.dataset.actionId = meta.id;

        const info = document.createElement('div');
        info.className = 'controls-action-info';
        const label = document.createElement('strong');
        label.textContent = meta.label;
        const desc = document.createElement('span');
        desc.textContent = meta.description;
        info.append(label, desc);

        // Keyboard slot
        const keySlot = document.createElement('div');
        keySlot.className = 'controls-bind-slot';
        const keyBtn = document.createElement('button');
        keyBtn.type = 'button';
        keyBtn.className = 'bind-capture-btn';
        keyBtn.dataset.bindSlot = 'key';
        keyBtn.dataset.bindAction = meta.id;
        keyBtn.setAttribute('aria-label', `Keyboard binding for ${meta.label}`);
        keyBtn.addEventListener('click', () => this.startListeningKey(meta.id), {
          signal: this.abort.signal,
        });
        const keyClear = document.createElement('button');
        keyClear.type = 'button';
        keyClear.className = 'bind-clear-btn';
        keyClear.textContent = '✕';
        keyClear.title = `Unbind keyboard key for ${meta.label}`;
        keyClear.setAttribute('aria-label', `Clear keyboard binding for ${meta.label}`);
        keyClear.addEventListener('click', () => this.applyBinding(meta.id, 'key', null), {
          signal: this.abort.signal,
        });
        keySlot.append(keyBtn, keyClear);

        // Gamepad slot
        const gpSlot = document.createElement('div');
        gpSlot.className = 'controls-bind-slot';
        const gpBtn = document.createElement('button');
        gpBtn.type = 'button';
        gpBtn.className = 'bind-capture-btn';
        gpBtn.dataset.bindSlot = 'gamepadButton';
        gpBtn.dataset.bindAction = meta.id;
        gpBtn.setAttribute('aria-label', `Controller button binding for ${meta.label}`);
        gpBtn.addEventListener('click', () => this.startListeningGamepad(meta.id), {
          signal: this.abort.signal,
        });
        const gpClear = document.createElement('button');
        gpClear.type = 'button';
        gpClear.className = 'bind-clear-btn';
        gpClear.textContent = '✕';
        gpClear.title = `Unbind controller button for ${meta.label}`;
        gpClear.setAttribute('aria-label', `Clear controller binding for ${meta.label}`);
        gpClear.addEventListener('click', () => this.applyBinding(meta.id, 'gamepadButton', null), {
          signal: this.abort.signal,
        });
        gpSlot.append(gpBtn, gpClear);

        this.keyBtns.set(meta.id, keyBtn);
        this.keyClearBtns.set(meta.id, keyClear);
        this.gpBtns.set(meta.id, gpBtn);
        this.gpClearBtns.set(meta.id, gpClear);

        row.append(info, keySlot, gpSlot);
        group.appendChild(row);
      }

      this.listEl.appendChild(group);
    }
  }

  private startListeningKey(actionId: BindableActionId): void {
    if (this.listening?.kind === 'key' && this.listening.actionId === actionId) {
      this.cancelListening();
      return;
    }
    this.listening = { kind: 'key', actionId };
    this.clearBanner();
    this.render();
  }

  private startListeningGamepad(actionId: BindableActionId): void {
    if (this.listening?.kind === 'gamepad' && this.listening.actionId === actionId) {
      this.cancelListening();
      return;
    }
    const activePad = this.getActiveGamepad();
    const baseline: boolean[] = [];
    if (activePad) {
      for (let i = 0; i < activePad.buttons.length; i++) {
        const b = activePad.buttons[i];
        baseline[i] = Boolean(b && (b.pressed || b.value > 0.5));
      }
    }
    this.listening = { kind: 'gamepad', actionId, baseline };
    this.clearBanner();
    this.render();
  }

  private cancelListening(): void {
    if (!this.listening) return;
    this.listening = null;
    this.render();
  }

  private applyBinding(
    actionId: BindableActionId,
    slot: 'key' | 'gamepadButton',
    value: string | number | null,
  ): void {
    this.listening = null;
    const { clearedActionId } = this.callbacks.onReassign(actionId, slot, value);
    this.render();

    const targetLabel = ACTION_METADATA_BY_ID.get(actionId)?.label ?? actionId;
    const formatted =
      slot === 'key'
        ? formatKeyCode(value as string | null)
        : formatGamepadButton(value as number | null);

    if (value === null) {
      this.showBanner(`Cleared ${slot === 'key' ? 'keyboard' : 'controller'} bind for ${targetLabel}.`, 'info');
    } else if (clearedActionId) {
      const prevLabel = ACTION_METADATA_BY_ID.get(clearedActionId)?.label ?? clearedActionId;
      this.showBanner(
        `Bound ${formatted} to ${targetLabel} (reassigned from ${prevLabel}).`,
        'warn',
      );
    } else if (this.syncUsername) {
      this.showBanner(`Bound ${formatted} to ${targetLabel} · Syncing to @${this.syncUsername}`, 'success');
    } else {
      this.showBanner(`Bound ${formatted} to ${targetLabel}.`, 'success');
    }
  }

  private showBanner(msg: string, kind: 'info' | 'success' | 'warn'): void {
    this.bannerEl.textContent = msg;
    this.bannerEl.className = `controls-status-banner is-${kind}`;
    if (this.bannerTimer !== null) {
      clearTimeout(this.bannerTimer);
    }
    this.bannerTimer = setTimeout(() => {
      this.clearBanner();
    }, 4200);
  }

  private clearBanner(): void {
    if (this.bannerTimer !== null) {
      clearTimeout(this.bannerTimer);
      this.bannerTimer = null;
    }
    this.bannerEl.textContent = '';
    this.bannerEl.className = 'controls-status-banner hidden';
  }

  private getActiveGamepad(): Gamepad | null {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return null;
    }
    for (const pad of navigator.getGamepads()) {
      if (pad && pad.connected) return pad;
    }
    return null;
  }

  private startPolling(): void {
    if (this.pollRafId !== null) return;
    const tick = () => {
      if (!this.open) {
        this.pollRafId = null;
        return;
      }
      this.pollGamepad();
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

  private pollGamepad(): void {
    const pad = this.getActiveGamepad();
    if (!pad) {
      this.gpStatusEl.textContent =
        'No controller detected — press a button on your gamepad';
      this.gpStatusEl.className = 'gp-status disconnected';
      return;
    }

    this.gpStatusEl.textContent = `Controller connected: ${pad.id}`;
    this.gpStatusEl.className = 'gp-status connected';

    if (this.listening?.kind === 'gamepad') {
      const { actionId, baseline } = this.listening;
      for (let i = 0; i < pad.buttons.length; i++) {
        const b = pad.buttons[i];
        const pressed = Boolean(b && (b.pressed || b.value > 0.5));
        const wasPressed = baseline[i] ?? false;
        if (pressed && !wasPressed) {
          this.applyBinding(actionId, 'gamepadButton', i);
          return;
        }
        baseline[i] = pressed;
      }
    }
  }

  private wireEvents(): void {
    const { signal } = this.abort;

    this.closeBtnEl.addEventListener('click', () => this.setOpen(false), { signal });
    this.doneBtnEl.addEventListener('click', () => this.setOpen(false), { signal });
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
        if (this.open && !this.listening) {
          trapFocusInContainer(this.cardEl, e);
        }
      },
      { signal },
    );

    // Capture-phase key listener when actively capturing a keyboard binding
    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.open || !this.listening) return;
        e.preventDefault();
        e.stopPropagation();

        if (e.code === 'Escape') {
          this.cancelListening();
          this.showBanner('Binding cancelled.', 'info');
          return;
        }

        if (this.listening.kind === 'key') {
          if (!isValidKeyCode(e.code)) {
            this.showBanner(`Key "${e.code}" cannot be bound.`, 'warn');
            this.cancelListening();
            return;
          }
          this.applyBinding(this.listening.actionId, 'key', e.code);
        }
      },
      { signal, capture: true },
    );

    this.resetBtnEl.addEventListener(
      'click',
      () => {
        this.cancelListening();
        this.callbacks.onResetDefaults();
        this.render();
        this.showBanner(
          this.syncUsername
            ? `Reset all bindings to defaults · Syncing to @${this.syncUsername}`
            : 'Reset all bindings to defaults.',
          'success',
        );
      },
      { signal },
    );
  }

  public dispose(): void {
    this.stopPolling();
    this.clearBanner();
    this.abort.abort();
  }
}
