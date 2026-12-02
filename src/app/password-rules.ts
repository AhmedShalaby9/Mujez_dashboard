import { Component, computed, input } from '@angular/core';

/** The same rules the server enforces when a password is chosen. */
export const PASSWORD_RULES = [
  {
    key: 'length',
    en: 'At least 12 characters',
    ar: '١٢ حرفًا على الأقل',
    test: (p: string) => p.length >= 12,
  },
  {
    key: 'upper',
    en: 'An upper-case letter (A–Z)',
    ar: 'حرف كبير (A–Z)',
    test: (p: string) => /\p{Lu}/u.test(p),
  },
  {
    key: 'lower',
    en: 'A lower-case letter (a–z)',
    ar: 'حرف صغير (a–z)',
    test: (p: string) => /\p{Ll}/u.test(p),
  },
  { key: 'number', en: 'A number (0–9)', ar: 'رقم (0–9)', test: (p: string) => /\p{Nd}/u.test(p) },
  {
    key: 'symbol',
    en: 'A symbol (e.g. ! @ # -)',
    ar: 'رمز (مثل ! @ # -)',
    test: (p: string) => /[^\p{L}\p{Nd}\s]/u.test(p),
  },
] as const;

export const isStrongPassword = (p: string) =>
  p.length <= 256 && PASSWORD_RULES.every((r) => r.test(p));

/** Live checklist under a new-password field, plus the confirmation match. */
@Component({
  selector: 'app-password-rules',
  template: `<ul aria-live="polite">
      @for (r of checks(); track r.key) {
        <li [class.ok]="r.ok">
          <span aria-hidden="true">{{ r.ok ? '✓' : '○' }}</span
          >{{ r.en }} · {{ r.ar }}
        </li>
      }
    </ul>
    @if (mismatch()) {
      <p class="mismatch" role="alert">Passwords do not match · كلمتا المرور غير متطابقتين</p>
    }`,
  styles: `
    :host {
      display: block;
    }
    ul {
      display: grid;
      gap: 3px;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    li {
      display: flex;
      gap: 8px;
      align-items: baseline;
      color: var(--ink-muted);
      font-size: 12px;
    }
    li span {
      width: 12px;
      text-align: center;
    }
    li.ok {
      color: var(--success-text);
    }
    .mismatch {
      margin: 8px 0 0;
      padding: 8px 10px;
      border-radius: 9px;
      font-size: 12px;
      color: var(--danger-text);
      background: var(--danger-bg);
    }
  `,
})
export class PasswordRules {
  readonly password = input('');
  readonly confirm = input('');
  readonly checks = computed(() =>
    PASSWORD_RULES.map((r) => ({ key: r.key, en: r.en, ar: r.ar, ok: r.test(this.password()) })),
  );
  readonly mismatch = computed(() => !!this.confirm() && this.confirm() !== this.password());
}
