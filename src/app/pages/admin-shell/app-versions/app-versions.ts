import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../../auth.service';
import { AdminUiState } from '../admin-ui-state';

export interface AppVersion {
  platform: 'ios' | 'android';
  minBuild: number;
  latestBuild: number;
  updateUrl: string | null;
  version: number;
  updatedAt: string;
}
interface Draft {
  minBuild: number;
  latestBuild: number;
  updateUrl: string;
}

/** Mobile app versions: after each TestFlight / Play build, the admin sets
 * the latest build (older builds are offered the update) and the minimum
 * build (older builds are blocked until they update). */
@Component({
  selector: 'app-app-versions',
  imports: [FormsModule],
  template: `
    <div class="pg">
      <div class="head">
        <div class="head__text">
          <h1>{{ ar() ? 'إصدارات التطبيق' : 'App versions' }}</h1>
          <span>{{
            ar()
              ? 'بعد كل build جديد: ارفع "آخر build" ليظهر تنبيه تحديث، وارفع "أقل build مسموح" لإجبار الأقدم على التحديث.'
              : 'After each new build: raise "Latest build" to offer the update, and raise "Minimum build" to force older builds to update.'
          }}</span>
        </div>
      </div>
      @if (error()) {
        <p class="note note--bad" role="alert">{{ error() }}</p>
      }
      @if (notice()) {
        <p class="note" role="status">{{ notice() }}</p>
      }
      @if (loading()) {
        <p class="av-muted">{{ ar() ? 'جار التحميل…' : 'Loading…' }}</p>
      }
      <div class="av-grid">
        @for (v of rows(); track v.platform) {
          <section class="av-card">
            <header>
              <h2>{{ v.platform === 'ios' ? 'iPhone (iOS)' : 'Android' }}</h2>
              <span class="av-state" [class.on]="v.minBuild > 0">
                {{
                  v.minBuild > 0
                    ? (ar() ? 'إجبار من build ' : 'Forcing below build ') + v.minBuild
                    : ar()
                      ? 'بدون إجبار'
                      : 'Not forcing'
                }}
              </span>
            </header>
            <label class="av-field"
              ><span>{{
                ar() ? 'آخر build (تنبيه اختياري)' : 'Latest build (optional prompt)'
              }}</span
              ><input
                type="number"
                min="0"
                [(ngModel)]="drafts[v.platform].latestBuild"
                [name]="v.platform + '-latest'"
            /></label>
            <label class="av-field"
              ><span>{{ ar() ? 'أقل build مسموح (إجباري)' : 'Minimum build (forced)' }}</span
              ><input
                type="number"
                min="0"
                [(ngModel)]="drafts[v.platform].minBuild"
                [name]="v.platform + '-min'"
            /></label>
            <label class="av-field"
              ><span>{{
                v.platform === 'ios'
                  ? ar()
                    ? 'لينك التحديث (TestFlight أو App Store)'
                    : 'Update link (TestFlight or App Store)'
                  : ar()
                    ? 'لينك التحديث (Google Play)'
                    : 'Update link (Google Play)'
              }}</span
              ><input
                dir="ltr"
                [(ngModel)]="drafts[v.platform].updateUrl"
                [name]="v.platform + '-url'"
                [placeholder]="
                  v.platform === 'ios'
                    ? 'https://testflight.apple.com/join/…'
                    : 'https://play.google.com/store/apps/details?id=…'
                "
            /></label>
            <p class="av-muted">
              {{ summary(v.platform) }}
            </p>
            <div class="av-actions">
              <button
                type="button"
                class="btn btn--dark"
                [disabled]="saving() === v.platform"
                (click)="save(v)"
              >
                {{
                  saving() === v.platform
                    ? ar()
                      ? 'جار الحفظ…'
                      : 'Saving…'
                    : ar()
                      ? 'حفظ'
                      : 'Save'
                }}
              </button>
            </div>
          </section>
        }
      </div>
    </div>
  `,
  styles: `
    .av-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
      gap: 16px;
      margin-top: 16px;
    }
    .av-card {
      background: var(--surface, #fff);
      border: 1px solid var(--border-card, #e2e2dc);
      border-radius: 16px;
      padding: 18px 20px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .av-card header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .av-card h2 {
      margin: 0;
      font-size: 16px;
    }
    .av-state {
      font-size: 12px;
      border-radius: 999px;
      padding: 2px 10px;
      background: #ecece7;
      color: #45454a;
    }
    .av-state.on {
      background: #fdf3dc;
      color: #8a5a14;
    }
    .av-field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-size: 13px;
    }
    .av-field input {
      font: inherit;
      padding: 8px 10px;
      border-radius: 10px;
      border: 1px solid var(--border-card, #e2e2dc);
      min-width: 0;
    }
    .av-muted {
      margin: 0;
      font-size: 12.5px;
      color: var(--ink-muted, #6e6e73);
    }
    .av-actions {
      display: flex;
      justify-content: flex-end;
    }
  `,
})
export class AppVersions {
  private readonly auth = inject(AuthService);
  private readonly ui = inject(AdminUiState);
  readonly ar = computed(() => this.ui.lang() === 'ar');
  readonly rows = signal<AppVersion[]>([]);
  readonly loading = signal(true);
  readonly saving = signal<'' | 'ios' | 'android'>('');
  readonly error = signal('');
  readonly notice = signal('');
  drafts: Record<'ios' | 'android', Draft> = {
    ios: { minBuild: 0, latestBuild: 0, updateUrl: '' },
    android: { minBuild: 0, latestBuild: 0, updateUrl: '' },
  };

  constructor() {
    void this.reload();
  }

  async reload() {
    this.loading.set(true);
    this.error.set('');
    try {
      const rows = (await this.auth.request('/admin/api/v1/app-versions')) as AppVersion[];
      for (const r of rows)
        this.drafts[r.platform] = {
          minBuild: r.minBuild,
          latestBuild: r.latestBuild,
          updateUrl: r.updateUrl ?? '',
        };
      this.rows.set(rows);
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.loading.set(false);
    }
  }

  summary(p: 'ios' | 'android') {
    const d = this.drafts[p];
    const min = Number(d.minBuild) || 0,
      latest = Number(d.latestBuild) || 0;
    if (!min && !latest)
      return this.ar() ? 'كل الإصدارات تشتغل بدون أي تنبيه.' : 'Every build runs with no prompt.';
    const parts: string[] = [];
    if (min)
      parts.push(
        this.ar()
          ? `أي build أقل من ${min} يتقفل لحد ما يحدّث.`
          : `Builds below ${min} are blocked until they update.`,
      );
    if (latest > min)
      parts.push(
        this.ar()
          ? `من ${min || 1} لـ ${latest - 1} يشوفوا تنبيه "إصدار جديد" ويقدروا يكمّلوا.`
          : `Builds ${min || 1}–${latest - 1} see a dismissible "new version" prompt.`,
      );
    return parts.join(' ');
  }

  async save(v: AppVersion) {
    const d = this.drafts[v.platform];
    const minBuild = Math.trunc(Number(d.minBuild) || 0);
    const latestBuild = Math.trunc(Number(d.latestBuild) || 0);
    const updateUrl = d.updateUrl.trim() || null;
    this.error.set('');
    this.notice.set('');
    if (latestBuild < minBuild) {
      this.error.set(
        this.ar()
          ? 'آخر build لازم يكون أكبر من أو يساوي أقل build مسموح.'
          : "Latest build can't be lower than the minimum build.",
      );
      return;
    }
    if (minBuild > 0 && !updateUrl) {
      this.error.set(
        this.ar()
          ? 'حط لينك التحديث قبل ما تجبر الناس تحدّث.'
          : 'Add the update link before forcing an update.',
      );
      return;
    }
    this.saving.set(v.platform);
    try {
      const saved = (await this.auth.request(`/admin/api/v1/app-versions/${v.platform}/update`, {
        minBuild,
        latestBuild,
        updateUrl,
        version: v.version,
      })) as AppVersion;
      this.rows.update((rows) => rows.map((r) => (r.platform === saved.platform ? saved : r)));
      this.notice.set(
        this.ar() ? 'تم الحفظ. التطبيق هيتحقق عند الفتح.' : 'Saved. The app checks on launch.',
      );
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.saving.set('');
    }
  }
}
