import { HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable, type OnDestroy } from '@angular/core';
import { Subject } from 'rxjs';
import { AuthApi } from './auth-api';
import type { LoginRequest, Session, UserProfile } from './interfaces';
import { getLoginErrorMessage } from './utils';

@Injectable({ providedIn: 'root' })
export class Auth implements OnDestroy {
  private readonly api = inject(AuthApi);
  private readonly channel =
    typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('kidsbridge-auth');
  private readonly sessionChanged = new Subject<void>();
  readonly sessionChanged$ = this.sessionChanged.asObservable();

  // При смене пользователя старые запросы сохраняют ссылку только на прежний сеанс.
  private session: Session = {};

  constructor() {
    this.channel?.addEventListener('message', (event: MessageEvent<unknown>) => {
      if (event.data === 'logout' || event.data === 'login') {
        this.session = {};
        this.sessionChanged.next();
      }
    });
  }

  ngOnDestroy(): void {
    this.channel?.close();
  }

  async login(credentials: LoginRequest): Promise<string | null> {
    try {
      const { accessToken } = await this.api.login(credentials);
      this.session = { accessToken };
      this.channel?.postMessage('login');
      return null;
    } catch (error) {
      return getLoginErrorMessage(error);
    }
  }

  async logout(): Promise<void> {
    await this.api.logout();
    this.session = {};
    this.channel?.postMessage('logout');
  }

  async restoreSession(): Promise<boolean> {
    const session = this.session;
    try {
      const token = await this.getToken(session);
      return session === this.session && token !== null;
    } catch {
      return false;
    }
  }

  async getProfile(): Promise<UserProfile | null> {
    const session = this.session;
    for (let attempt = 0; attempt < 2 && session === this.session; attempt++) {
      const token = await this.getToken(session);
      if (session !== this.session || !token) {
        return null;
      }

      try {
        const profile = await this.api.getProfile(token);
        return session === this.session ? profile : null;
      } catch (error) {
        if (!(error instanceof HttpErrorResponse) || error.status !== 401) {
          throw error;
        }
        if (session.accessToken === token) {
          delete session.accessToken;
        }
      }
    }
    return null;
  }

  private getToken(session: Session): Promise<string | null> {
    if (session.accessToken) {
      return Promise.resolve(session.accessToken);
    }
    session.refreshRequest ??= this.refresh(session).finally(() => {
      delete session.refreshRequest;
    });
    return session.refreshRequest;
  }

  private async refresh(session: Session, canRetry = true): Promise<string | null> {
    try {
      const { accessToken } = await this.requestRefresh();
      session.accessToken = accessToken;
      return accessToken;
    } catch (error) {
      if (!(error instanceof HttpErrorResponse)) {
        throw error;
      }
      if (error.status === 401) {
        return null;
      }
      if (error.status === 409 && canRetry && session === this.session) {
        return this.refresh(session, false);
      }
      throw error;
    }
  }

  private requestRefresh() {
    if (typeof navigator === 'undefined' || !('locks' in navigator)) {
      return this.api.refresh();
    }
    return navigator.locks.request('kidsbridge-auth', () => this.api.refresh());
  }
}
