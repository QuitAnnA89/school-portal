import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { Auth } from '../../core';
import { AuthLayout } from '../../layouts';

@Component({
  imports: [AuthLayout, ReactiveFormsModule],
  templateUrl: './login.html',
  styleUrl: './login.css',
})
export class Login {
  private readonly auth = inject(Auth);
  private readonly router = inject(Router);
  private readonly identifierInput = viewChild<ElementRef<HTMLInputElement>>('identifierInput');
  private readonly passwordInput = viewChild<ElementRef<HTMLInputElement>>('passwordInput');

  protected readonly form = inject(FormBuilder).nonNullable.group({
    identifier: ['', [Validators.required, Validators.pattern(/\S/)]],
    password: ['', Validators.required],
    rememberMe: false,
  });
  protected readonly submitting = signal(false);
  protected readonly error = signal('');
  protected readonly passwordVisible = signal(false);

  protected async submit(): Promise<void> {
    if (this.submitting()) {
      return;
    }

    if (this.form.invalid) {
      this.error.set('Введите логин или email и пароль.');
      const field = this.form.controls.identifier.invalid
        ? this.identifierInput()
        : this.passwordInput();
      field?.nativeElement.focus();
      return;
    }

    this.error.set('');
    this.submitting.set(true);
    try {
      const { identifier, password, rememberMe } = this.form.getRawValue();
      const error = await this.auth.login({ identifier: identifier.trim(), password, rememberMe });
      if (error) {
        this.error.set(error);
        return;
      }
      this.form.controls.password.reset();
      await this.router.navigateByUrl('/profile', { replaceUrl: true });
    } finally {
      this.submitting.set(false);
    }
  }

  protected togglePassword(): void {
    this.passwordVisible.update((visible) => !visible);
  }

  protected clearError(): void {
    this.error.set('');
  }
}
