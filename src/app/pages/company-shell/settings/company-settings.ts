import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { SiteMap, type SiteValue } from '../../../shared/site-map';
import { AuthService } from '../../../auth.service';
import { CompanyUiState } from '../company-ui-state';

type LocationMode = 'off' | 'flag' | 'block';
interface AttendanceLocation {
  mode: LocationMode;
  site: (SiteValue & { label: string | null; sourceUrl: string | null }) | null;
}
interface ColdSettings {
  potentialCommentRequired: boolean;
  pullEnabled: boolean;
  pullBatchSize: number;
  version: number;
}

/** Company settings in one place: the cold-call rules (company admin and Sales
 * Admin) and the attendance rules (whoever manages attendance). Each section
 * shows only to people the server lets change it. */
@Component({
  selector: 'app-company-settings',
  imports: [FormsModule, SiteMap],
  templateUrl: './company-settings.html',
  styleUrls: ['../../admin-shell/admin-ui.scss', '../company-ui.scss', './company-settings.scss'],
})
export class CompanySettings {
  readonly auth = inject(AuthService);
  readonly ui = inject(CompanyUiState);

  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly notice = signal('');

  /** Cold calls: null when this person can't change them. */
  readonly cold = signal<ColdSettings | null>(null);
  /** Attendance: null when this person doesn't manage attendance. */
  readonly attendance = signal<{
    checkoutRequired: boolean;
    version: number;
    location?: AttendanceLocation;
  } | null>(null);

  /** The location dialog: a draft site and the link it came from. */
  readonly locationOpen = signal(false);
  readonly locationDraft = signal<
    (SiteValue & { label: string | null; sourceUrl: string | null }) | null
  >(null);
  locationLink = '';

  t(en: string, ar: string) {
    return this.ui.lang() === 'ar' ? ar : en;
  }

  constructor() {
    void this.load();
  }

  async load() {
    this.loading.set(true);
    this.error.set('');
    // Each section loads on its own: no access to one never hides the other.
    const [cold, att] = await Promise.all([
      this.auth.request('/api/v1/cold-calls/options').catch(() => null),
      this.auth.request('/api/v1/attendance/context').catch(() => null),
    ]);
    this.cold.set(cold?.canConfigure && cold.settings ? cold.settings : null);
    if (att?.canManage) {
      try {
        this.attendance.set(await this.auth.request('/api/v1/attendance/settings'));
      } catch (e) {
        this.error.set((e as Error).message);
      }
    }
    this.loading.set(false);
  }

  // ---- cold calls ----
  private async saveCold(patch: Partial<Omit<ColdSettings, 'version'>>, done: string) {
    const now = this.cold();
    if (!now || this.saving()) return;
    if (
      patch.pullBatchSize !== undefined &&
      !(
        Number.isInteger(patch.pullBatchSize) &&
        patch.pullBatchSize >= 1 &&
        patch.pullBatchSize <= 500
      )
    ) {
      this.error.set(this.t('Choose 1 to 500 per pull.', 'اختار من 1 لـ 500 في السحبة.'));
      return;
    }
    this.saving.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      this.cold.set(
        await this.auth.request('/api/v1/cold-calls/settings', {
          requestId: crypto.randomUUID(),
          ...patch,
          version: now.version,
        }),
      );
      this.notice.set(done);
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  setPotentialRequired(on: boolean) {
    return this.saveCold(
      { potentialCommentRequired: on },
      on
        ? this.t(
            'Marking a cold call as Potential now needs a comment.',
            'تحديد المكالمة كمحتمل محتاج تعليق دلوقتي.',
          )
        : this.t('A comment is now optional for Potential.', 'التعليق بقى اختياري للمحتمل.'),
    );
  }
  setPull(on: boolean) {
    return this.saveCold(
      { pullEnabled: on },
      on
        ? this.t(
            'Team members can now pull cold calls from their Team Leader.',
            'أعضاء الفريق يقدروا يسحبوا المكالمات من التيم ليدر دلوقتي.',
          )
        : this.t('Pulling is off.', 'السحب اتقفل.'),
    );
  }
  setPullSize(size: number) {
    return this.saveCold(
      { pullBatchSize: size },
      this.t(`Each pull takes up to ${size}.`, `كل سحبة لحد ${size}.`),
    );
  }

  // ---- attendance: check-out ----
  async setCheckoutRequired(required: boolean) {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      this.attendance.set(
        await this.auth.request('/api/v1/attendance/settings', {
          requestId: crypto.randomUUID(),
          checkoutRequired: required,
        }),
      );
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }

  // ---- attendance: company location ----
  locationSummary(loc: AttendanceLocation | undefined) {
    const site = loc?.site;
    if (!site) return this.t('No location set yet.', 'لم يتم تحديد الموقع بعد.');
    const shape = site.polygon?.length
      ? this.t(
          `Building outline (${site.polygon.length} points)`,
          `حدود المبنى (${site.polygon.length} نقاط)`,
        )
      : this.t(`Circle of ${site.radiusM} m`, `دائرة نصف قطرها ${site.radiusM} م`);
    return (
      (site.label ? site.label + ' · ' : '') +
      shape +
      this.t(` · margin ${site.marginM} m`, ` · هامش ${site.marginM} م`)
    );
  }
  openLocation() {
    const site = this.attendance()?.location?.site ?? null;
    this.locationDraft.set(
      site ? { ...site, polygon: site.polygon ? [...site.polygon] : null } : null,
    );
    this.locationLink = site?.sourceUrl ?? '';
    this.error.set('');
    this.locationOpen.set(true);
  }
  draftChanged(v: SiteValue) {
    const d = this.locationDraft();
    this.locationDraft.set({ ...v, label: d?.label ?? null, sourceUrl: d?.sourceUrl ?? null });
  }
  draftNumber(field: 'radiusM' | 'marginM', value: number) {
    const d = this.locationDraft();
    if (d) this.locationDraft.set({ ...d, [field]: Math.round(Number(value) || 0) });
  }
  /** Reads a Google Maps link (full or short) into the pin. */
  async readLink() {
    const url = this.locationLink.trim();
    if (!url || this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      const r = await this.auth.request('/api/v1/attendance/location/resolve', { url });
      const d = this.locationDraft();
      this.locationDraft.set({
        lat: r.lat,
        lng: r.lng,
        polygon: null,
        radiusM: d?.radiusM ?? 100,
        marginM: d?.marginM ?? 50,
        label: r.label ?? null,
        sourceUrl: url,
      });
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  async useMyLocation() {
    const here = await this.currentLocation();
    if (!here) {
      this.error.set(
        this.t(
          'Allow location access in the browser first.',
          'اسمح بالوصول للموقع في المتصفح أولًا.',
        ),
      );
      return;
    }
    const d = this.locationDraft();
    this.locationDraft.set({
      lat: here.lat,
      lng: here.lng,
      polygon: null,
      radiusM: d?.radiusM ?? 100,
      marginM: d?.marginM ?? 50,
      label: d?.label ?? null,
      sourceUrl: null,
    });
  }
  private async saveLocationSettings(mode: LocationMode, site: AttendanceLocation['site']) {
    this.saving.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      const location: AttendanceLocation = await this.auth.request('/api/v1/attendance/location', {
        requestId: crypto.randomUUID(),
        mode,
        site: site
          ? {
              lat: site.lat,
              lng: site.lng,
              polygon: site.polygon && site.polygon.length >= 3 ? site.polygon : null,
              radiusM: site.radiusM,
              marginM: site.marginM,
              label: site.label,
              sourceUrl: site.sourceUrl,
            }
          : null,
      });
      const st = this.attendance();
      if (st) this.attendance.set({ ...st, location });
      return true;
    } catch (e) {
      this.error.set((e as Error).message);
      return false;
    } finally {
      this.saving.set(false);
    }
  }
  async saveLocation() {
    const d = this.locationDraft();
    if (!d || this.saving()) return;
    if (d.polygon && d.polygon.length > 0 && d.polygon.length < 3) {
      this.error.set(
        this.t('An outline needs at least 3 points.', 'الحدود تحتاج 3 نقاط على الأقل.'),
      );
      return;
    }
    const mode = this.attendance()?.location?.mode ?? 'off';
    if (await this.saveLocationSettings(mode, d)) {
      this.locationOpen.set(false);
      this.notice.set(this.t('Company location saved.', 'تم حفظ موقع الشركة.'));
    }
  }
  async setLocationMode(mode: LocationMode) {
    const site = this.attendance()?.location?.site ?? null;
    if (mode !== 'off' && !site) {
      this.error.set(this.t('Set the company location first.', 'حدد موقع الشركة أولًا.'));
      return;
    }
    await this.saveLocationSettings(mode, site);
  }
  private currentLocation() {
    return new Promise<{ lat: number; lng: number } | null>((done) => {
      if (!('geolocation' in navigator)) return done(null);
      const timer = setTimeout(() => done(null), 8000);
      navigator.geolocation.getCurrentPosition(
        (p) => {
          clearTimeout(timer);
          done({
            lat: Math.round(p.coords.latitude * 1e6) / 1e6,
            lng: Math.round(p.coords.longitude * 1e6) / 1e6,
          });
        },
        () => {
          clearTimeout(timer);
          done(null);
        },
        { enableHighAccuracy: true, timeout: 7000, maximumAge: 60000 },
      );
    });
  }
}
