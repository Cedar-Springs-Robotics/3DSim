import {
  ApiRequestError,
  verifyStaticPasscode,
  type AuthClient,
} from '../core/authClient';
import type { AuthUserSnapshot } from '../core/types';
import { trapFocusInContainer } from './focusTrap';

export interface AuthModalCallbacks {
  onAuthenticated: (user: AuthUserSnapshot | null) => void;
}

export class AuthModal {
  private backdropEl: HTMLElement;
  private cardEl: HTMLElement;
  private titleEl: HTMLElement;
  private subEl: HTMLElement;
  private formEl: HTMLFormElement;
  private usernameWrapEl: HTMLElement;
  private usernameInputEl: HTMLInputElement;
  private displayNameWrapEl: HTMLElement;
  private displayNameInputEl: HTMLInputElement;
  private passwordLabelEl: HTMLElement;
  private passwordInputEl: HTMLInputElement;
  private confirmWrapEl: HTMLElement;
  private confirmInputEl: HTMLInputElement;
  private errorEl: HTMLElement;
  private submitBtnEl: HTMLButtonElement;
  private submitSpinnerEl: HTMLElement;
  private submitTextEl: HTMLElement;

  private authClient: AuthClient;
  private callbacks: AuthModalCallbacks;
  private mode: 'login' | 'setup' | 'static-passcode' = 'login';
  private staticHash: string | null = null;
  private visible = false;
  private busy = false;
  private abort = new AbortController();

  constructor(authClient: AuthClient, callbacks: AuthModalCallbacks) {
    this.authClient = authClient;
    this.callbacks = callbacks;

    this.backdropEl = document.getElementById('auth-modal-backdrop')!;
    this.cardEl = this.backdropEl.querySelector('.auth-modal') as HTMLElement;
    this.titleEl = document.getElementById('auth-modal-title')!;
    this.subEl = document.getElementById('auth-modal-sub')!;
    this.formEl = document.getElementById('auth-form') as HTMLFormElement;
    this.usernameWrapEl = document.getElementById('auth-username-wrap')!;
    this.usernameInputEl = document.getElementById('auth-username') as HTMLInputElement;
    this.displayNameWrapEl = document.getElementById('auth-displayname-wrap')!;
    this.displayNameInputEl = document.getElementById('auth-displayname') as HTMLInputElement;
    this.passwordLabelEl = document.getElementById('auth-password-label')!;
    this.passwordInputEl = document.getElementById('auth-password') as HTMLInputElement;
    this.confirmWrapEl = document.getElementById('auth-confirm-wrap')!;
    this.confirmInputEl = document.getElementById('auth-confirm-password') as HTMLInputElement;
    this.errorEl = document.getElementById('auth-error')!;
    this.submitBtnEl = document.getElementById('btn-auth-submit') as HTMLButtonElement;
    this.submitSpinnerEl = document.getElementById('auth-submit-spinner')!;
    this.submitTextEl = document.getElementById('auth-submit-text')!;

    this.formEl.addEventListener(
      'submit',
      (e) => {
        e.preventDefault();
        void this.handleSubmit();
      },
      { signal: this.abort.signal },
    );

    this.backdropEl.addEventListener(
      'keydown',
      (e) => {
        if (!this.visible) return;
        trapFocusInContainer(this.cardEl, e);
      },
      { signal: this.abort.signal },
    );
  }

  public isOpen(): boolean {
    return this.visible;
  }

  public openLogin(prefillUsername = '', errorMessage?: string): void {
    this.mode = 'login';
    this.staticHash = null;
    this.titleEl.textContent = 'Sign In — FRC 3D Simulator';
    this.subEl.textContent = 'Enter your team credentials for private Solo practice or 3v3 Multiplayer.';
    this.usernameWrapEl.classList.remove('hidden');
    this.displayNameWrapEl.classList.add('hidden');
    this.confirmWrapEl.classList.add('hidden');
    this.passwordLabelEl.textContent = 'Password';
    this.passwordInputEl.autocomplete = 'current-password';
    this.submitTextEl.textContent = 'Sign In';
    this.usernameInputEl.value = prefillUsername;
    this.passwordInputEl.value = '';
    this.confirmInputEl.value = '';
    if (errorMessage) {
      this.setError(errorMessage);
    } else {
      this.clearError();
    }
    this.show();
    requestAnimationFrame(() => {
      if (prefillUsername) this.passwordInputEl.focus();
      else this.usernameInputEl.focus();
    });
  }

  public openSetup(): void {
    this.mode = 'setup';
    this.staticHash = null;
    this.titleEl.textContent = 'First-Time Admin Setup';
    this.subEl.textContent =
      'Create the initial administrator account. Afterward you can add team players from the Admin page.';
    this.usernameWrapEl.classList.remove('hidden');
    this.displayNameWrapEl.classList.remove('hidden');
    this.confirmWrapEl.classList.remove('hidden');
    this.passwordLabelEl.textContent = 'Admin Password (min 6 chars)';
    this.passwordInputEl.autocomplete = 'new-password';
    this.submitTextEl.textContent = 'Create Admin Account';
    this.usernameInputEl.value = 'admin';
    this.displayNameInputEl.value = 'Admin';
    this.passwordInputEl.value = '';
    this.confirmInputEl.value = '';
    this.clearError();
    this.show();
    requestAnimationFrame(() => this.passwordInputEl.focus());
  }

  public openStaticPasscode(expectedSha256: string): void {
    this.mode = 'static-passcode';
    this.staticHash = expectedSha256;
    this.titleEl.textContent = 'Team Access Passcode';
    this.subEl.textContent = 'Enter your team passcode to unlock the FRC MAXSwerve 3D Simulator.';
    this.usernameWrapEl.classList.add('hidden');
    this.displayNameWrapEl.classList.add('hidden');
    this.confirmWrapEl.classList.add('hidden');
    this.passwordLabelEl.textContent = 'Access Passcode';
    this.passwordInputEl.autocomplete = 'current-password';
    this.submitTextEl.textContent = 'Unlock Simulator';
    this.passwordInputEl.value = '';
    this.clearError();
    this.show();
    requestAnimationFrame(() => this.passwordInputEl.focus());
  }

  public close(): void {
    this.visible = false;
    this.backdropEl.classList.add('hidden');
  }

  private show(): void {
    this.visible = true;
    this.backdropEl.classList.remove('hidden');
  }

  private setBusy(busy: boolean): void {
    this.busy = busy;
    this.submitBtnEl.disabled = busy;
    this.submitSpinnerEl.classList.toggle('hidden', !busy);
  }

  private setError(message: string): void {
    this.errorEl.textContent = message;
    this.errorEl.classList.remove('hidden');
  }

  private clearError(): void {
    this.errorEl.textContent = '';
    this.errorEl.classList.add('hidden');
  }

  private async handleSubmit(): Promise<void> {
    if (this.busy) return;
    this.clearError();

    const username = this.usernameInputEl.value.trim();
    const displayName = this.displayNameInputEl.value.trim();
    const password = this.passwordInputEl.value;
    const confirm = this.confirmInputEl.value;

    if (this.mode === 'static-passcode') {
      if (!password) {
        this.setError('Enter the access passcode.');
        return;
      }
      this.setBusy(true);
      try {
        const ok = await verifyStaticPasscode(password, this.staticHash || '');
        if (!ok) {
          this.setError('Incorrect passcode. Please try again.');
          this.passwordInputEl.select();
          return;
        }
        this.close();
        this.callbacks.onAuthenticated(null);
      } finally {
        this.setBusy(false);
      }
      return;
    }

    if (!username || !password) {
      this.setError('Enter both username and password.');
      return;
    }

    if (this.mode === 'setup') {
      if (password.length < 6) {
        this.setError('Password must be at least 6 characters.');
        return;
      }
      if (password !== confirm) {
        this.setError('Passwords do not match.');
        return;
      }
    }

    this.setBusy(true);
    try {
      const user =
        this.mode === 'setup'
          ? await this.authClient.setupInitialAdmin(username, password, displayName || username)
          : await this.authClient.login(username, password);
      this.passwordInputEl.value = '';
      this.confirmInputEl.value = '';
      this.close();
      this.callbacks.onAuthenticated(user);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        if (err.code === 'SETUP_REQUIRED') {
          this.openSetup();
          this.setError(err.message);
          return;
        }
        this.setError(err.message);
      } else {
        this.setError('Could not reach authentication server. Check network and retry.');
      }
    } finally {
      this.setBusy(false);
    }
  }

  public dispose(): void {
    this.abort.abort();
  }
}
