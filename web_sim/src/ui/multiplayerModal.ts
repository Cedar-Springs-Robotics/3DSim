import type { PreferredSide } from '../core/multiplayerClient';
import { normalizeServerHttpUrl, saveCustomServerUrl } from '../core/serverConfig';
import type {
  MultiplayerClientStateSnapshot,
  MultiplayerRoomSummary,
  MultiplayerSeatRole,
  SessionMode,
} from '../core/types';
import { trapFocusInContainer } from './focusTrap';

export interface MultiplayerModalCallbacks {
  getSessionMode: () => SessionMode;
  getMultiplayerState: () => MultiplayerClientStateSnapshot;
  getServerHttpBaseUrl: () => string;
  isServerEnabled: () => boolean;
  isAuthEnabled: () => boolean;
  onSelectSessionMode: (mode: SessionMode) => void;
  onConnectServer: (customBaseUrl?: string, guestName?: string) => Promise<void>;
  onRefreshRooms: () => void;
  onCreateRoom: (name: string, side: PreferredSide) => void;
  onJoinRoom: (code: string, side: PreferredSide) => void;
  onSwitchSide: (side: MultiplayerSeatRole) => void;
  onLeaveRoom: () => void;
  onStartMatch: () => void;
  onStartTeleop: () => void;
  onResetMatch: () => void;
  onToast: (message: string) => void;
}

export class MultiplayerModal {
  private backdropEl: HTMLElement;
  private cardEl: HTMLElement;
  private closeBtnEl: HTMLButtonElement;
  private modeBtns: HTMLButtonElement[];
  private serverBannerEl: HTMLElement;
  private serverStatusTextEl: HTMLElement;
  private customServerWrapEl: HTMLElement;
  private customServerInputEl: HTMLInputElement;
  private guestNameWrapEl: HTMLElement;
  private guestNameInputEl: HTMLInputElement;
  private connectBtnEl: HTMLButtonElement;
  private errorEl: HTMLElement;

  // Lobby view (when not in room)
  private lobbyViewEl: HTMLElement;
  private createRoomNameEl: HTMLInputElement;
  private createRoomSideEl: HTMLSelectElement;
  private createRoomBtnEl: HTMLButtonElement;
  private joinCodeInputEl: HTMLInputElement;
  private joinSideSelectEl: HTMLSelectElement;
  private joinRoomBtnEl: HTMLButtonElement;
  private refreshRoomsBtnEl: HTMLButtonElement;
  private roomsListEl: HTMLElement;
  private roomsEmptyEl: HTMLElement;

  // In-room view
  private roomViewEl: HTMLElement;
  private roomTitleEl: HTMLElement;
  private roomCodeEl: HTMLElement;
  private copyInviteBtnEl: HTMLButtonElement;
  private leaveRoomBtnEl: HTMLButtonElement;
  private blueCountEl: HTMLElement;
  private redCountEl: HTMLElement;
  private blueSlotsEl: HTMLElement;
  private redSlotsEl: HTMLElement;
  private joinBlueBtnEl: HTMLButtonElement;
  private joinRedBtnEl: HTMLButtonElement;
  private spectateBtnEl: HTMLButtonElement;
  private spectatorsListEl: HTMLElement;
  private mpStartMatchBtnEl: HTMLButtonElement;
  private mpStartTeleopBtnEl: HTMLButtonElement;
  private mpResetMatchBtnEl: HTMLButtonElement;

  private callbacks: MultiplayerModalCallbacks;
  private visible = false;
  private rooms: MultiplayerRoomSummary[] = [];
  private connecting = false;
  private abort = new AbortController();

  constructor(callbacks: MultiplayerModalCallbacks) {
    this.callbacks = callbacks;

    this.backdropEl = document.getElementById('mp-modal-backdrop')!;
    this.cardEl = this.backdropEl.querySelector('.mp-modal') as HTMLElement;
    this.closeBtnEl = document.getElementById('btn-mp-close') as HTMLButtonElement;
    this.modeBtns = Array.from(
      this.backdropEl.querySelectorAll<HTMLButtonElement>('[data-mp-session-mode]'),
    );
    this.serverBannerEl = document.getElementById('mp-server-banner')!;
    this.serverStatusTextEl = document.getElementById('mp-server-status')!;
    this.customServerWrapEl = document.getElementById('mp-custom-server-wrap')!;
    this.customServerInputEl = document.getElementById('mp-custom-server-url') as HTMLInputElement;
    this.guestNameWrapEl = document.getElementById('mp-guest-name-wrap')!;
    this.guestNameInputEl = document.getElementById('mp-guest-name') as HTMLInputElement;
    this.connectBtnEl = document.getElementById('btn-mp-connect') as HTMLButtonElement;
    this.errorEl = document.getElementById('mp-error')!;

    this.lobbyViewEl = document.getElementById('mp-lobby-view')!;
    this.createRoomNameEl = document.getElementById('mp-create-name') as HTMLInputElement;
    this.createRoomSideEl = document.getElementById('mp-create-side') as HTMLSelectElement;
    this.createRoomBtnEl = document.getElementById('btn-mp-create-room') as HTMLButtonElement;
    this.joinCodeInputEl = document.getElementById('mp-join-code') as HTMLInputElement;
    this.joinSideSelectEl = document.getElementById('mp-join-side') as HTMLSelectElement;
    this.joinRoomBtnEl = document.getElementById('btn-mp-join-room') as HTMLButtonElement;
    this.refreshRoomsBtnEl = document.getElementById('btn-mp-refresh-rooms') as HTMLButtonElement;
    this.roomsListEl = document.getElementById('mp-rooms-list')!;
    this.roomsEmptyEl = document.getElementById('mp-rooms-empty')!;

    this.roomViewEl = document.getElementById('mp-room-view')!;
    this.roomTitleEl = document.getElementById('mp-room-title')!;
    this.roomCodeEl = document.getElementById('mp-room-code')!;
    this.copyInviteBtnEl = document.getElementById('btn-mp-copy-invite') as HTMLButtonElement;
    this.leaveRoomBtnEl = document.getElementById('btn-mp-leave-room') as HTMLButtonElement;
    this.blueCountEl = document.getElementById('mp-blue-count')!;
    this.redCountEl = document.getElementById('mp-red-count')!;
    this.blueSlotsEl = document.getElementById('mp-blue-slots')!;
    this.redSlotsEl = document.getElementById('mp-red-slots')!;
    this.joinBlueBtnEl = document.getElementById('btn-mp-join-blue') as HTMLButtonElement;
    this.joinRedBtnEl = document.getElementById('btn-mp-join-red') as HTMLButtonElement;
    this.spectateBtnEl = document.getElementById('btn-mp-spectate') as HTMLButtonElement;
    this.spectatorsListEl = document.getElementById('mp-spectators-list')!;
    this.mpStartMatchBtnEl = document.getElementById('btn-mp-start-match') as HTMLButtonElement;
    this.mpStartTeleopBtnEl = document.getElementById('btn-mp-start-teleop') as HTMLButtonElement;
    this.mpResetMatchBtnEl = document.getElementById('btn-mp-reset-match') as HTMLButtonElement;

    this.wireEvents();
  }

  private wireEvents(): void {
    const sig = { signal: this.abort.signal };

    this.closeBtnEl.addEventListener('click', () => this.close(), sig);
    this.backdropEl.addEventListener(
      'click',
      (e) => {
        if (e.target === this.backdropEl) this.close();
      },
      sig,
    );
    this.backdropEl.addEventListener(
      'keydown',
      (e) => {
        if (!this.visible) return;
        trapFocusInContainer(this.cardEl, e);
      },
      sig,
    );

    for (const btn of this.modeBtns) {
      btn.addEventListener(
        'click',
        () => {
          const mode = btn.dataset.mpSessionMode as SessionMode;
          if (!mode) return;
          this.clearError();
          this.callbacks.onSelectSessionMode(mode);
          this.render();
          if (mode === 'solo' || mode === 'nt4') {
            this.close();
          }
        },
        sig,
      );
    }

    this.connectBtnEl.addEventListener('click', () => void this.handleConnectClick(), sig);

    const bindEnterToClick = (input: HTMLInputElement, btn: HTMLButtonElement) => {
      input.addEventListener(
        'keydown',
        (e) => {
          if (e.key === 'Enter' && !btn.disabled) {
            e.preventDefault();
            btn.click();
          }
        },
        sig,
      );
    };
    bindEnterToClick(this.customServerInputEl, this.connectBtnEl);
    bindEnterToClick(this.guestNameInputEl, this.connectBtnEl);
    bindEnterToClick(this.createRoomNameEl, this.createRoomBtnEl);
    bindEnterToClick(this.joinCodeInputEl, this.joinRoomBtnEl);

    this.createRoomBtnEl.addEventListener(
      'click',
      () => {
        this.clearError();
        const name = this.createRoomNameEl.value.trim();
        const side = (this.createRoomSideEl.value || 'blue') as PreferredSide;
        this.callbacks.onCreateRoom(name, side);
      },
      sig,
    );

    this.joinRoomBtnEl.addEventListener(
      'click',
      () => {
        this.clearError();
        const code = this.joinCodeInputEl.value.trim().toUpperCase();
        if (!code) {
          this.setError('Enter a 6-character room code or click Join on a live room below.');
          return;
        }
        const side = (this.joinSideSelectEl.value || 'auto') as PreferredSide;
        this.callbacks.onJoinRoom(code, side);
      },
      sig,
    );

    this.refreshRoomsBtnEl.addEventListener('click', () => this.callbacks.onRefreshRooms(), sig);

    this.copyInviteBtnEl.addEventListener(
      'click',
      () => {
        const code = this.callbacks.getMultiplayerState().roomCode;
        if (!code) return;
        const url = new URL(window.location.href);
        url.searchParams.set('room', code);
        url.searchParams.delete('nt');
        void navigator.clipboard?.writeText(url.toString());
        this.callbacks.onToast(`INVITE LINK COPIED (${code})`);
      },
      sig,
    );

    this.leaveRoomBtnEl.addEventListener('click', () => this.callbacks.onLeaveRoom(), sig);
    this.joinBlueBtnEl.addEventListener('click', () => this.callbacks.onSwitchSide('blue'), sig);
    this.joinRedBtnEl.addEventListener('click', () => this.callbacks.onSwitchSide('red'), sig);
    this.spectateBtnEl.addEventListener('click', () => this.callbacks.onSwitchSide('spectator'), sig);

    this.mpStartMatchBtnEl.addEventListener(
      'click',
      () => {
        this.callbacks.onStartMatch();
        this.close();
      },
      sig,
    );
    this.mpStartTeleopBtnEl.addEventListener(
      'click',
      () => {
        this.callbacks.onStartTeleop();
        this.close();
      },
      sig,
    );
    this.mpResetMatchBtnEl.addEventListener('click', () => this.callbacks.onResetMatch(), sig);
  }

  public isOpen(): boolean {
    return this.visible;
  }

  public open(prefillRoomCode?: string): void {
    this.visible = true;
    this.backdropEl.classList.remove('hidden');
    if (prefillRoomCode) {
      this.joinCodeInputEl.value = prefillRoomCode.toUpperCase();
    }
    this.customServerInputEl.value = this.callbacks.getServerHttpBaseUrl();
    this.clearError();
    this.render();
    requestAnimationFrame(() => this.closeBtnEl.focus());
  }

  public close(): void {
    if (!this.visible) return;
    this.visible = false;
    this.backdropEl.classList.add('hidden');
  }

  public setRooms(rooms: MultiplayerRoomSummary[]): void {
    this.rooms = rooms;
    if (this.visible) {
      this.renderRoomsList();
    }
  }

  public setError(message: string): void {
    this.errorEl.textContent = message;
    this.errorEl.classList.remove('hidden');
  }

  public clearError(): void {
    this.errorEl.textContent = '';
    this.errorEl.classList.add('hidden');
  }

  private async handleConnectClick(): Promise<void> {
    if (this.connecting) return;
    this.clearError();

    let customUrl = this.callbacks.getServerHttpBaseUrl();
    if (!this.callbacks.isServerEnabled() || !window.__FRC_SIM_SERVER__?.enabled) {
      const entered = this.customServerInputEl.value.trim();
      if (entered) {
        const normalized = normalizeServerHttpUrl(entered);
        if (!normalized) {
          this.setError('Enter a valid http:// or https:// server URL.');
          return;
        }
        customUrl = saveCustomServerUrl(normalized);
      } else if (!this.callbacks.isServerEnabled()) {
        this.setError(
          'Standalone GitHub Pages mode runs Private Solo Sessions locally. To play 3v3 Multiplayer, enter a hosted sim_server URL above.',
        );
        return;
      }
    }

    this.connecting = true;
    this.connectBtnEl.disabled = true;
    this.connectBtnEl.textContent = 'Connecting…';
    try {
      await this.callbacks.onConnectServer(customUrl, this.guestNameInputEl.value.trim());
    } catch (err) {
      this.setError(err instanceof Error ? err.message : 'Failed to connect to multiplayer server.');
    } finally {
      this.connecting = false;
      this.connectBtnEl.disabled = false;
      this.render();
    }
  }

  public render(): void {
    const mode = this.callbacks.getSessionMode();
    const mp = this.callbacks.getMultiplayerState();
    const hasSameOrigin = Boolean(window.__FRC_SIM_SERVER__?.enabled);
    const showCustomUrl = !hasSameOrigin;
    const showGuestName = !this.callbacks.isAuthEnabled();

    for (const btn of this.modeBtns) {
      btn.classList.toggle('active', btn.dataset.mpSessionMode === mode);
    }

    this.customServerWrapEl.classList.toggle('hidden', !showCustomUrl || mp.connected);
    this.guestNameWrapEl.classList.toggle('hidden', !showGuestName || mp.connected);

    if (mp.connected) {
      this.serverBannerEl.classList.add('connected');
      this.serverStatusTextEl.textContent = mp.inRoom
        ? `Connected · Room ${mp.roomCode} (${mp.blueCount}B vs ${mp.redCount}R)`
        : 'Connected to Multiplayer Server · Create or Join a 3v3 Room';
      this.connectBtnEl.textContent = 'Connected';
      this.connectBtnEl.disabled = true;
    } else {
      this.serverBannerEl.classList.remove('connected');
      this.serverStatusTextEl.textContent = hasSameOrigin
        ? 'Connect to browse or create 3v3 Multiplayer rooms'
        : 'Connect to a hosted sim_server for 3v3 Multiplayer (Solo works 100% offline!)';
      this.connectBtnEl.textContent = this.connecting ? 'Connecting…' : 'Connect to Lobby';
      this.connectBtnEl.disabled = this.connecting;
    }

    const actionsEnabled = mp.connected;
    this.createRoomBtnEl.disabled = !actionsEnabled;
    this.joinRoomBtnEl.disabled = !actionsEnabled;
    this.refreshRoomsBtnEl.disabled = !actionsEnabled;

    this.lobbyViewEl.classList.toggle('hidden', mp.inRoom);
    this.roomViewEl.classList.toggle('hidden', !mp.inRoom);

    if (mp.inRoom) {
      this.renderActiveRoom(mp);
    } else {
      this.renderRoomsList();
    }
  }

  private renderRoomsList(): void {
    this.roomsListEl.innerHTML = '';
    this.roomsEmptyEl.classList.toggle('hidden', this.rooms.length > 0);
    const connected = this.callbacks.getMultiplayerState().connected;

    for (const room of this.rooms) {
      const card = document.createElement('div');
      card.className = 'mp-room-item';

      const info = document.createElement('div');
      info.className = 'mp-room-item-info';
      const head = document.createElement('div');
      head.className = 'mp-room-item-head';
      const codeEl = document.createElement('code');
      codeEl.textContent = room.code;
      const nameEl = document.createElement('strong');
      nameEl.textContent = room.name;
      const phaseEl = document.createElement('span');
      phaseEl.className = `phase-badge ${room.phase.toLowerCase()}`;
      phaseEl.textContent = room.phase;
      head.append(codeEl, nameEl, phaseEl);

      const meta = document.createElement('div');
      meta.className = 'mp-room-item-meta';
      meta.textContent = `Blue ${room.blueCount}/${room.maxPerSide} · Red ${room.redCount}/${room.maxPerSide} · Spec ${room.spectatorCount} · Host: ${room.hostName}`;
      info.append(head, meta);

      const joinBtn = document.createElement('button');
      joinBtn.type = 'button';
      joinBtn.className = 'small-btn accent-subtle';
      const full = room.blueCount >= room.maxPerSide && room.redCount >= room.maxPerSide;
      joinBtn.textContent = full ? 'Spectate' : 'Join';
      joinBtn.disabled = !connected;
      joinBtn.addEventListener('click', () => {
        this.clearError();
        this.callbacks.onJoinRoom(room.code, full ? 'spectator' : 'auto');
      });

      card.append(info, joinBtn);
      this.roomsListEl.appendChild(card);
    }
  }

  private renderActiveRoom(mp: MultiplayerClientStateSnapshot): void {
    this.roomTitleEl.textContent = mp.roomName || 'FRC Multiplayer Room';
    this.roomCodeEl.textContent = mp.roomCode || '------';
    this.blueCountEl.textContent = `${mp.blueCount}/${mp.maxPerSide}`;
    this.redCountEl.textContent = `${mp.redCount}/${mp.maxPerSide}`;

    const renderAllianceSlots = (container: HTMLElement, alliance: 'blue' | 'red') => {
      container.innerHTML = '';
      const prefix = alliance === 'blue' ? 'B' : 'R';
      for (const slot of [1, 2, 3] as const) {
        const player = mp.players.find((p) => p.role === alliance && p.slot === slot);
        const row = document.createElement('div');
        row.className = `mp-slot-row ${player ? 'occupied' : 'empty'} ${
          player && player.id === mp.yourId ? 'is-me' : ''
        }`;

        const tag = document.createElement('span');
        tag.className = `mp-slot-tag ${alliance}`;
        tag.textContent = `${prefix}${slot}`;

        const name = document.createElement('span');
        name.className = 'mp-slot-name';
        if (player) {
          name.textContent = `${player.displayName}${player.id === mp.yourId ? ' (You)' : ''}${
            player.isHost ? ' ★' : ''
          }`;
        } else {
          name.textContent = 'Open Bot Slot';
        }

        const extra = document.createElement('span');
        extra.className = 'mp-slot-extra';
        if (player?.hasGamePiece) {
          extra.textContent = '● NOTE';
        }

        row.append(tag, name, extra);
        container.appendChild(row);
      }
    };

    renderAllianceSlots(this.blueSlotsEl, 'blue');
    renderAllianceSlots(this.redSlotsEl, 'red');

    const blueFull = mp.blueCount >= mp.maxPerSide && mp.yourRole !== 'blue';
    const redFull = mp.redCount >= mp.maxPerSide && mp.yourRole !== 'red';

    this.joinBlueBtnEl.disabled = mp.yourRole === 'blue' || blueFull;
    this.joinBlueBtnEl.textContent =
      mp.yourRole === 'blue' ? `On Blue (B${mp.yourSlot})` : blueFull ? 'Blue Full (3/3)' : 'Join Blue';

    this.joinRedBtnEl.disabled = mp.yourRole === 'red' || redFull;
    this.joinRedBtnEl.textContent =
      mp.yourRole === 'red' ? `On Red (R${mp.yourSlot})` : redFull ? 'Red Full (3/3)' : 'Join Red';

    this.spectateBtnEl.disabled = mp.yourRole === 'spectator';
    this.spectateBtnEl.textContent = mp.yourRole === 'spectator' ? 'Spectating' : 'Spectate';

    const specs = mp.players.filter((p) => p.role === 'spectator');
    this.spectatorsListEl.textContent =
      specs.length > 0
        ? `Spectators (${specs.length}): ${specs.map((s) => s.displayName).join(', ')}`
        : 'Spectators: none';
  }

  public dispose(): void {
    this.abort.abort();
  }
}
