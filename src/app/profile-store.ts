import { Injectable, inject, signal } from '@angular/core';
import { AuthService } from './auth.service';

export interface MyProfile {
  name: string;
  email: string;
  phone: string | null;
  birthDate: string | null;
  gender: 'male' | 'female' | null;
  hasAvatar: boolean;
  avatarUpdatedAt: string | null;
  canEdit: boolean;
}

/** The signed-in user's profile and photo, shared by the profile page and
 * the shell's avatar so a change shows everywhere at once. */
@Injectable({ providedIn: 'root' })
export class ProfileStore {
  private readonly auth = inject(AuthService);
  readonly profile = signal<MyProfile | null>(null);
  /** Object URL of the photo, or null for initials. */
  readonly photoUrl = signal<string | null>(null);
  private photoFor: string | null = null;

  async load() {
    this.apply(await this.auth.request('/api/v1/me/profile'));
    return this.profile();
  }

  /** Takes a profile response and refreshes the photo when it changed. */
  apply(p: MyProfile) {
    this.profile.set(p);
    const key = p.hasAvatar ? p.avatarUpdatedAt : null;
    if (key === this.photoFor) return;
    this.photoFor = key;
    const old = this.photoUrl();
    if (old) URL.revokeObjectURL(old);
    this.photoUrl.set(null);
    if (key)
      void this.auth
        .requestBlob('/api/v1/me/profile/photo')
        .then((b) => {
          if (this.photoFor === key) this.photoUrl.set(URL.createObjectURL(b));
        })
        .catch(() => undefined);
  }
}
