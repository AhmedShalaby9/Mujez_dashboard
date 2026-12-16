import { Component, computed, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { CompanyUiState } from '../company-ui-state';
import { ReportsTabs } from './reports-tabs';

/** The Reports frame: the title and tabs stay put; only the tab's content
 * below changes (and loads) when switching tabs. */
@Component({
  selector: 'app-reports-layout',
  imports: [RouterOutlet, ReportsTabs],
  template: `<div class="pg rl" [attr.dir]="ar() ? 'rtl' : 'ltr'">
    <h1>{{ ar() ? 'التقارير' : 'Reports' }}</h1>
    <app-reports-tabs />
    <router-outlet />
  </div>`,
  styles: `
    .rl {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .rl h1 {
      margin: 0;
      font-size: 28px;
      font-weight: 600;
      letter-spacing: -0.02em;
    }
  `,
  styleUrls: ['../company-ui.scss'],
})
export class ReportsLayout {
  private readonly ui = inject(CompanyUiState);
  readonly ar = computed(() => this.ui.lang() === 'ar');
}
