import { NextRequest, NextResponse } from "next/server";
import { haversineKm, commonTypeById, commonTypeForTags, MAP_SERVICES, type CommonType } from "@/lib/geo";
import { OVERPASS_ENDPOINTS } from "@/lib/nearby-client";

export const dynamic = "force-dynamic";

type NearbyPlace = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  type: string;
  distanceKm: number;
};

// Caché en memoria compartida (module scope)
const cache = new Map<string, { ts: number; places: NearbyPlace[] }>();

/**
 * GET /api/nearby?lat=&lng=&type=pharmacy&radius=1500
 * Proxy a Overpass API (OpenStreetMap) → lugares comunes EN VIVO, gratis, sin API key.
 * type=scan → ESCANEO COMBINADO de los 5 servicios del mapa en UNA consulta
 * (misma que el cliente; cada elemento se clasifica por sus tags), respaldo
 * de fetchServiceScan para redes sin salida directa a Overpass.
 * Caché en memoria de 5 minutos por (tipo, celda de ~200 m) para proteger la API.
 */
export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const latParam = sp.get("lat");
    const lngParam = sp.get("lng");
    const lat = latParam ? Number(latParam) : NaN;
    const lng = lngParam ? Number(lngParam) : NaN;
    const typeId = sp.get("type") ?? "";
    const radius = Math.min(Math.max(Number(sp.get("radius")) || 1500, 200), 5000);

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return NextResponse.json({ error: "Coordenadas requeridas" }, { status: 400 });
    }

    // El escaneo combinado usa los selectores de TODOS los servicios del mapa.
    const isScan = typeId === "scan";
    const defs: CommonType[] = isScan
      ? MAP_SERVICES.map((s) => commonTypeById(s.id)).filter((d): d is CommonType => !!d)
      : ([commonTypeById(typeId)].filter((d): d is CommonType => !!d));
    if (defs.length === 0) {
      return NextResponse.json({ error: "Tipo no soportado" }, { status: 400 });
    }

    // Caché en memoria (celdas de ~200 m)
    const cell = `${typeId}:${lat.toFixed(3)}:${lng.toFixed(3)}:${radius}`;
    const cached = cache.get(cell);
    if (cached && Date.now() - cached.ts < 5 * 60 * 1000) {
      return NextResponse.json({ places: cached.places, cached: true });
    }

    const selectors = defs
      .flatMap((def) =>
        def.osm.map(
          (s) =>
            `node${s}(around:${radius},${lat},${lng});way${s}(around:${radius},${lat},${lng});`
        )
      )
      .join("\n");
    // Tope del escaneo alto (5 tipos juntos pueden ser cientos); por tipo, 60 como siempre.
    const outLimit = isScan ? 400 : 60;
    const query = `[out:json][timeout:20];\n(\n${selectors}\n);\nout center ${outLimit};`;

    // Espejos Overpass en orden (30-nov-2026): overpass-api.de se satura y
    // desde las IPs de Vercel llegó a colgar (timeout del abort) o contestar
    // 429 al instante → la PRIMERA respuesta 200 gana; si todos fallan, 502
    // con el detalle en el log del servidor.
    let elements: Array<{
      type: string;
      id: number;
      lat?: number;
      lon?: number;
      center?: { lat: number; lon: number };
      tags?: Record<string, string>;
    }> = [];

    let lastErr: unknown = new Error("sin espejos");
    let mirrorOk = false;
    for (const endpoint of OVERPASS_ENDPOINTS) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: `data=${encodeURIComponent(query)}`,
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`Overpass ${res.status} en ${endpoint}`);
        const json = (await res.json()) as { elements?: typeof elements };
        elements = json.elements ?? [];
        mirrorOk = true;
        break; // espejo OK → fuera del bucle
      } catch (err) {
        lastErr = err;
        console.error("[api/nearby GET] espejo falló:", err);
      } finally {
        clearTimeout(timer);
      }
    }
    if (!mirrorOk) {
      // Ningún espejo respondió 200 → propagar el último error (el catch
      // exterior responde 502). Un espejo OK con CERO elementos es legítimo
      // (p. ej. sin gasolineras en el radio) y cae fuera de esta rama.
      throw lastErr;
    }

    const seen = new Set<string>();
    const places: NearbyPlace[] = elements
      .map((e) => {
        const pLat = e.lat ?? e.center?.lat;
        const pLng = e.lon ?? e.center?.lon;
        if (pLat == null || pLng == null) return null;
        // Escaneo combinado: el tipo de CADA elemento se infiere de sus tags
        // (amenity/shop); los elementos ajenos a los servicios pedidos se
        // descartan. Consulta por tipo: todos responden al mismo selector.
        const elType = isScan ? commonTypeForTags(e.tags) : typeId;
        if (!elType) return null;
        return {
          id: `${e.type}/${e.id}`,
          name: e.tags?.name ?? e.tags?.brand ?? e.tags?.operator ?? "Sin nombre",
          lat: pLat,
          lng: pLng,
          type: elType,
          distanceKm: haversineKm({ lat, lng }, { lat: pLat, lng: pLng }),
        } satisfies NearbyPlace;
      })
      .filter((p): p is NearbyPlace => p !== null)
      .filter((p) => {
        const key = `${p.name}@${p.lat.toFixed(4)},${p.lng.toFixed(4)}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, isScan ? 400 : 40);

    cache.set(cell, { ts: Date.now(), places });

    return NextResponse.json({ places, cached: false });
  } catch (err) {
    console.error("[api/nearby GET]", err);
    return NextResponse.json(
      { error: "No se pudieron obtener lugares cercanos. Intenta de nuevo.", places: [] },
      { status: 502 }
    );
  }
}
