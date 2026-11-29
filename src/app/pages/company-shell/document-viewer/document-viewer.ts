import {
  Component,
  HostListener,
  OnDestroy,
  OnInit,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';

/** Types a browser can render itself; anything else is download only. */
const PREVIEW = ['application/pdf', 'image/png', 'image/jpeg'];

/** Shows a private document in the page, with download and share. */
@Component({
  selector: 'app-document-viewer',
  templateUrl: './document-viewer.html',
  styleUrl: './document-viewer.scss',
})
export class DocumentViewer implements OnInit, OnDestroy {
  /** Fetched with the signed-in session. */
  readonly source = input.required<string>();
  readonly fileName = input.required<string>();
  readonly mimeType = input.required<string>();
  /** A page address that opens this document for signed-in colleagues. */
  readonly link = input('');
  readonly lang = input<'en' | 'ar'>('en');
  readonly closed = output<void>();

  private readonly sanitizer = inject(DomSanitizer);
  readonly loading = signal(true);
  readonly failed = signal(false);
  readonly note = signal('');
  /** Local address of the downloaded file. */
  readonly url = signal('');
  readonly frame = signal<SafeResourceUrl | null>(null);
  readonly isImage = computed(() => this.mimeType().startsWith('image/'));
  readonly previewable = computed(() => PREVIEW.includes(this.mimeType()));
  private file: File | null = null;
  private destroyed = false;

  t(en: string, ar: string) {
    return this.lang() === 'ar' ? ar : en;
  }
  async ngOnInit() {
    try {
      const response = await fetch(this.source(), { credentials: 'include' });
      if (!response.ok) throw new Error(String(response.status));
      // The type comes from the document record, so the preview never renders
      // anything but the listed formats.
      const blob = new Blob([await response.blob()], { type: this.mimeType() });
      if (this.destroyed) return;
      this.file = new File([blob], this.fileName(), { type: this.mimeType() });
      const url = URL.createObjectURL(blob);
      this.url.set(url);
      if (this.mimeType() === 'application/pdf')
        this.frame.set(this.sanitizer.bypassSecurityTrustResourceUrl(url));
    } catch {
      this.failed.set(true);
    } finally {
      this.loading.set(false);
    }
  }
  ngOnDestroy() {
    this.destroyed = true;
    if (this.url()) URL.revokeObjectURL(this.url());
  }
  @HostListener('document:keydown.escape')
  close() {
    this.closed.emit();
  }
  download() {
    if (!this.url()) return;
    const a = document.createElement('a');
    a.href = this.url();
    a.download = this.fileName();
    a.click();
  }
  /** Hand the file to the device's share sheet; copy the link where it cannot. */
  async share() {
    this.note.set('');
    const file = this.file;
    if (!file) return;
    if (!navigator.share || !navigator.canShare?.({ files: [file] })) return this.copyLink();
    try {
      await navigator.share({ files: [file], title: this.fileName() });
    } catch (e) {
      if ((e as Error).name !== 'AbortError') await this.copyLink();
    }
  }
  async copyLink() {
    try {
      await navigator.clipboard.writeText(this.link());
      this.note.set(
        this.t(
          'Link copied. Opening it needs a Mujez sign-in.',
          'تم نسخ اللينك. فتحه يحتاج تسجيل دخول على موجز.',
        ),
      );
    } catch {
      this.note.set(this.t('Could not copy the link.', 'تعذر نسخ اللينك.'));
    }
  }
}
