export interface ParsedCoords {
  lat: number;
  lng: number;
}

function isValidCoords(lat: number, lng: number): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (lat === 0 && lng === 0) return false;
  return true;
}

export function parseCoordsFromMapsLink(rawUrl?: string | null): ParsedCoords | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let decoded = trimmed;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    decoded = trimmed;
  }

  // 1) @lat,lng pattern (standard Google Maps URL)
  const atMatch = decoded.match(/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/);
  if (atMatch) {
    const lat = Number(atMatch[1]);
    const lng = Number(atMatch[2]);
    if (isValidCoords(lat, lng)) return { lat, lng };
  }

  // 2) !3dlat!4dlng embed/place data parameter
  const dataMatch = decoded.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  if (dataMatch) {
    const lat = Number(dataMatch[1]);
    const lng = Number(dataMatch[2]);
    if (isValidCoords(lat, lng)) return { lat, lng };
  }

  // 3) Query params q=lat,lng | query=lat,lng | ll=lat,lng | destination=lat,lng | center=lat,lng
  const paramMatch = decoded.match(
    /(?:[?&](?:q|query|ll|destination|center|sll)=)(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)/i
  );
  if (paramMatch) {
    const lat = Number(paramMatch[1]);
    const lng = Number(paramMatch[2]);
    if (isValidCoords(lat, lng)) return { lat, lng };
  }

  // 4) Direct coordinate string "lat, lng" or path "/place/lat,lng"
  const directMatch = decoded.match(/(-?\d{1,2}\.\d{3,}),\s*(-?\d{1,3}\.\d{3,})/);
  if (directMatch) {
    const lat = Number(directMatch[1]);
    const lng = Number(directMatch[2]);
    if (isValidCoords(lat, lng)) return { lat, lng };
  }

  return null;
}

export function buildGoogleMapsDirectionsUrl(lat: number, lng: number): string {
  const coords = `${lat.toFixed(6)},${lng.toFixed(6)}`;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(coords)}`;
}

export function sanitizeSafeHref(rawUrl?: string | null): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('/api/') || trimmed.startsWith('blob:')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'https:' ||
      parsed.protocol === 'http:' ||
      parsed.protocol === 'mailto:'
    ) {
      return trimmed;
    }
  } catch {
    return undefined;
  }
  return undefined;
}
