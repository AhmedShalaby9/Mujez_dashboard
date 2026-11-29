import { vi, afterEach } from 'vitest';
import {
  canShareImages,
  propertyImages,
  whatsappTextLink,
} from './pages/company-shell/office/property-share';

afterEach(() => vi.unstubAllGlobals());

describe('property sharing', () => {
  it('builds a WhatsApp link carrying only the given text', () => {
    expect(whatsappTextLink('شقة 120م')).toBe(
      'https://wa.me/?text=' + encodeURIComponent('شقة 120م'),
    );
    expect(whatsappTextLink('')).toBe('https://wa.me/');
  });
  it('detects whether the browser can share image files', () => {
    expect(canShareImages({} as Navigator)).toBe(false);
    expect(canShareImages({ share: () => {}, canShare: () => true } as any)).toBe(true);
    expect(canShareImages({ share: () => {}, canShare: () => false } as any)).toBe(false);
  });
  it('sends the session only to our own API and counts photos it cannot read', async () => {
    const request = vi.fn(async (url: string, _init?: RequestInit) =>
      url.includes('broken')
        ? { ok: false }
        : { ok: true, blob: async () => new Blob(['x'], { type: 'image/png' }) },
    );
    vi.stubGlobal('fetch', request);
    const r = await propertyImages(
      [
        'https://api.test/api/v1/office/media/1',
        'https://api.test.evil.example/p.png',
        'https://cdn.example/broken.png',
      ],
      'https://api.test',
      'property-OP-1',
    );
    expect(r.failed).toBe(1);
    expect(r.files.map((f) => f.name)).toEqual(['property-OP-1-1.png', 'property-OP-1-2.png']);
    expect(request.mock.calls.map((c) => c[1]!.credentials)).toEqual(['include', 'omit', 'omit']);
  });
});
