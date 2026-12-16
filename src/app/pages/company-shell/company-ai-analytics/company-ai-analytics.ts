import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService, aiChatAvailable } from '../../../auth.service';
import { TeamAiInsights } from '../my-team/ai-insights/team-ai-insights';
import { ReportsTabs } from '../reports/reports-tabs';
import { CompanyUiState } from '../company-ui-state';
@Component({
  selector: 'app-company-ai-analytics',
  imports: [FormsModule, TeamAiInsights, ReportsTabs],
  template: `<div class="pg" [attr.dir]="ar() ? 'rtl' : 'ltr'">
    <app-reports-tabs />
    <app-team-ai-insights scope="company" [days]="days()" (daysChange)="days.set(+$event)" />
    @if (canAsk()) {
      <section class="ask">
        <h2>{{ t('Ask Mujez AI', 'اسأل Mujez AI') }}</h2>
        <form class="ask__row" (submit)="ask($event)">
          <input
            name="q"
            [(ngModel)]="question"
            [placeholder]="
              t(
                'Ask about your team, pipeline or cold calls…',
                'اسأل عن فريقك أو الصفقات أو الكولد كولز…'
              )
            "
            [attr.aria-label]="t('Ask Mujez AI', 'اسأل Mujez AI')"
            maxlength="2000"
          />
          <button type="submit" [disabled]="!question.trim()">{{ t('Ask', 'اسأل') }}</button>
        </form>
        <div class="ask__sugg">
          @for (s of suggestions(); track s) {
            <button type="button" (click)="question = s; ask()">{{ s }}</button>
          }
          <span>{{
            t(
              'Opens Mujez AI with your question ready to send.',
              'بيفتح Mujez AI وسؤالك جاهز تبعته.'
            )
          }}</span>
        </div>
      </section>
    }
  </div>`,
  styles: `
    .ask {
      margin-top: 16px;
      background: #fff;
      border: 1px solid #e7e7e2;
      border-radius: 18px;
      padding: 16px 18px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .ask h2 {
      margin: 0;
      font-size: 15px;
      font-weight: 600;
    }
    .ask__row {
      display: flex;
      gap: 8px;
    }
    .ask__row input {
      flex: 1;
      min-width: 0;
      font: inherit;
      height: 38px;
      padding: 0 12px;
      border-radius: 10px;
      border: 1px solid #d6d6d0;
    }
    .ask__row button {
      min-height: 38px;
      padding: 0 16px;
      border-radius: 10px;
      border: 0;
      background: #111113;
      color: #fff;
      font-weight: 600;
      cursor: pointer;
    }
    .ask__row button:disabled {
      opacity: 0.5;
    }
    .ask__sugg {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
      align-items: center;
    }
    .ask__sugg button {
      min-height: 32px;
      padding: 0 12px;
      border-radius: 10px;
      border: 1px solid #ddefb0;
      background: #eef6da;
      color: #111113;
      font: inherit;
      font-size: 13px;
      cursor: pointer;
    }
    .ask__sugg span {
      font-size: 12px;
      color: #6e6e73;
    }
  `,
  styleUrls: ['../../admin-shell/admin-ui.scss', '../company-ui.scss'],
})
export class CompanyAiAnalytics {
  private readonly auth = inject(AuthService);
  private readonly ui = inject(CompanyUiState);
  private readonly router = inject(Router);
  readonly days = signal(30);
  readonly ar = computed(() => this.ui.lang() === 'ar');
  readonly canAsk = computed(() => aiChatAvailable(this.auth.user()));
  question = '';
  t(en: string, ar: string) {
    return this.ar() ? ar : en;
  }
  readonly suggestions = computed(() => [
    this.t('Who has the most untouched cold calls?', 'مين عنده أكتر كولد كولز لم تُلمس؟'),
    this.t('Which source converts best?', 'أنهي مصدر بيحوّل أحسن؟'),
  ]);
  ask(ev?: Event) {
    ev?.preventDefault();
    const q = this.question.trim();
    if (q) void this.router.navigate(['/company/ai'], { queryParams: { q } });
  }
}
