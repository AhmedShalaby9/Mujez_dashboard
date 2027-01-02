import { DateTimePicker } from '../../../shared/date-time-picker';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PhoneInput } from '../../../phone-input';
import { AuthService } from '../../../auth.service';
import { ProfileStore, type MyProfile } from '../../../profile-store';
import { CompanyUiState } from '../company-ui-state';

/** My profile: every staff member edits their own name, email, phone, birth
 * date, gender and photo. The company admin sees it read-only. */
@Component({
  selector: 'app-my-profile',
  imports: [DateTimePicker, FormsModule, PhoneInput],
  templateUrl: './profile.html',
  styleUrls: ['../../admin-shell/admin-ui.scss', '../company-ui.scss', './profile.scss'],
})
export class Profile {
  private readonly auth = inject(AuthService);
  private readonly ui = inject(CompanyUiState);
  readonly store = inject(ProfileStore);
  readonly ar = computed(() => this.ui.lang() === 'ar');
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  form = { name: '', email: '', currentPassword: '', phone: '', birthDate: '', gender: '' };
  readonly today = new Date().toISOString().slice(0, 10);
  t(en: string, ar: string) {
    return this.ar() ? ar : en;
  }
  constructor() {
    void this.load();
  }
  get p(): MyProfile | null {
    return this.store.profile();
  }
  initials() {
    return (this.p?.name ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('');
  }
  emailChanged() {
    return !!this.p && this.form.email.trim().toLowerCase() !== this.p.email;
  }
  private fill(p: MyProfile) {
    this.form = {
      name: p.name,
      email: p.email,
      currentPassword: '',
      phone: p.phone ?? '',
      birthDate: p.birthDate ?? '',
      gender: p.gender ?? '',
    };
  }
  async load() {
    this.loading.set(true);
    this.error.set('');
    try {
      const p = await this.store.load();
      if (p) this.fill(p);
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.loading.set(false);
    }
  }
  async save() {
    if (this.saving() || !this.p?.canEdit) return;
    this.saving.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      const p: MyProfile = await this.auth.request('/api/v1/me/profile', {
        name: this.form.name.trim(),
        ...(this.emailChanged()
          ? { email: this.form.email.trim(), currentPassword: this.form.currentPassword }
          : {}),
        phone: this.form.phone.trim() || null,
        birthDate: this.form.birthDate || null,
        gender: this.form.gender || null,
      });
      this.store.apply(p);
      this.fill(p);
      // The name and email in the menus come from the session.
      await this.auth.restore();
      this.notice.set(this.t('Profile saved.', 'تم حفظ الملف الشخصي.'));
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  async choosePhoto(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || this.saving()) return;
    if (file.size > 20 * 1024 * 1024) {
      this.error.set(this.t('Photos can be up to 20 MB.', 'الحد الأقصى للصورة 20 ميجابايت.'));
      return;
    }
    this.saving.set(true);
    this.error.set('');
    try {
      const b = new FormData();
      b.append('file', file);
      this.store.apply(await this.auth.request('/api/v1/me/profile/photo', b));
      this.notice.set(this.t('Photo updated.', 'تم تحديث الصورة.'));
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  async removePhoto() {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      this.store.apply(await this.auth.request('/api/v1/me/profile/photo/remove', {}));
      this.notice.set(this.t('Photo removed.', 'تم حذف الصورة.'));
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
}
