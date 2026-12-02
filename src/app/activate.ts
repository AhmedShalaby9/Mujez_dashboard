import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from './auth.service';
import { isStrongPassword, PasswordRules } from './password-rules';
@Component({
  selector: 'app-activate',
  imports: [FormsModule, RouterLink, PasswordRules],
  template: `<main>
    <section>
      @if (reset) {
        <h1>Choose a new password<br /><small>اختر كلمة مرور جديدة</small></h1>
        <p>
          Your admin sent you this link to reset your password. It expires after 24 hours and works
          once.<br />أرسل لك المسؤول هذا الرابط لإعادة تعيين كلمة المرور. يعمل مرة واحدة خلال ٢٤
          ساعة.
        </p>
      } @else {
        <h1>
          Activate your {{ team ? 'team' : company ? 'company admin' : 'Mujez administrator' }}
          account
        </h1>
        <p>Choose your password. This link expires after 24 hours and works once.</p>
      }
      @if (error()) {
        <p role="alert">{{ error() }}</p>
      }
      @if (done()) {
        <p role="status">
          {{
            reset
              ? 'Password changed. Sign in with your new password. · تم تغيير كلمة المرور.'
              : 'Account activated.'
          }}
        </p>
        <a routerLink="/">Sign in · تسجيل الدخول</a>
      } @else {
        <form (ngSubmit)="activate()">
          <label
            >New password · كلمة المرور الجديدة<input
              type="password"
              autocomplete="new-password"
              name="password"
              [(ngModel)]="password"
              maxlength="256"
              required /></label
          ><label
            >Confirm password · تأكيد كلمة المرور<input
              type="password"
              autocomplete="new-password"
              name="confirm"
              [(ngModel)]="confirm"
              maxlength="256"
              required
          /></label>
          <app-password-rules [password]="password()" [confirm]="confirm()" />
          <button [disabled]="saving() || !token">
            {{ reset ? 'Save new password · حفظ كلمة المرور' : 'Activate account' }}
          </button>
        </form>
      }
    </section>
  </main>`,
  styleUrls: ['./auth-form.scss'],
})
export class Activate {
  private readonly api = inject(AuthService);
  readonly password = signal('');
  readonly confirm = signal('');
  readonly error = signal('');
  readonly done = signal(false);
  readonly saving = signal(false);
  readonly reset = location.pathname === '/reset-password/team';
  readonly company = location.pathname === '/activate/company';
  readonly team = location.pathname === '/activate/team';
  readonly token = new URLSearchParams(location.hash.slice(1)).get('token') ?? '';
  constructor() {
    // Keep the one-time token out of history once it is read.
    history.replaceState(
      null,
      '',
      this.reset
        ? '/reset-password/team'
        : this.team
          ? '/activate/team'
          : this.company
            ? '/activate/company'
            : '/activate',
    );
  }
  async activate() {
    if (!isStrongPassword(this.password())) {
      this.error.set(
        'The password does not meet all the rules below. · كلمة المرور لا تستوفي كل الشروط.',
      );
      return;
    }
    if (this.password() !== this.confirm()) {
      this.error.set('Passwords do not match. · كلمتا المرور غير متطابقتين.');
      return;
    }
    if (this.saving()) return;
    this.error.set('');
    this.saving.set(true);
    try {
      await this.api.request(
        this.reset
          ? '/api/v1/team/reset-password'
          : this.team
            ? '/api/v1/team/activate'
            : this.company
              ? '/api/v1/auth/activate'
              : '/admin/api/v1/auth/activate',
        {
          token: this.token,
          password: this.password(),
        },
      );
      this.password.set('');
      this.confirm.set('');
      this.done.set(true);
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
}
