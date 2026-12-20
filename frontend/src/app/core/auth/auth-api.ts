import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { LoginRequest, TokenResponse, UserProfile } from './interfaces';

@Injectable({ providedIn: 'root' })
export class AuthApi {
  private readonly http = inject(HttpClient);

  login(credentials: LoginRequest): Promise<TokenResponse> {
    return firstValueFrom(this.http.post<TokenResponse>('/api/auth/login', credentials));
  }

  refresh(): Promise<TokenResponse> {
    return firstValueFrom(this.http.post<TokenResponse>('/api/auth/refresh', null));
  }

  logout(): Promise<void> {
    return firstValueFrom(this.http.post<void>('/api/auth/logout', null));
  }

  getProfile(accessToken: string): Promise<UserProfile> {
    return firstValueFrom(
      this.http.get<UserProfile>('/api/users/me', {
        headers: { Authorization: `Bearer ${accessToken}` },
      }),
    );
  }
}
