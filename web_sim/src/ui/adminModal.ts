import { ApiRequestError, type AuthClient } from '../core/authClient';
import type {
  AdminDriverProgress,
  AuthUserSnapshot,
  MultiplayerRoomSummary,
  UserRole,
} from '../core/types';
import { TRAINING_SCENARIOS } from '../training/scenarios';
import { trapFocusInContainer } from './focusTrap';

export interface AdminModalCallbacks {
  onConfirmAction: (title: string, message: string, onAccept: () => void) => void;
  onToast: (message: string) => void;
  onClose?: () => void;
}

export type AdminTab = 'users' | 'progress' | 'rooms' | 'account';

export class AdminModal {
  private backdropEl: HTMLElement;
  private cardEl: HTMLElement;
  private closeBtnEl: HTMLButtonElement;
  private tabBtns: HTMLButtonElement[];
  private panelUsersEl: HTMLElement;
  private panelProgressEl: HTMLElement;
  private panelRoomsEl: HTMLElement;
  private panelAccountEl: HTMLElement;

  // Users tab
  private createFormEl: HTMLFormElement;
  private newUsernameEl: HTMLInputElement;
  private newDisplayNameEl: HTMLInputElement;
  private newPasswordEl: HTMLInputElement;
  private newRoleEl: HTMLSelectElement;
  private createSubmitBtnEl: HTMLButtonElement;
  private userSearchEl: HTMLInputElement;
  private usersLoadingEl: HTMLElement;
  private usersErrorEl: HTMLElement;
  private usersRetryBtnEl: HTMLButtonElement;
  private usersTableBodyEl: HTMLElement;
  private usersEmptyEl: HTMLElement;
  private userActionMsgEl: HTMLElement;
  private resetPwFormEl: HTMLFormElement;
  private resetPwLabelEl: HTMLElement;
  private resetPwInputEl: HTMLInputElement;
  private resetPwSaveBtnEl: HTMLButtonElement;
  private resetPwCancelBtnEl: HTMLButtonElement;
  private resetPwTargetUser: AuthUserSnapshot | null = null;

  // Driver Progress tab
  private progressMetaEl: HTMLElement;
  private progressSearchEl: HTMLInputElement;
  private progressRefreshBtnEl: HTMLButtonElement;
  private progressLoadingEl: HTMLElement;
  private progressErrorEl: HTMLElement;
  private progressRetryBtnEl: HTMLButtonElement;
  private progressTableBodyEl: HTMLElement;
  private progressEmptyEl: HTMLElement;
  private driverProgress: AdminDriverProgress[] = [];

  // Rooms tab
  private roomsMetaEl: HTMLElement;
  private roomsRefreshBtnEl: HTMLButtonElement;
  private roomsListEl: HTMLElement;
  private roomsEmptyEl: HTMLElement;

  // Account tab
  private ownPwFormEl: HTMLFormElement;
  private ownCurrentPwEl: HTMLInputElement;
  private ownNewPwEl: HTMLInputElement;
  private ownConfirmPwEl: HTMLInputElement;
  private ownPwBtnEl: HTMLButtonElement;
  private ownPwMsgEl: HTMLElement;

  private authClient: AuthClient;
  private callbacks: AdminModalCallbacks;
  private visible = false;
  private users: AuthUserSnapshot[] = [];
  private rooms: MultiplayerRoomSummary[] = [];
  private connectedClients = 0;
  private abort = new AbortController();

  constructor(authClient: AuthClient, callbacks: AdminModalCallbacks) {
    this.authClient = authClient;
    this.callbacks = callbacks;

    this.backdropEl = document.getElementById('admin-modal-backdrop')!;
    this.cardEl = this.backdropEl.querySelector('.admin-modal') as HTMLElement;
    this.closeBtnEl = document.getElementById('btn-admin-close') as HTMLButtonElement;
    this.tabBtns = Array.from(
      this.backdropEl.querySelectorAll<HTMLButtonElement>('[data-admin-tab]'),
    );
    this.panelUsersEl = document.getElementById('admin-tab-users')!;
    this.panelProgressEl = document.getElementById('admin-tab-progress')!;
    this.panelRoomsEl = document.getElementById('admin-tab-rooms')!;
    this.panelAccountEl = document.getElementById('admin-tab-account')!;

    this.createFormEl = document.getElementById('admin-create-user-form') as HTMLFormElement;
    this.newUsernameEl = document.getElementById('admin-new-username') as HTMLInputElement;
    this.newDisplayNameEl = document.getElementById('admin-new-displayname') as HTMLInputElement;
    this.newPasswordEl = document.getElementById('admin-new-password') as HTMLInputElement;
    this.newRoleEl = document.getElementById('admin-new-role') as HTMLSelectElement;
    this.createSubmitBtnEl = document.getElementById('btn-admin-create-user') as HTMLButtonElement;
    this.userSearchEl = document.getElementById('admin-user-search') as HTMLInputElement;
    this.usersLoadingEl = document.getElementById('admin-users-loading')!;
    this.usersErrorEl = document.getElementById('admin-users-error')!;
    this.usersRetryBtnEl = document.getElementById('btn-admin-users-retry') as HTMLButtonElement;
    this.usersTableBodyEl = document.getElementById('admin-users-tbody')!;
    this.usersEmptyEl = document.getElementById('admin-users-empty')!;
    this.userActionMsgEl = document.getElementById('admin-user-action-msg')!;
    this.resetPwFormEl = document.getElementById('admin-reset-pw-form') as HTMLFormElement;
    this.resetPwLabelEl = document.getElementById('admin-reset-pw-label')!;
    this.resetPwInputEl = document.getElementById('admin-reset-pw-input') as HTMLInputElement;
    this.resetPwSaveBtnEl = document.getElementById('btn-admin-reset-pw-save') as HTMLButtonElement;
    this.resetPwCancelBtnEl = document.getElementById('btn-admin-reset-pw-cancel') as HTMLButtonElement;

    this.progressMetaEl = document.getElementById('admin-progress-meta')!;
    this.progressSearchEl = document.getElementById('admin-progress-search') as HTMLInputElement;
    this.progressRefreshBtnEl = document.getElementById('btn-admin-progress-refresh') as HTMLButtonElement;
    this.progressLoadingEl = document.getElementById('admin-progress-loading')!;
    this.progressErrorEl = document.getElementById('admin-progress-error')!;
    this.progressRetryBtnEl = document.getElementById('btn-admin-progress-retry') as HTMLButtonElement;
    this.progressTableBodyEl = document.getElementById('admin-progress-tbody')!;
    this.progressEmptyEl = document.getElementById('admin-progress-empty')!;

    this.roomsMetaEl = document.getElementById('admin-rooms-meta')!;
    this.roomsRefreshBtnEl = document.getElementById('btn-admin-rooms-refresh') as HTMLButtonElement;
    this.roomsListEl = document.getElementById('admin-rooms-list')!;
    this.roomsEmptyEl = document.getElementById('admin-rooms-empty')!;

    this.ownPwFormEl = document.getElementById('admin-own-password-form') as HTMLFormElement;
    this.ownCurrentPwEl = document.getElementById('own-pw-current') as HTMLInputElement;
    this.ownNewPwEl = document.getElementById('own-pw-new') as HTMLInputElement;
    this.ownConfirmPwEl = document.getElementById('own-pw-confirm') as HTMLInputElement;
    this.ownPwBtnEl = document.getElementById('btn-own-pw-save') as HTMLButtonElement;
    this.ownPwMsgEl = document.getElementById('own-pw-msg')!;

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

    for (const btn of this.tabBtns) {
      btn.addEventListener(
        'click',
        () => {
          const tab = btn.dataset.adminTab as AdminTab;
          if (tab) this.selectTab(tab);
        },
        sig,
      );
    }

    this.userSearchEl.addEventListener('input', () => this.renderUsersTable(), sig);
    this.usersRetryBtnEl.addEventListener('click', () => void this.loadUsers(), sig);
    this.progressSearchEl.addEventListener('input', () => this.renderProgressTable(), sig);
    this.progressRefreshBtnEl.addEventListener('click', () => void this.loadDriverProgress(), sig);
    this.progressRetryBtnEl.addEventListener('click', () => void this.loadDriverProgress(), sig);
    this.roomsRefreshBtnEl.addEventListener('click', () => void this.loadRooms(), sig);

    this.createFormEl.addEventListener(
      'submit',
      (e) => {
        e.preventDefault();
        void this.handleCreateUser();
      },
      sig,
    );

    this.resetPwFormEl.addEventListener(
      'submit',
      (e) => {
        e.preventDefault();
        void this.submitPasswordReset();
      },
      sig,
    );
    this.resetPwCancelBtnEl.addEventListener('click', () => this.closePasswordResetBar(), sig);

    this.ownPwFormEl.addEventListener(
      'submit',
      (e) => {
        e.preventDefault();
        void this.handleChangeOwnPassword();
      },
      sig,
    );
  }

  public isOpen(): boolean {
    return this.visible;
  }

  public open(initialTab: AdminTab = 'users'): void {
    const user = this.authClient.getUser();
    const isAdmin = user?.role === 'admin';
    this.visible = true;
    this.backdropEl.classList.remove('hidden');

    // Non-admin users can still open the Account tab to change their own password
    for (const btn of this.tabBtns) {
      const tab = btn.dataset.adminTab as AdminTab;
      const adminOnly = tab === 'users' || tab === 'progress' || tab === 'rooms';
      btn.classList.toggle('hidden', adminOnly && !isAdmin);
    }

    this.selectTab(isAdmin ? initialTab : 'account');
    requestAnimationFrame(() => this.closeBtnEl.focus());
  }

  public handleEscape(): void {
    if (this.resetPwTargetUser) {
      this.closePasswordResetBar();
      return;
    }
    this.close();
  }

  public close(): void {
    if (!this.visible) return;
    this.closePasswordResetBar();
    this.visible = false;
    this.backdropEl.classList.add('hidden');
    if (typeof window !== 'undefined' && /\/admin\/?$/.test(window.location.pathname)) {
      const nextPath = window.location.pathname.replace(/\/admin\/?$/, '/') || '/';
      window.history.replaceState({}, '', `${nextPath}${window.location.search}${window.location.hash}`);
    }
    this.callbacks.onClose?.();
  }

  private selectTab(tab: AdminTab): void {
    if (tab !== 'users') {
      this.closePasswordResetBar();
    }
    for (const btn of this.tabBtns) {
      const active = btn.dataset.adminTab === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    }
    this.panelUsersEl.classList.toggle('hidden', tab !== 'users');
    this.panelProgressEl.classList.toggle('hidden', tab !== 'progress');
    this.panelRoomsEl.classList.toggle('hidden', tab !== 'rooms');
    this.panelAccountEl.classList.toggle('hidden', tab !== 'account');

    if (tab === 'users') {
      void this.loadUsers();
    } else if (tab === 'progress') {
      void this.loadDriverProgress();
    } else if (tab === 'rooms') {
      void this.loadRooms();
    }
  }

  private setUserActionMessage(msg: string, isError = false): void {
    if (!msg) {
      this.userActionMsgEl.classList.add('hidden');
      this.userActionMsgEl.textContent = '';
      return;
    }
    this.userActionMsgEl.textContent = msg;
    this.userActionMsgEl.classList.remove('hidden');
    this.userActionMsgEl.classList.toggle('is-error', isError);
    this.userActionMsgEl.classList.toggle('is-success', !isError);
  }

  private async loadUsers(): Promise<void> {
    this.usersLoadingEl.classList.remove('hidden');
    this.usersErrorEl.classList.add('hidden');
    try {
      this.users = await this.authClient.adminListUsers();
      this.renderUsersTable();
    } catch (err) {
      const msg = err instanceof ApiRequestError ? err.message : 'Failed to load users.';
      this.usersErrorEl.querySelector('.admin-error-text')!.textContent = msg;
      this.usersErrorEl.classList.remove('hidden');
    } finally {
      this.usersLoadingEl.classList.add('hidden');
    }
  }

  private renderUsersTable(): void {
    const query = this.userSearchEl.value.trim().toLowerCase();
    const filtered = query
      ? this.users.filter(
          (u) =>
            u.username.toLowerCase().includes(query) ||
            u.displayName.toLowerCase().includes(query) ||
            u.role.toLowerCase().includes(query),
        )
      : this.users;

    this.usersTableBodyEl.innerHTML = '';
    this.usersEmptyEl.classList.toggle('hidden', filtered.length > 0);
    const currentUserId = this.authClient.getUser()?.id;

    for (const user of filtered) {
      const tr = document.createElement('tr');
      const lastLogin = user.lastLoginAt
        ? new Date(user.lastLoginAt).toLocaleString(undefined, {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })
        : 'Never';

      const tdUser = document.createElement('td');
      const strong = document.createElement('strong');
      strong.textContent = user.username;
      const sub = document.createElement('div');
      sub.className = 'admin-cell-sub';
      sub.textContent = user.displayName;
      tdUser.append(strong, sub);

      const tdRole = document.createElement('td');
      const roleBadge = document.createElement('span');
      roleBadge.className = `role-badge ${user.role}`;
      roleBadge.textContent = user.role.toUpperCase();
      tdRole.appendChild(roleBadge);

      const tdStatus = document.createElement('td');
      const statusBadge = document.createElement('span');
      statusBadge.className = `status-badge ${user.enabled ? 'enabled' : 'disabled'}`;
      statusBadge.textContent = user.enabled ? 'ACTIVE' : 'DISABLED';
      tdStatus.appendChild(statusBadge);

      const tdLogin = document.createElement('td');
      tdLogin.className = 'admin-cell-mono';
      tdLogin.textContent = lastLogin;

      const tdActions = document.createElement('td');
      tdActions.className = 'admin-actions-cell';

      const resetPwBtn = document.createElement('button');
      resetPwBtn.type = 'button';
      resetPwBtn.className = 'small-btn';
      resetPwBtn.textContent = 'Reset PW';
      resetPwBtn.addEventListener('click', () => this.openPasswordResetBar(user));

      const roleBtn = document.createElement('button');
      roleBtn.type = 'button';
      roleBtn.className = 'small-btn';
      roleBtn.textContent = user.role === 'admin' ? 'Make Player' : 'Make Admin';
      roleBtn.addEventListener('click', () => void this.toggleRole(user));

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'small-btn';
      toggleBtn.textContent = user.enabled ? 'Disable' : 'Enable';
      toggleBtn.addEventListener('click', () => void this.toggleEnabled(user));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'small-btn danger-subtle';
      delBtn.textContent = 'Delete';
      delBtn.disabled = user.id === currentUserId;
      delBtn.title = user.id === currentUserId ? 'Cannot delete your own account' : 'Delete user';
      delBtn.addEventListener('click', () => this.confirmDeleteUser(user));

      tdActions.append(resetPwBtn, roleBtn, toggleBtn, delBtn);
      tr.append(tdUser, tdRole, tdStatus, tdLogin, tdActions);
      this.usersTableBodyEl.appendChild(tr);
    }
  }

  private async handleCreateUser(): Promise<void> {
    const username = this.newUsernameEl.value.trim();
    const displayName = this.newDisplayNameEl.value.trim() || username;
    const password = this.newPasswordEl.value;
    const role = (this.newRoleEl.value === 'admin' ? 'admin' : 'player') as UserRole;

    this.setUserActionMessage('');
    if (!username || !password) {
      this.setUserActionMessage('Username and password are required.', true);
      return;
    }

    this.createSubmitBtnEl.disabled = true;
    try {
      const created = await this.authClient.adminCreateUser({
        username,
        displayName,
        password,
        role,
      });
      this.newUsernameEl.value = '';
      this.newDisplayNameEl.value = '';
      this.newPasswordEl.value = '';
      this.newRoleEl.value = 'player';
      this.setUserActionMessage(`Created ${created.role} account "${created.username}".`, false);
      this.callbacks.onToast(`USER CREATED: ${created.username}`);
      await this.loadUsers();
    } catch (err) {
      this.setUserActionMessage(
        err instanceof ApiRequestError ? err.message : 'Failed to create user.',
        true,
      );
    } finally {
      this.createSubmitBtnEl.disabled = false;
    }
  }

  private openPasswordResetBar(user: AuthUserSnapshot): void {
    this.resetPwTargetUser = user;
    this.resetPwLabelEl.textContent = `Reset password for @${user.username}`;
    this.resetPwInputEl.value = '';
    this.resetPwFormEl.classList.remove('hidden');
    this.setUserActionMessage('');
    requestAnimationFrame(() => this.resetPwInputEl.focus());
  }

  private closePasswordResetBar(): void {
    this.resetPwTargetUser = null;
    this.resetPwInputEl.value = '';
    this.resetPwFormEl.classList.add('hidden');
  }

  private async submitPasswordReset(): Promise<void> {
    const user = this.resetPwTargetUser;
    if (!user) return;
    const nextPw = this.resetPwInputEl.value;
    if (nextPw.length < 6) {
      this.setUserActionMessage('Password must be at least 6 characters.', true);
      this.resetPwInputEl.focus();
      return;
    }
    this.resetPwSaveBtnEl.disabled = true;
    try {
      await this.authClient.adminUpdateUser(user.id, { password: nextPw });
      this.closePasswordResetBar();
      this.setUserActionMessage(`Password reset for "${user.username}". Active sessions revoked.`, false);
      this.callbacks.onToast(`PASSWORD RESET: ${user.username}`);
    } catch (err) {
      this.setUserActionMessage(
        err instanceof ApiRequestError ? err.message : 'Failed to reset password.',
        true,
      );
    } finally {
      this.resetPwSaveBtnEl.disabled = false;
    }
  }

  private async toggleRole(user: AuthUserSnapshot): Promise<void> {
    const nextRole: UserRole = user.role === 'admin' ? 'player' : 'admin';
    try {
      await this.authClient.adminUpdateUser(user.id, { role: nextRole });
      this.setUserActionMessage(`Updated "${user.username}" to ${nextRole}.`, false);
      await this.loadUsers();
    } catch (err) {
      this.setUserActionMessage(
        err instanceof ApiRequestError ? err.message : 'Failed to update role.',
        true,
      );
    }
  }

  private async toggleEnabled(user: AuthUserSnapshot): Promise<void> {
    try {
      await this.authClient.adminUpdateUser(user.id, { enabled: !user.enabled });
      this.setUserActionMessage(
        `${!user.enabled ? 'Enabled' : 'Disabled'} account "${user.username}".`,
        false,
      );
      await this.loadUsers();
    } catch (err) {
      this.setUserActionMessage(
        err instanceof ApiRequestError ? err.message : 'Failed to update user status.',
        true,
      );
    }
  }

  private confirmDeleteUser(user: AuthUserSnapshot): void {
    this.callbacks.onConfirmAction(
      'Delete User Account?',
      `Permanently remove "${user.username}" (${user.displayName}) and revoke all active sessions?`,
      () => {
        void (async () => {
          try {
            await this.authClient.adminDeleteUser(user.id);
            this.setUserActionMessage(`Deleted account "${user.username}".`, false);
            this.callbacks.onToast(`DELETED USER: ${user.username}`);
            await this.loadUsers();
          } catch (err) {
            this.setUserActionMessage(
              err instanceof ApiRequestError ? err.message : 'Failed to delete user.',
              true,
            );
          }
        })();
      },
    );
  }

  private async loadDriverProgress(): Promise<void> {
    this.progressLoadingEl.classList.remove('hidden');
    this.progressErrorEl.classList.add('hidden');
    this.progressRefreshBtnEl.disabled = true;
    try {
      this.driverProgress = await this.authClient.adminListProgress();
      this.renderProgressTable();
    } catch (err) {
      const msg = err instanceof ApiRequestError ? err.message : 'Failed to load driver progress.';
      this.progressErrorEl.querySelector('.admin-error-text')!.textContent = msg;
      this.progressErrorEl.classList.remove('hidden');
    } finally {
      this.progressLoadingEl.classList.add('hidden');
      this.progressRefreshBtnEl.disabled = false;
    }
  }

  private renderProgressTable(): void {
    const query = this.progressSearchEl.value.trim().toLowerCase();
    const filtered = query
      ? this.driverProgress.filter(
          (d) =>
            d.username.toLowerCase().includes(query) ||
            d.displayName.toLowerCase().includes(query),
        )
      : this.driverProgress;

    const totalMedals = this.driverProgress.reduce((sum, d) => sum + d.medalsTotal, 0);
    const totalGold = this.driverProgress.reduce((sum, d) => sum + d.goldCount, 0);
    this.progressMetaEl.textContent = `${this.driverProgress.length} driver(s) · ${totalMedals} medals earned (${totalGold} gold)`;

    this.progressTableBodyEl.textContent = '';
    this.progressEmptyEl.classList.toggle('hidden', filtered.length > 0);

    for (const driver of filtered) {
      const tr = document.createElement('tr');

      const tdUser = document.createElement('td');
      const strong = document.createElement('strong');
      strong.textContent = driver.displayName || driver.username;
      const sub = document.createElement('div');
      sub.className = 'admin-cell-sub';
      sub.textContent = `@${driver.username}${driver.enabled ? '' : ' · Disabled'}`;
      tdUser.append(strong, sub);

      const tdMedals = document.createElement('td');
      tdMedals.className = 'admin-cell-mono';
      tdMedals.textContent = `${driver.medalsTotal}/${TRAINING_SCENARIOS.length} · 🥇${driver.goldCount} 🥈${driver.silverCount} 🥉${driver.bronzeCount}`;

      tr.append(tdUser, tdMedals);

      for (const scenario of TRAINING_SCENARIOS) {
        const td = document.createElement('td');
        td.className = 'admin-cell-mono';
        const pb = driver.trainingPBs[scenario.id];
        if (pb) {
          const pill = document.createElement('span');
          pill.className = `progress-time-pill medal-${pb.medal}`;
          pill.textContent = `${pb.bestTimeSec.toFixed(2)}s`;
          pill.title = `${scenario.title}: ${pb.bestTimeSec.toFixed(2)}s (${pb.medal.toUpperCase()})`;
          td.appendChild(pill);
        } else {
          const dash = document.createElement('span');
          dash.className = 'progress-dash';
          dash.textContent = '—';
          td.appendChild(dash);
        }
        tr.appendChild(td);
      }

      const tdBinds = document.createElement('td');
      const bindBadge = document.createElement('span');
      bindBadge.className = `status-badge ${driver.hasCustomBindings ? 'enabled' : 'neutral'}`;
      bindBadge.textContent = driver.hasCustomBindings ? 'CUSTOM' : 'DEFAULT';
      tdBinds.appendChild(bindBadge);

      tr.appendChild(tdBinds);
      this.progressTableBodyEl.appendChild(tr);
    }
  }

  private async loadRooms(): Promise<void> {
    this.roomsRefreshBtnEl.disabled = true;
    try {
      const data = await this.authClient.adminListRooms();
      this.rooms = data.rooms;
      this.connectedClients = data.connectedClients;
      this.renderRoomsList();
    } catch (err) {
      this.roomsMetaEl.textContent =
        err instanceof ApiRequestError ? err.message : 'Failed to load live rooms.';
    } finally {
      this.roomsRefreshBtnEl.disabled = false;
    }
  }

  private renderRoomsList(): void {
    this.roomsMetaEl.textContent = `${this.connectedClients} connected player(s) · ${this.rooms.length} active room(s)`;
    this.roomsListEl.innerHTML = '';
    this.roomsEmptyEl.classList.toggle('hidden', this.rooms.length > 0);

    for (const room of this.rooms) {
      const row = document.createElement('div');
      row.className = 'admin-room-row';

      const info = document.createElement('div');
      info.className = 'admin-room-info';
      const title = document.createElement('div');
      title.className = 'admin-room-title';
      title.innerHTML = `<code>${room.code}</code> `;
      const nameSpan = document.createElement('strong');
      nameSpan.textContent = room.name;
      title.appendChild(nameSpan);

      const meta = document.createElement('div');
      meta.className = 'admin-cell-sub';
      meta.textContent = `Blue ${room.blueCount}/${room.maxPerSide} · Red ${room.redCount}/${room.maxPerSide} · Spec ${room.spectatorCount} · ${room.phase} · Host: ${room.hostName}`;
      info.append(title, meta);

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'small-btn danger-subtle';
      closeBtn.textContent = 'Close Room';
      closeBtn.addEventListener('click', () => {
        this.callbacks.onConfirmAction(
          `Close Room ${room.code}?`,
          `Disconnect all players from "${room.name}" and reset the room?`,
          () => {
            void (async () => {
              try {
                await this.authClient.adminCloseRoom(room.code);
                this.callbacks.onToast(`CLOSED ROOM ${room.code}`);
                await this.loadRooms();
              } catch (err) {
                this.callbacks.onToast(
                  err instanceof ApiRequestError ? err.message : 'Could not close room',
                );
              }
            })();
          },
        );
      });

      row.append(info, closeBtn);
      this.roomsListEl.appendChild(row);
    }
  }

  private async handleChangeOwnPassword(): Promise<void> {
    const cur = this.ownCurrentPwEl.value;
    const next = this.ownNewPwEl.value;
    const conf = this.ownConfirmPwEl.value;
    this.ownPwMsgEl.classList.add('hidden');

    if (!cur || !next) {
      this.setOwnPwMsg('Enter both current and new password.', true);
      return;
    }
    if (next.length < 6) {
      this.setOwnPwMsg('New password must be at least 6 characters.', true);
      return;
    }
    if (next !== conf) {
      this.setOwnPwMsg('New passwords do not match.', true);
      return;
    }

    this.ownPwBtnEl.disabled = true;
    try {
      await this.authClient.changeOwnPassword(cur, next);
      this.ownCurrentPwEl.value = '';
      this.ownNewPwEl.value = '';
      this.ownConfirmPwEl.value = '';
      this.setOwnPwMsg('Password updated successfully.', false);
      this.callbacks.onToast('PASSWORD UPDATED');
    } catch (err) {
      this.setOwnPwMsg(
        err instanceof ApiRequestError ? err.message : 'Failed to update password.',
        true,
      );
    } finally {
      this.ownPwBtnEl.disabled = false;
    }
  }

  private setOwnPwMsg(msg: string, isError: boolean): void {
    this.ownPwMsgEl.textContent = msg;
    this.ownPwMsgEl.classList.remove('hidden');
    this.ownPwMsgEl.classList.toggle('is-error', isError);
    this.ownPwMsgEl.classList.toggle('is-success', !isError);
  }

  public dispose(): void {
    this.abort.abort();
  }
}
