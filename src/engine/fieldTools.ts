export const OFFLINE_TILE_CACHE_NAME = 'my-geocenter-offline-tiles-v1';
export const OFFLINE_PACK_STORAGE_KEY = 'my_geocenter_offline_pack_v1';

export interface OfflineFieldPack {
  savedAt: string;
  basemap: string;
  tileCount: number;
  center: { lat: number; lng: number; zoom: number };
  datasets: unknown[];
  savedLocations: unknown[];
  drawnFeatures: unknown[];
}

/**
 * Turn-by-turn navigation deep links for Google Maps, Apple Maps & Waze.
 */
export function buildNavLinks(lat: number, lng: number): {
  google: string;
  apple: string;
  waze: string;
} {
  const latStr = lat.toFixed(6);
  const lngStr = lng.toFixed(6);
  return {
    google: `https://www.google.com/maps/dir/?api=1&destination=${latStr},${lngStr}`,
    apple: `https://maps.apple.com/?daddr=${latStr},${lngStr}&dirflg=d`,
    waze: `https://waze.com/ul?ll=${latStr},${lngStr}&navigate=yes`,
  };
}

/**
 * Compress a phone camera capture or computer image upload into a compact JPEG data URL
 * so it embeds cleanly inside map popups, Saved Projects, and Offline Field Cache.
 */
export async function compressImageToDataUrl(
  file: File,
  maxDim = 840,
  quality = 0.76
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read photo file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function latLngToTileXY(lat: number, lng: number, z: number): { x: number; y: number } {
  const n = Math.pow(2, z);
  const x = Math.floor(((lng + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const y = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
  );
  return {
    x: Math.max(0, Math.min(n - 1, x)),
    y: Math.max(0, Math.min(n - 1, y)),
  };
}

/**
 * Cache basemap tiles for the current map viewport into PWA Cache Storage
 * so field crews can pan and view the area even without cell service.
 */
export async function cacheViewportTiles(
  bounds: { south: number; west: number; north: number; east: number },
  currentZoom: number,
  tileUrlTemplate: string,
  onProgress?: (done: number, total: number) => void
): Promise<{ cached: number; total: number }> {
  if (typeof caches === 'undefined') {
    return { cached: 0, total: 0 };
  }

  const minZ = Math.max(4, Math.floor(currentZoom) - 1);
  const maxZ = Math.min(16, Math.floor(currentZoom) + 1);
  const urls: string[] = [];

  for (let z = minZ; z <= maxZ; z++) {
    const tl = latLngToTileXY(bounds.north, bounds.west, z);
    const br = latLngToTileXY(bounds.south, bounds.east, z);
    for (let x = tl.x; x <= br.x; x++) {
      for (let y = tl.y; y <= br.y; y++) {
        const url = tileUrlTemplate
          .replace('{s}', 'a')
          .replace('{z}', String(z))
          .replace('{x}', String(x))
          .replace('{y}', String(y));
        urls.push(url);
        if (urls.length >= 160) break;
      }
      if (urls.length >= 160) break;
    }
    if (urls.length >= 160) break;
  }

  const cache = await caches.open(OFFLINE_TILE_CACHE_NAME);
  let cached = 0;
  const total = urls.length;
  onProgress?.(0, total);

  // Batch in groups of 8 for snappy caching without overwhelming the browser
  for (let i = 0; i < urls.length; i += 8) {
    const slice = urls.slice(i, i + 8);
    await Promise.allSettled(
      slice.map(async (u) => {
        try {
          const existing = await cache.match(u);
          if (existing) {
            cached++;
            return;
          }
          const resp = await fetch(u, { mode: 'no-cors' });
          await cache.put(u, resp);
          cached++;
        } catch {
          // skip failed tile
        }
      })
    );
    onProgress?.(Math.min(i + slice.length, total), total);
  }

  return { cached, total };
}

export function saveOfflineFieldPack(pack: OfflineFieldPack): boolean {
  try {
    localStorage.setItem(OFFLINE_PACK_STORAGE_KEY, JSON.stringify(pack));
    return true;
  } catch {
    return false;
  }
}

export function loadOfflineFieldPack(): OfflineFieldPack | null {
  try {
    const raw = localStorage.getItem(OFFLINE_PACK_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as OfflineFieldPack) : null;
  } catch {
    return null;
  }
}

export async function clearOfflineFieldCache(): Promise<void> {
  try {
    localStorage.removeItem(OFFLINE_PACK_STORAGE_KEY);
  } catch {
    // ignore
  }
  if (typeof caches !== 'undefined') {
    await caches.delete(OFFLINE_TILE_CACHE_NAME);
  }
}
