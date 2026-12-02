import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from './auth.service';
import { isStrongPassword, PasswordRules } from './password-rules';
@Component({
  selector: 'app-change-password',
  imports: [FormsModule, PasswordRules],
  template: `<main>
    <section>
      <p>Mujez · موچز</p>
      <h1>Choose your password<br /><small>اختر كلمة المرور الجديدة</small></h1>
      <p>
        Your account uses a temporary password. Change it before entering your company workspace.<br />يجب
        تغيير كلمة المرور المؤقتة قبل الدخول إلى مساحة عمل الشركة.
      </p>
      <form (ngSubmit)="save()">
        <label
          >Current temporary password · كلمة المرور المؤقتة<input
            type="password"
            name="current"
            [(ngModel)]="current"
            autocomplete="current-password"
            required
            maxlength="256" /></label
        ><label
          >New password · كلمة المرور الجديدة<input
            type="password"
            name="next"
            [(ngModel)]="next"
            autocomplete="new-password"
            required
            minlength="12"
            maxlength="256" /></label
        ><label
          >Confirm new password · تأكيد كلمة المرور<input
            type="password"
            name="confirm"
            [(ngModel)]="confirm"
            autocomplete="new-password"
            required
            minlength="12"
            maxlength="256"
        /></label>
        <app-password-rules [password]="next" [confirm]="confirm" />
        @if (error()) {
          <p role="alert">{{ error() }}</p>
        }
        <button [disabled]="busy()">
          {{ busy() ? 'Saving… · جار الحفظ…' : 'Save and continue · حفظ ومتابعة' }}
        </button>
      </form>
      <button class="quiet" (click)="logout()" [disabled]="busy()">Sign out · تسجيل الخروج</button>
    </section>
  </main>`,
  styleUrls: ['./auth-form.scss'],
})
export class ChangePassword {
  readonly auth = inject(AuthService);
  readonly router = inject(Router);
  current = '';
  next = '';
  confirm = '';
  readonly error = signal('');
  readonly busy = signal(false);
  async save() {
    if (this.busy()) return;
    this.error.set('');
    const problem = !isStrongPassword(this.next)
      ? 'The new password does not meet all the rules below. كلمة المرور الجديدة لا تستوفي كل الشروط.'
      : this.next !== this.confirm
        ? 'Passwords do not match. كلمتا المرور غير متطابقتين.'
        : this.next === this.current
          ? 'Choose a password different from the temporary one. اختر كلمة مرور مختلفة عن المؤقتة.'
          : '';
    if (problem) {
      this.error.set(problem);
      return;
    }
    this.busy.set(true);
    try {
      await this.auth.request('/api/v1/auth/change-password', {
        currentPassword: this.current,
        newPassword: this.next,
      });
      this.current = this.next = this.confirm = '';
      if (!(await this.auth.restore())) throw Error('Please sign in again.');
      await this.router.navigateByUrl(this.auth.homePath());
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.busy.set(false);
    }
  }
  async logout() {
    await this.auth.logout();
    await this.router.navigateByUrl('/');
  }
}
