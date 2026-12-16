import { Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { AuthService, aiAnalyticsAccess, dailyReportAccess } from '../../../auth.service';
import { CompanyUiState } from '../company-ui-state';

/** The Reports area's tabs, shared by every report page. Tabs show only to
 * those who can open them. */
@Component({
  selector: 'app-reports-tabs',
  imports: [RouterLink, RouterLinkActive],
  template: `<nav class="rp-tabs" [attr.aria-label]="ar() ? 'تبويبات التقارير' : 'Report tabs'">
    @for (t of tabs(); track t.path) {
      <a
        class="rp-tab"
        [routerLink]="'/company/' + t.path"
        routerLinkActive="on"
        [routerLinkActiveOptions]="{ exact: true }"
        ariaCurrentWhenActive="page"
        >{{ ar() ? t.ar : t.en }}</a
      >
    }
  </nav>`,
  styles: `
    .rp-tabs {
      display: flex;
      gap: 4px;
      border-bottom: 1px solid #e2e2dc;
      overflow-x: auto;
      margin-bottom: 4px;
    }
    .rp-tab {
      display: inline-flex;
      align-items: center;
      min-height: 42px;
      padding: 0 14px;
      border-bottom: 2px solid transparent;
      color: #6e6e73;
      font-size: 14px;
      font-weight: 500;
      text-decoration: none;
      white-space: nowrap;
    }
    .rp-tab:hover {
      color: #111113;
    }
    .rp-tab.on {
      color: #111113;
      font-weight: 600;
      border-bottom-color: #111113;
    }
  `,
})
export class ReportsTabs {
  private readonly auth = inject(AuthService);
  private readonly ui = inject(CompanyUiState);
  readonly ar = computed(() => this.ui.lang() === 'ar');
  readonly tabs = computed(() => {
    const u = this.auth.user();
    const reports = dailyReportAccess(u);
    return [
      reports && { path: 'reports/daily', en: 'Daily activity', ar: 'النشاط اليومي' },
      reports && { path: 'reports', en: 'Sales & pipeline', ar: 'المبيعات والصفقات' },
      reports && { path: 'reports/cold-calls', en: 'Cold calls', ar: 'الكولد كولز' },
      reports && { path: 'reports/team', en: 'Team performance', ar: 'أداء الفريق' },
      aiAnalyticsAccess(u) && {
        path: 'ai-analytics',
        en: 'AI analytics',
        ar: 'تحليلات الذكاء الاصطناعي',
      },
    ].filter((t): t is { path: string; en: string; ar: string } => !!t);
  });
}
