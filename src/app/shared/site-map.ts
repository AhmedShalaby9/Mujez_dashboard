import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  effect,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import type * as Leaflet from 'leaflet';

export interface SitePoint {
  lat: number;
  lng: number;
}
export interface SiteValue extends SitePoint {
  /** Outline around the building; null means a circle of radiusM. */
  polygon: SitePoint[] | null;
  radiusM: number;
  marginM: number;
}

/** The company's attendance site on a map: a pin to move and, optionally, an
 * outline drawn around the building (click to add points). Satellite view by
 * default so the building is visible. Leaflet loads only when the map opens. */
@Component({
  selector: 'app-site-map',
  template: `
    <div class="sm-tools">
      <button
        type="button"
        class="btn btn--sm"
        [class.btn--dark]="mode() === 'pin'"
        (click)="mode.set('pin')"
      >
        {{ ar() ? 'تحريك الدبوس' : 'Move pin' }}
      </button>
      <button
        type="button"
        class="btn btn--sm"
        [class.btn--dark]="mode() === 'draw'"
        (click)="mode.set('draw')"
      >
        {{ ar() ? 'رسم حدود المبنى' : 'Draw outline' }}
      </button>
      @if (mode() === 'draw') {
        <button type="button" class="btn btn--sm" [disabled]="!points()" (click)="undo()">
          {{ ar() ? 'تراجع عن نقطة' : 'Undo point' }}
        </button>
        <button type="button" class="btn btn--sm" [disabled]="!points()" (click)="clearOutline()">
          {{ ar() ? 'مسح الحدود' : 'Clear outline' }}
        </button>
      }
      <span class="sm-hint">{{ hint() }}</span>
    </div>
    <div
      #map
      class="sm-map"
      role="application"
      [attr.aria-label]="ar() ? 'خريطة الموقع' : 'Location map'"
    ></div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .sm-tools {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }
    .sm-hint {
      font-size: 12.5px;
      color: var(--ink-muted, #6e6e73);
    }
    .sm-map {
      height: 380px;
      border-radius: 12px;
      overflow: hidden;
      border: 1px solid var(--border-card, #e2e2dc);
    }
    :host ::ng-deep .sm-pin {
      background: #c8f169;
      border: 3px solid #111113;
      border-radius: 50%;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.4);
    }
    :host ::ng-deep .sm-vertex {
      background: #fff;
      border: 2px solid #111113;
      border-radius: 50%;
    }
  `,
})
export class SiteMap implements AfterViewInit, OnDestroy {
  readonly site = input<SiteValue | null>(null);
  readonly ar = input(false);
  readonly siteChange = output<SiteValue>();
  readonly mode = signal<'pin' | 'draw'>('pin');
  readonly points = signal(0);
  private readonly host = viewChild.required<ElementRef<HTMLDivElement>>('map');
  private L?: typeof Leaflet;
  private map?: Leaflet.Map;
  private layers?: Leaflet.LayerGroup;
  private value: SiteValue | null = null;
  private lastCenter = '';

  constructor() {
    // A new site from outside (a link was read, "use my location"): show it.
    effect(() => {
      const s = this.site();
      if (!s) return;
      this.value = { ...s, polygon: s.polygon ? [...s.polygon] : null };
      this.points.set(s.polygon?.length ?? 0);
      const key = s.lat.toFixed(6) + ',' + s.lng.toFixed(6);
      if (this.map && key !== this.lastCenter) {
        this.lastCenter = key;
        this.map.setView([s.lat, s.lng], Math.max(this.map.getZoom(), 18));
      }
      this.render();
    });
  }

  hint() {
    if (this.mode() === 'draw')
      return this.ar()
        ? 'اضغط على أركان المبنى بالترتيب (3 نقاط على الأقل).'
        : 'Click the corners of the building in order (at least 3 points).';
    return this.ar()
      ? 'اضغط على الخريطة أو اسحب الدبوس لمكان الشركة.'
      : "Click the map or drag the pin to the company's place.";
  }

  async ngAfterViewInit() {
    const L = await import('leaflet');
    this.L = L;
    const s = this.value;
    const map = L.map(this.host().nativeElement, { zoomControl: true }).setView(
      s ? [s.lat, s.lng] : [30.0444, 31.2357],
      s ? 18 : 11,
    );
    this.lastCenter = s ? s.lat.toFixed(6) + ',' + s.lng.toFixed(6) : '';
    const satellite = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      { maxZoom: 20, maxNativeZoom: 19, attribution: 'Imagery © Esri' },
    ).addTo(map);
    const streets = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 20,
      maxNativeZoom: 19,
      attribution: '© OpenStreetMap contributors',
    });
    L.control
      .layers({
        [this.ar() ? 'قمر صناعي' : 'Satellite']: satellite,
        [this.ar() ? 'شوارع' : 'Streets']: streets,
      })
      .addTo(map);
    this.layers = L.layerGroup().addTo(map);
    map.on('click', (e: Leaflet.LeafletMouseEvent) => {
      if (this.mode() === 'draw') this.addPoint(e.latlng);
      else this.movePin(e.latlng);
    });
    this.map = map;
    // The dialog may still be animating open: recalculate the size.
    setTimeout(() => map.invalidateSize(), 150);
    this.render();
  }

  ngOnDestroy() {
    this.map?.remove();
  }

  private emit() {
    if (!this.value) return;
    this.points.set(this.value.polygon?.length ?? 0);
    this.siteChange.emit({
      ...this.value,
      polygon: this.value.polygon ? [...this.value.polygon] : null,
    });
    this.render();
  }

  private movePin(p: SitePoint) {
    const base = this.value ?? { lat: p.lat, lng: p.lng, polygon: null, radiusM: 100, marginM: 50 };
    this.value = { ...base, lat: p.lat, lng: p.lng };
    this.lastCenter = p.lat.toFixed(6) + ',' + p.lng.toFixed(6);
    this.emit();
  }

  private addPoint(p: SitePoint) {
    if (!this.value) {
      // The first click also places the pin.
      this.value = { lat: p.lat, lng: p.lng, polygon: [], radiusM: 100, marginM: 50 };
      this.lastCenter = p.lat.toFixed(6) + ',' + p.lng.toFixed(6);
    }
    this.value.polygon = [...(this.value.polygon ?? []), { lat: p.lat, lng: p.lng }];
    this.emit();
  }

  undo() {
    if (!this.value?.polygon?.length) return;
    this.value.polygon = this.value.polygon.slice(0, -1);
    if (!this.value.polygon.length) this.value.polygon = null;
    this.emit();
  }

  clearOutline() {
    if (!this.value) return;
    this.value.polygon = null;
    this.emit();
  }

  private render() {
    const L = this.L,
      layers = this.layers,
      v = this.value;
    if (!L || !layers) return;
    layers.clearLayers();
    if (!v) return;
    const pts = v.polygon ?? [];
    if (pts.length >= 3)
      L.polygon(
        pts.map((x) => [x.lat, x.lng] as [number, number]),
        { color: '#c8f169', weight: 3, fillOpacity: 0.25 },
      ).addTo(layers);
    else if (pts.length)
      L.polyline(
        pts.map((x) => [x.lat, x.lng] as [number, number]),
        { color: '#c8f169', weight: 3, dashArray: '6 6' },
      ).addTo(layers);
    else {
      L.circle([v.lat, v.lng], {
        radius: v.radiusM,
        color: '#c8f169',
        weight: 3,
        fillOpacity: 0.2,
      }).addTo(layers);
      if (v.marginM > 0)
        L.circle([v.lat, v.lng], {
          radius: v.radiusM + v.marginM,
          color: '#c8f169',
          weight: 1,
          dashArray: '4 6',
          fill: false,
        }).addTo(layers);
    }
    for (const x of pts)
      L.marker([x.lat, x.lng], {
        icon: L.divIcon({ className: 'sm-vertex', iconSize: [10, 10] }),
        interactive: false,
      }).addTo(layers);
    const pin = L.marker([v.lat, v.lng], {
      draggable: true,
      icon: L.divIcon({ className: 'sm-pin', iconSize: [18, 18] }),
      title: this.ar() ? 'مكان الشركة' : "Company's place",
    }).addTo(layers);
    pin.on('dragend', () => this.movePin(pin.getLatLng()));
  }
}
