// Searching places on the map: towns, streets, addresses, shops. Photon is the free geocoder on
// OpenStreetMap data, the map's tiles come from OpenStreetMap too, and it answers while typing.
// The query goes to photon.komoot.io, not to the user's own server.

export const PLACE_SEARCH_URL = "https://photon.komoot.io/api/";
export const PLACE_MIN_CHARS = 2;
export const PLACE_DELAY_MS = 300;
export const PLACE_LIMIT = 8;
const PLACE_TIMEOUT_MS = 8_000;

export type Place = {
  id: string;
  name: string;
  // Street, town and country under the name, "" when there is nothing more to say.
  detail: string;
  latitude: number;
  longitude: number;
  // A town or a country comes with its area: [west, south, east, north]. The map fits it.
  bounds: [number, number, number, number] | null;
};

// The languages Photon names places in. Everything else gets the local names.
const LANGUAGES = ["de", "en", "fr"];

export function placeLanguage(locale: string | undefined): string | null {
  const lang = (locale ?? "").slice(0, 2).toLowerCase();
  return LANGUAGES.includes(lang) ? lang : null;
}

export function placeSearchUrl(query: string, near: { latitude: number; longitude: number } | null, lang: string | null): string {
  const params = [`q=${encodeURIComponent(query.trim())}`, `limit=${PLACE_LIMIT}`];
  if (lang) params.push(`lang=${lang}`);
  // Results around the phone come first, the rest of the world still shows.
  if (near) params.push(`lat=${near.latitude.toFixed(4)}`, `lon=${near.longitude.toFixed(4)}`);
  return `${PLACE_SEARCH_URL}?${params.join("&")}`;
}

type PhotonFeature = {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_type?: string;
    osm_id?: number;
    name?: string;
    street?: string;
    housenumber?: string;
    postcode?: string;
    city?: string;
    district?: string;
    state?: string;
    country?: string;
    // Photon's order: west, north, east, south.
    extent?: [number, number, number, number];
  };
};

// Photon's GeoJSON as the list the search shows. Entries without a position or a name are left out,
// so are repeats of the same object.
export function parsePlaces(json: unknown): Place[] {
  const features = (json as { features?: PhotonFeature[] } | null)?.features;
  if (!Array.isArray(features)) return [];
  const seen = new Set<string>();
  const places: Place[] = [];
  for (const f of features) {
    const coords = f?.geometry?.coordinates;
    const p = f?.properties ?? {};
    if (!Array.isArray(coords) || coords.length < 2 || !Number.isFinite(coords[0]) || !Number.isFinite(coords[1])) continue;
    const address = [p.street, p.housenumber].filter(Boolean).join(" ");
    const name = p.name || address;
    if (!name) continue;
    const id = p.osm_type && p.osm_id !== undefined ? `${p.osm_type}${p.osm_id}` : `${coords[1]},${coords[0]}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const town = [p.postcode, p.city ?? p.district].filter(Boolean).join(" ");
    const parts = [address !== name ? address : "", town !== name ? town : "", p.country ?? ""].filter(Boolean);
    const e = p.extent;
    places.push({
      id,
      name,
      detail: parts.join(", "),
      latitude: coords[1],
      longitude: coords[0],
      bounds: Array.isArray(e) && e.length === 4 && e.every(Number.isFinite) ? [e[0], e[3], e[2], e[1]] : null,
    });
  }
  return places;
}

export async function searchPlaces(
  query: string,
  near: { latitude: number; longitude: number } | null,
  lang: string | null,
  signal?: AbortSignal
): Promise<Place[]> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), PLACE_TIMEOUT_MS);
  const onAbort = () => timeout.abort();
  signal?.addEventListener("abort", onAbort);
  try {
    const res = await fetch(placeSearchUrl(query, near, lang), { signal: timeout.signal, headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return parsePlaces(await res.json());
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}
