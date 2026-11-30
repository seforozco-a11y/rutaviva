/**
 * Cliente de lugares comunes (OpenStreetMap Overpass) para el navegador.
 *
 * ¿Por qué desde el cliente? Overpass API soporta CORS y así el tráfico de
 * mapas no pasa por el servidor (más barato y escalable). Si el navegador no
 * puede llegar a Overpass, se intenta como respaldo la ruta del servidor
 * /api/nearby (proxy) y si tampoco está disponible se lanza un error amable.
 *
 * Incluye caché en memoria de 5 minutos por (tipo, celda de ~200 m).
 */
import { COMMON_TYPES, MAP_SERVICES, commonTypeById, commonTypeForTags, type Coordinates } from "@/lib/geo";
import type { NearbyPlaceDTO } from "@/lib/place-types";

type CacheEntry = { ts: number; data: NearbyPlaceDTO[] | ServiceScan };

/**
 * Resultado del ESCANEO COMBINADO de servicios: resultados de los 5 tipos
 * de MAP_SERVICES en un solo viaje a Overpass, agrupados por tipo y ya
 * ordenados por cercanía (máximo 40 por tipo, igual que fetchNearbyPlaces).
 * Alimenta chips (orden por cercanía), pines y franja del mapa.
 */
export type ServiceScan = Record<string, NearbyPlaceDTO[]>;

const globalCache = globalThis as unknown as {
  __rvNearbyCache?: Map<string, CacheEntry>;
};
const cache: Map<string, CacheEntry> =
  globalCache.__rvNearbyCache ?? new Map<string, CacheEntry>();
globalCache.__rvNearbyCache = cache;

const TTL = 5 * 60 * 1000;

/**
 * Espejos públicos de Overpass (30-nov-2026): overpass-api.de se satura y
 * desde algunas redes/IPs cuelga o responde 429 al instante — con espejos
 * la consulta intenta en orden y la PRIMERA respuesta 200 gana. Mismo orden
 * en el respaldo del servidor (/api/nearby) para que ambos caminos caigan
 * en espejos distintos si el principal está caído.
 */
export const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
] as const;

export function clearNearbyCache() {
  cache.clear();
}

function cacheKey(origin: Coordinates, type: string, radius: number) {
  return `${type}:${origin.lat.toFixed(3)}:${origin.lng.toFixed(3)}:${radius}`;
}

function cacheGet<T>(key: string): T | null {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < TTL) return hit.data as T;
  return null;
}

function cacheSet(key: string, data: NearbyPlaceDTO[] | ServiceScan) {
  cache.set(key, { ts: Date.now(), data });
}

export async function fetchNearbyPlaces(
  origin: Coordinates,
  type: string,
  radius = 1500
): Promise<NearbyPlaceDTO[]> {
  const key = cacheKey(origin, type, radius);
  const hit = cacheGet<NearbyPlaceDTO[]>(key);
  if (hit) return hit;

  try {
    const places = await queryOverpass(origin, type, radius);
    cacheSet(key, places);
    return places;
  } catch {
    // Respaldo: proxy del servidor (útil en producción o si el cliente bloquea la petición)
    const url = `/api/nearby?lat=${origin.lat}&lng=${origin.lng}&type=${type}&radius=${radius}`;
    const res = await fetch(url);
    const json = await res.json();
    if (!res.ok) throw new Error(json?.error ?? "Sin conexión con el mapa de servicios");
    const places = (json.places ?? []) as NearbyPlaceDTO[];
    cacheSet(key, places);
    return places;
  }
}

/**
 * ESCANEO COMBINADO de los servicios del mapa (30-nov-2026): UNA consulta a
 * Overpass con los selectores de los 5 servicios esenciales (farmacias,
 * gasolineras, tiendas, bares, hospitales) — cada elemento se clasifica por
 * sus tags (commonTypeForTags) y se agrupa por tipo.
 *
 * ¿Por qué un solo viaje? El mapa necesita los resultados de TODOS los
 * chips para reordenarlos por cercanía a la ubicación del usuario (misma
 * estructura que las categorías singulares, petición de la usuaria) y así
 * un toque en cualquier chip muestra resultados AL INSTANTE, sin esperar
 * otra consulta. Coste: lo mismo que costaba activar UN chip antes.
 *
 * Respaldo: proxy del servidor /api/nearby con type=scan (misma consulta
 * combinada server-side) para redes donde el cliente no llega a Overpass.
 */
export async function fetchServiceScan(
  origin: Coordinates,
  radius = 1500
): Promise<ServiceScan> {
  const key = cacheKey(origin, "scan", radius);
  const hit = cacheGet<ServiceScan>(key);
  if (hit) return hit;

  try {
    const flat = await queryOverpassScan(origin, radius);
    const scan = groupScan(flat);
    cacheSet(key, scan);
    return scan;
  } catch {
    // Respaldo: proxy del servidor con la MISMA consulta combinada.
    const url = `/api/nearby?lat=${origin.lat}&lng=${origin.lng}&type=scan&radius=${radius}`;
    const res = await fetch(url);
    const json = await res.json();
    if (!res.ok) throw new Error(json?.error ?? "Sin conexión con el mapa de servicios");
    const scan = groupScan((json.places ?? []) as NearbyPlaceDTO[]);
    cacheSet(key, scan);
    return scan;
  }
}

/** Agrupa una lista plana (con p.type) por tipo de servicio, ordenada por cercanía. */
function groupScan(flat: NearbyPlaceDTO[]): ServiceScan {
  const byType: ServiceScan = {};
  for (const s of MAP_SERVICES) byType[s.id] = [];
  for (const p of flat) {
    if (p.type in byType) byType[p.type].push(p);
  }
  for (const id of Object.keys(byType)) {
    byType[id] = byType[id]
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, 40);
  }
  return byType;
}

async function queryOverpass(
  origin: Coordinates,
  type: string,
  radius: number
): Promise<NearbyPlaceDTO[]> {
  const def = COMMON_TYPES.find((t) => t.id === type);
  if (!def) throw new Error("Tipo de lugar no soportado");

  const query = buildOverpassQuery(def.osm.join("\n"), 50, 20);
  // Tope 40 por tipo, como siempre (misma conducta que la pestaña Servicios).
  return (await queryOverpassMirrors(query, (e) => {
    const lat = latOf(e);
    const lng = lngOf(e);
    if (lat == null || lng == null) return null;
    return {
      id: `${e.type}/${e.id}`,
      name: e.tags?.name ?? e.tags?.brand ?? e.tags?.operator ?? "Sin nombre",
      lat,
      lng,
      type,
      distanceKm: haversineKm(origin, { lat, lng }),
    } satisfies NearbyPlaceDTO;
  })).slice(0, 40);
}

/** Selectores Overpass de TODOS los servicios del mapa (escaneo combinado). */
function scanSelectors(origin: Coordinates, radius: number): string {
  const selectors: string[] = [];
  for (const s of MAP_SERVICES) {
    const def = commonTypeById(s.id);
    if (!def) continue;
    for (const sel of def.osm) {
      selectors.push(`node${sel}(around:${radius},${origin.lat},${origin.lng});way${sel}(around:${radius},${origin.lat},${origin.lng});`);
    }
  }
  return selectors.join("\n");
}

async function queryOverpassScan(
  origin: Coordinates,
  radius: number
): Promise<NearbyPlaceDTO[]> {
  // Tope alto de elementos: en el centro de una ciudad los 5 tipos juntos
  // pueden ser cientos; 400 cubre de sobra y el payload sigue siendo ligero.
  const query = buildOverpassQuery(scanSelectors(origin, radius), 400, 25);
  return queryOverpassMirrors(query, (e) => {
    const lat = latOf(e);
    const lng = lngOf(e);
    if (lat == null || lng == null) return null;
    const type = commonTypeForTags(e.tags);
    if (!type) return null; // elemento fuera de los servicios pedidos (raro)
    return {
      id: `${e.type}/${e.id}`,
      name: e.tags?.name ?? e.tags?.brand ?? e.tags?.operator ?? "Sin nombre",
      lat,
      lng,
      type,
      distanceKm: haversineKm(origin, { lat, lng }),
    } satisfies NearbyPlaceDTO;
  });
}

function latOf(e: OverpassElement): number | null | undefined {
  return e.lat ?? e.center?.lat;
}

function lngOf(e: OverpassElement): number | null | undefined {
  return e.lon ?? e.center?.lon;
}

type OverpassElement = {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
};

function buildOverpassQuery(
  selectors: string,
  outLimit: number,
  timeoutSec: number
): string {
  return `[out:json][timeout:${timeoutSec}];\n(\n${selectors}\n);\nout center ${outLimit};`;
}

/**
 * Lanza la consulta contra los espejos de Overpass en orden: la PRIMERA
 * respuesta 200 gana (ver OVERPASS_ENDPOINTS). El mapper convierte cada
 * elemento a NearbyPlaceDTO (puede devolver null para descartarlo).
 */
async function queryOverpassMirrors(
  query: string,
  mapElement: (e: OverpassElement) => NearbyPlaceDTO | null
): Promise<NearbyPlaceDTO[]> {
  let lastErr: unknown = new Error("sin espejos");
  for (const endpoint of OVERPASS_ENDPOINTS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Overpass ${res.status} en ${endpoint}`);
      const json = (await res.json()) as { elements?: OverpassElement[] };

      const seen = new Set<string>();
      return (json.elements ?? [])
        .map(mapElement)
        .filter((p): p is NearbyPlaceDTO => p !== null)
        .filter((p) => {
          const k = `${p.name}@${p.lat.toFixed(4)},${p.lng.toFixed(4)}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        })
        .sort((a, b) => a.distanceKm - b.distanceKm);
    } catch (err) {
      // Espejo caído/saturado → el siguiente; si todos fallan se propaga.
      lastErr = err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

function haversineKm(a: Coordinates, b: Coordinates): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const la1 = (a.lat * Math.PI) / 180;
  const la2 = (b.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
