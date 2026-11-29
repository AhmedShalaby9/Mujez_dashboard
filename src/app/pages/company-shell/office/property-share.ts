/** Sharing a property sends its photos and description only: never the owner,
 * price, address or any other record data. */
export const whatsappTextLink = (text: string) =>
  'https://wa.me/' + (text ? '?text=' + encodeURIComponent(text) : '');

/** Whether this browser can hand image files to another app such as WhatsApp. */
export function canShareImages(nav: Navigator = navigator) {
  try {
    const probe = new File([''], 'photo.jpg', { type: 'image/jpeg' });
    return !!nav.share && !!nav.canShare?.({ files: [probe] });
  } catch {
    return false;
  }
}

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** Download the photos as files. Private uploads need the session cookie; other
 * hosts are fetched without it. Photos that cannot be read are counted. */
export async function propertyImages(urls: string[], apiUrl: string, name: string) {
  const results = await Promise.all(
    urls.map(async (url, i) => {
      try {
        const own = url.startsWith('/') || (!!apiUrl && url.startsWith(apiUrl + '/'));
        const r = await fetch(url.startsWith('/') ? apiUrl + url : url, {
          credentials: own ? 'include' : 'omit',
        });
        if (!r.ok) return null;
        const blob = await r.blob();
        const extension = EXTENSIONS[blob.type];
        return extension
          ? new File([blob], `${name}-${i + 1}.${extension}`, { type: blob.type })
          : null;
      } catch {
        return null;
      }
    }),
  );
  const files = results.filter((f): f is File => !!f);
  return { files, failed: urls.length - files.length };
}
