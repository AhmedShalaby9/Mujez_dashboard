import { signal } from '@angular/core';

/**
 * Which list row a side panel belongs to: the open row is lime ("on"), and after the panel
 * closes (or another row opens) the old row fades out ("fade") for 0.9 s. See styles.scss.
 */
export class RowSelection {
  readonly open = signal<string | null>(null);
  readonly fading = signal<string | null>(null);
  private timer: ReturnType<typeof setTimeout> | undefined;

  select(id: string) {
    const prev = this.open();
    if (prev === id) return;
    if (prev) this.fade(prev);
    this.open.set(id);
  }
  clear() {
    const prev = this.open();
    if (!prev) return;
    this.open.set(null);
    this.fade(prev);
  }
  /** Value for a row's `data-st` attribute. */
  st(id: string): 'on' | 'fade' | null {
    return this.open() === id ? 'on' : this.fading() === id ? 'fade' : null;
  }
  private fade(id: string) {
    clearTimeout(this.timer);
    this.fading.set(id);
    this.timer = setTimeout(() => {
      if (this.fading() === id) this.fading.set(null);
    }, 900);
  }
}
