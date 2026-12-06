import { PlatformConfig } from '../../platform-config.service';
import { Router } from '@angular/router';
import { AuthService } from '../../auth.service';
import { Component, computed, inject, signal, effect } from '@angular/core';

type Lang = 'en' | 'ar';
type View = 'signin' | 'forgot';

interface Copy {
  brand: string;
  platformPortal: string;
  kicker: string;
  headline: string;
  sub: string;
  points: string[];
  title: string;
  titleSub: string;
  email: string;
  password: string;
  forgot: string;
  remember: string;
  signIn: string;
  signingIn: string;
  show: string;
  hide: string;
  notice: string;
  fTitle: string;
  forgotSub: string;
  fBtn: string;
  fVerify: string;
  fNewPassword: string;
  fConfirmPassword: string;
  fComplete: string;
  fInvalidCode: string;
  fPasswordMismatch: string;
  fSent: string;
  back: string;
  foot: string;
  otherLang: string;
  emailErr: string;
  passErr: string;
}

const COPY: Record<Lang, Copy> = {
  en: {
    brand: 'Mujez',
    platformPortal: 'Mujez Portal',
    kicker: 'Your workspace',
    headline: 'Your company and platform workspaces, in one place.',
    sub: 'Sign in to access the workspace assigned to your account.',
    points: [
      'A dedicated workspace for your company',
      'Role-based access with full audit history',
      'Access based on your account and company',
    ],
    title: 'Sign in',
    titleSub:
      'Sign in with your company or platform account. Your role determines the pages you can access.',
    email: 'Email',
    password: 'Password',
    forgot: 'Forgot password?',
    remember: 'Remember me on this device',
    signIn: 'Sign in',
    signingIn: 'Signing in…',
    show: 'Show',
    hide: 'Hide',
    notice:
      'Activated accounts for company staff, company admins and Mujez administrators can sign in here.',
    fTitle: 'Reset your password',
    forgotSub: "Enter your email and we'll send a verification code.",
    fBtn: 'Send verification code', fSent: 'Check your inbox for the 6-digit verification code.', fVerify: 'Verification code', fNewPassword: 'New password', fConfirmPassword: 'Confirm new password', fComplete: 'Reset password', fInvalidCode: 'The code is invalid or expired.', fPasswordMismatch: 'Passwords do not match.',
    back: 'Back to sign in',
    foot: 'Need access? Contact your company admin or Mujez administrator.',
    otherLang: 'العربية',
    emailErr: 'Enter a valid email address.',
    passErr: 'Password is required.',
  },
  ar: {
    brand: 'موچز',
    platformPortal: 'بوابة موچز',
    kicker: 'مساحة عملك',
    headline: 'مساحة عمل شركتك ومنصة موچز في مكان واحد.',
    sub: 'سجّل الدخول للوصول إلى مساحة العمل المخصصة لحسابك.',
    points: [
      'مساحة عمل مستقلة لشركتك',
      'صلاحيات وصول حسب الدور مع سجل تدقيق كامل',
      'وصول حسب حسابك وشركتك',
    ],
    title: 'تسجيل الدخول',
    titleSub: 'سجّل الدخول بحساب شركتك أو حساب المنصة. يحدد دورك الصفحات المتاحة لك.',
    email: 'البريد الإلكتروني',
    password: 'كلمة المرور',
    forgot: 'نسيت كلمة المرور؟',
    remember: 'تذكرني على هذا الجهاز',
    signIn: 'تسجيل الدخول',
    signingIn: 'جارٍ تسجيل الدخول…',
    show: 'عرض',
    hide: 'إخفاء',
    notice: 'يمكن لموظفي الشركات وملاكها ومشرفي موچز تسجيل الدخول هنا بعد تفعيل حساباتهم.',
    fTitle: 'إعادة تعيين كلمة المرور',
    forgotSub: 'أدخل بريدك الإلكتروني وسنرسل لك كود تحقق.',
    fBtn: 'إرسال كود التحقق', fSent: 'تحقق من بريدك الإلكتروني للحصول على كود التحقق المكون من ٦ أرقام.', fVerify: 'كود التحقق', fNewPassword: 'كلمة المرور الجديدة', fConfirmPassword: 'تأكيد كلمة المرور الجديدة', fComplete: 'تغيير كلمة المرور', fInvalidCode: 'الكود غير صحيح أو منتهي الصلاحية.', fPasswordMismatch: 'كلمتا المرور غير متطابقتين.',
    back: 'الرجوع لتسجيل الدخول',
    foot: 'تحتاج حسابًا؟ تواصل مع مالك شركتك أو مشرف موچز.',
    otherLang: 'English',
    emailErr: 'أدخل بريدًا إلكترونيًا صالحًا.',
    passErr: 'كلمة المرور مطلوبة.',
  },
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

@Component({
  selector: 'app-login',
  templateUrl: './login.html',
  styleUrl: './login.scss',
})
export class Login {
  readonly config = inject(PlatformConfig);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private chosenLang = false;
  readonly lang = signal<Lang>('en');
  constructor() {
    effect(() => {
      const l = this.config.branding().defaultLang;
      if (!this.chosenLang) this.lang.set(l === 'ar' ? 'ar' : 'en');
    });
  }
  readonly dir = computed(() => (this.lang() === 'ar' ? 'rtl' : 'ltr'));
  readonly L = computed(() => COPY[this.lang()]);

  readonly view = signal<View>('signin');

  readonly email = signal('');
  readonly password = signal('');
  readonly showPassword = signal(false);
  readonly remember = signal(false);
  readonly loading = signal(false);

  readonly emailTouched = signal(false);
  readonly passwordTouched = signal(false);
  readonly formError = signal('');

  readonly forgotEmail = signal('');
  readonly forgotTouched = signal(false);
  readonly forgotSent = signal(false);
  readonly forgotOtp = signal('');
  readonly forgotPassword = signal('');
  readonly forgotConfirm = signal('');
  readonly forgotLoading = signal(false);

  readonly emailInvalid = computed(
    () => this.emailTouched() && !EMAIL_RE.test(this.email().trim()),
  );
  readonly passwordInvalid = computed(() => this.passwordTouched() && this.password().length === 0);
  readonly forgotEmailInvalid = computed(
    () => this.forgotTouched() && !EMAIL_RE.test(this.forgotEmail().trim()),
  );

  toggleLang(): void {
    this.chosenLang = true;
    this.lang.set(this.lang() === 'en' ? 'ar' : 'en');
  }

  toggleShowPassword(): void {
    this.showPassword.set(!this.showPassword());
  }

  toggleRemember(): void {
    this.remember.set(!this.remember());
  }

  setEmail(value: string): void {
    this.email.set(value);
    this.formError.set('');
  }

  setPassword(value: string): void {
    this.password.set(value);
    this.formError.set('');
  }

  openForgot(): void {
    this.forgotEmail.set(this.email());
    this.forgotSent.set(false);
    this.forgotTouched.set(false);
    this.formError.set('');
    this.view.set('forgot');
  }

  closeForgot(): void {
    this.view.set('signin');
  }

  async submit(): Promise<void> {
    if (this.loading()) return;
    this.emailTouched.set(true);
    this.passwordTouched.set(true);
    if (this.emailInvalid() || this.passwordInvalid()) {
      this.formError.set(this.L().emailErr);
      return;
    }

    this.loading.set(true);
    this.formError.set('');
    try {
      await this.auth.login(this.email().trim(), this.password(), this.remember());
      this.password.set('');
      await this.router.navigateByUrl(this.auth.homePath());
    } catch (error) {
      this.formError.set(
        (error as Error).message === 'Company access unavailable'
          ? this.lang() === 'ar'
            ? 'مساحة عمل الشركة غير متاحة. تواصل مع دعم موچز.'
            : 'Your company workspace is unavailable. Contact Mujez support.'
          : this.lang() === 'ar'
            ? 'تعذر تسجيل الدخول. تحقق من البيانات وحاول مجددًا.'
            : 'Unable to sign in. Check your credentials and try again.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  async sendReset(): Promise<void> {
    this.forgotTouched.set(true);
    if (this.forgotEmailInvalid()) {
      return;
    }

    this.forgotLoading.set(true); this.formError.set('');
    try { await this.auth.request('/api/v1/auth/forgot-password', { email: this.forgotEmail().trim() }); this.forgotSent.set(true); }
    catch { this.formError.set(this.lang() === 'ar' ? 'تعذر إرسال الكود. حاول مجددًا.' : 'Unable to send the code. Try again.'); }
    finally { this.forgotLoading.set(false); }
  }

  async completeReset(): Promise<void> {
    if (this.forgotOtp().trim().length !== 6) { this.formError.set(this.L().fInvalidCode); return; }
    if (!this.forgotPassword() || this.forgotPassword() !== this.forgotConfirm()) { this.formError.set(this.L().fPasswordMismatch); return; }
    this.forgotLoading.set(true); this.formError.set('');
    try { await this.auth.request('/api/v1/auth/forgot-password/complete', { email: this.forgotEmail().trim(), otp: this.forgotOtp().trim(), newPassword: this.forgotPassword() }); this.view.set('signin'); this.email.set(this.forgotEmail()); this.password.set(''); this.forgotSent.set(false); }
    catch { this.formError.set(this.L().fInvalidCode); }
    finally { this.forgotLoading.set(false); }
  }
}
