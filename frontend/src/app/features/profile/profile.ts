import { Component, DestroyRef, inject, type OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { Auth, type UserProfile } from '../../core';
import { AuthLayout } from '../../layouts';

@Component({
  imports: [AuthLayout, RouterLink],
  templateUrl: './profile.html',
  styleUrl: './profile.css',
})
export class Profile implements OnInit {
  private readonly auth = inject(Auth);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly profile = signal<UserProfile | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  constructor() {
    this.auth.sessionChanged$.pipe(takeUntilDestroyed()).subscribe(() => {
      this.profile.set(null);
      void this.router.navigateByUrl('/login', { replaceUrl: true });
    });
  }

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try {
      const profile = await this.auth.getProfile();
      if (this.destroyRef.destroyed) {
        return;
      }
      if (!profile) {
        await this.router.navigateByUrl('/login', { replaceUrl: true });
        return;
      }
      this.profile.set(profile);
    } catch {
      this.error.set('Не удалось загрузить профиль. Попробуйте ещё раз.');
    } finally {
      this.busy.set(false);
    }
  }

  protected async logout(): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try {
      await this.auth.logout();
      await this.router.navigateByUrl('/login', { replaceUrl: true });
    } catch {
      this.error.set('Не удалось выйти. Попробуйте ещё раз.');
    } finally {
      this.busy.set(false);
    }
  }
}
