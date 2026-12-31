import {
  Component,
  ElementRef,
  HostListener,
  computed,
  inject,
  input,
  output,
} from '@angular/core';

/**
 * The floating pager from the "Deals - Web · Pagination" design: range, previous / next,
 * page numbers with gaps, optional rows-per-page and a progress line. ← / → change the page.
 */
@Component({
  selector: 'app-pager',
  templateUrl: './pager.html',
  styleUrl: './pager.scss',
})
export class Pager {
  readonly page = input.required<number>();
  readonly total = input.required<number>();
  readonly per = input.required<number>();
  readonly ar = input(false);
  readonly disabled = input(false);
  /** Rows-per-page choices; leave empty to hide the control. */
  readonly perOptions = input<number[]>([]);
  readonly go = output<number>();
  readonly perChange = output<number>();
  private readonly host = inject(ElementRef<HTMLElement>);

  readonly pages = computed(() => Math.max(1, Math.ceil(this.total() / Math.max(1, this.per()))));
  readonly cur = computed(() => Math.min(Math.max(1, this.page()), this.pages()));
  readonly from = computed(() => (this.total() ? (this.cur() - 1) * this.per() + 1 : 0));
  readonly to = computed(() => Math.min(this.total(), this.cur() * this.per()));
  readonly nums = computed(() => {
    const pages = this.pages(),
      page = this.cur();
    const set = new Set([1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages));
    if (page <= 3) [2, 3, 4].forEach((n) => n <= pages && set.add(n));
    if (page >= pages - 2) [pages - 1, pages - 2, pages - 3].forEach((n) => n >= 1 && set.add(n));
    const ns = [...set].sort((a, b) => a - b);
    const out: (number | null)[] = [];
    ns.forEach((n, i) => {
      if (i && n - ns[i - 1] > 1) out.push(null);
      out.push(n);
    });
    return out;
  });
  t(en: string, ar: string) {
    return this.ar() ? ar : en;
  }
  fmt(n: number) {
    return n.toLocaleString('en-US');
  }
  to_(n: number) {
    const p = Math.min(this.pages(), Math.max(1, n));
    if (p === this.cur() || this.disabled()) return;
    this.go.emit(p);
  }
  /** Next rows-per-page choice; the parent keeps the first row on screen. */
  cyclePer() {
    const o = this.perOptions();
    if (!o.length || this.disabled()) return;
    this.perChange.emit(o[(o.indexOf(this.per()) + 1) % o.length]);
  }
  @HostListener('document:keydown', ['$event'])
  keys(e: KeyboardEvent) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
    // Not while a dialog is open, and only for a pager that is on screen.
    if (document.querySelector('[aria-modal="true"], dialog[open]')) return;
    const el = this.host.nativeElement as HTMLElement;
    if (!el.isConnected || !el.getClientRects().length) return;
    const fwd = (e.key === 'ArrowRight') !== this.ar();
    this.to_(this.cur() + (fwd ? 1 : -1));
  }
}
