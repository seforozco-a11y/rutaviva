/**
 * Utilidades geográficas compartidas (cliente y servidor).
 * Sin dependencias externas: Haversine puro en TypeScript.
 */

export type Coordinates = { lat: number; lng: number };

/** Distancia en kilómetros entre dos coordenadas (Haversine). */
export function haversineKm(a: Coordinates, b: Coordinates): number {
  const R = 6371; // radio terrestre km
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Formatea distancia para UI: "350 m" / "2.4 km" */
export function formatDistance(km: number): string {
  if (!Number.isFinite(km)) return "—";
  if (km < 1) return `${Math.round(km * 1000)} m`;
  if (km < 10) return `${km.toFixed(1)} km`;
  return `${Math.round(km)} km`;
}

/**
 * Enlace universal de direcciones de Google Maps (funciona en Android e iOS).
 *
 * IMPORTANTE: `destination` debe ser SIEMPRE `lat,lng` puro (formato oficial
 * de la URL api=1). El sufijo no documentado `lat,lng(Etiqueta)` NO lo parsea
 * Google Maps: muestra el string crudo en el campo destino, clava el pin en
 * ese punto exacto y si cae en el agua (p. ej. la punta de una escollera)
 * devuelve "No se encuentra una ruta". Con coordenadas puras, el geocodificador
 * las resuelve al POI/dirección más cercana y traza la ruta sin problema.
 */
export function directionsUrl(dest: Coordinates): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${dest.lat},${dest.lng}`;
}

/** Categorías de lugares singulares (extensible desde la base de datos). */
export const SINGULAR_CATEGORIES = [
  { id: "playa", label: "Playa" },
  { id: "naturaleza", label: "Naturaleza" },
  { id: "mirador", label: "Mirador" },
  { id: "monumento", label: "Monumento" },
  { id: "plaza", label: "Plaza histórica" },
  { id: "gastronomia", label: "Gastronomía" },
  { id: "museo", label: "Museo" },
  { id: "parque", label: "Parque" },
  { id: "cultura", label: "Cultura" },
  // Infraestructura del municipio que el visitante acaba necesitando:
  // hospital/centro de salud, policía turística, presidencia municipal,
  // correos, protección civil, módulos de información…
  { id: "servicios", label: "Servicios Públicos" },
  { id: "otro", label: "Otro" },
] as const;

export type SingularCategoryId = (typeof SINGULAR_CATEGORIES)[number]["id"];

/**
 * Categorías de SERVICIOS ESENCIALES que el público puede sugerir y el
 * equipo publicar como lugares singulares (30-nov-2026, petición de la
 * usuaria: que estos lugares también aparezcan en la lista «Categoría» del
 * formulario «Sugiere un lugar»). Los IDs SON los ids de COMMON_TYPES: un
 * lugar publicado como "pharmacy" comparte visual (service-visual.ts vía
 * category-visual.ts) y etiqueta con el servicio de OpenStreetMap, y deja
 * abierta la puerta a mezclar ambos orígenes en un futuro.
 *
 * NOTA: NO van en SINGULAR_CATEGORIES a propósito — esa lista alimenta los
 * chips del mapa (habría chips duplicados con los chips de servicio) y el
 * orden por cercanía de categorías.
 */
export const SERVICE_PLACE_CATEGORIES = [
  { id: "pharmacy", label: "Farmacia" },
  { id: "fuel", label: "Gasolinera" },
  { id: "tiendas", label: "Tienda" },
  { id: "bares", label: "Bar" },
  { id: "hospital", label: "Hospital" },
  // Hotel (1-dic-2026, petición de la usuaria). El listado es EXTENSIBLE:
  // para anexar otra categoría basta una línea aquí + su visual en
  // service-visual.ts (moderación, admin y ficha se actualizan solos).
  { id: "hotel", label: "Hotel" },
] as const;

/** ¿El id es una categoría válida para un lugar singular (guía o servicio)? */
export function isValidPlaceCategory(id: string): boolean {
  return (
    SINGULAR_CATEGORIES.some((c) => c.id === id) ||
    SERVICE_PLACE_CATEGORIES.some((c) => c.id === id)
  );
}

export function categoryLabel(id: string): string {
  return (
    SINGULAR_CATEGORIES.find((c) => c.id === id)?.label ??
    SERVICE_PLACE_CATEGORIES.find((c) => c.id === id)?.label ??
    "Lugar singular"
  );
}

/** Tipos de lugares "comunes" consultados en vivo a OpenStreetMap. */
export const COMMON_TYPES = [
  { id: "pharmacy", label: "Farmacias", color: "#e11d48", osm: ['["amenity"="pharmacy"]'] },
  { id: "fuel", label: "Gasolineras", color: "#57534e", osm: ['["amenity"="fuel"]'] },
  // Tiendas (chip del mapa, 30-nov): conveniencia + supermercado en una sola
  // sección — es lo que la portada promete («todo lo esencial… tiendas y más»)
  // y lo que un turista busca sin distinguir matiz fino de tienda.
  { id: "tiendas", label: "Tiendas", color: "#0d9488", osm: ['["shop"="convenience"]', '["shop"="supermarket"]'] },
  // Bares (chip del mapa, 30-nov, petición de la usuaria «agrega también
  // bares»): amenity=bar + pub; el antro/discoteca (nightclub) NO entra.
  { id: "bares", label: "Bares", color: "#7c3aed", osm: ['["amenity"="bar"]', '["amenity"="pub"]'] },
  { id: "convenience", label: "Conveniencia", color: "#65a30d", osm: ['["shop"="convenience"]'] },
  { id: "supermarket", label: "Súper", color: "#0d9488", osm: ['["shop"="supermarket"]'] },
  { id: "atm", label: "Cajeros", color: "#7c3aed", osm: ['["amenity"="atm"]', '["amenity"="bank"]'] },
  { id: "hospital", label: "Hospitales", color: "#dc2626", osm: ['["amenity"="hospital"]'] },
  // Hoteles (1-dic-2026, petición de la usuaria: «incluyes el lugar de
  // 'Hotel'… tal vez vaya anexando otros que se me presenten en el futuro»):
  // hospedaje del viajero, tourism=hotel en OpenStreetMap. Añadir un tipo
  // nuevo en el futuro = UNA línea aquí + su visual en service-visual.ts.
  { id: "hotel", label: "Hoteles", color: "#92400e", osm: ['["tourism"="hotel"]'] },
  { id: "restaurant", label: "Comida", color: "#ea580c", osm: ['["amenity"="restaurant"]', '["amenity"="fast_food"]', '["amenity"="cafe"]'] },
] as const;

export type CommonType = (typeof COMMON_TYPES)[number];

export type CommonTypeId = CommonType["id"];

export function commonTypeById(id: string) {
  return COMMON_TYPES.find((t) => t.id === id);
}

/**
 * Clasifica un elemento devuelto por Overpass según sus tags → id de
 * COMMON_TYPES (o null si no corresponde a ningún tipo conocido). La
 * necesita el ESCANEO COMBINADO de servicios (fetchServiceScan): una sola
 * consulta para los 5 tipos, donde cada elemento llega sin marca del
 * selector que lo atrapó — se infiere de sus tags amenity/shop.
 * Los selectores de COMMON_TYPES son filtros de igualdad
 * ["clave"="valor"], así que el mapeo es directo.
 */
export function commonTypeForTags(
  tags: Record<string, string> | undefined | null
): CommonTypeId | null {
  if (!tags) return null;
  for (const t of COMMON_TYPES) {
    for (const sel of t.osm) {
      const m = /^\["([^"]+)"="([^"]+)"\]$/.exec(sel);
      if (m && tags[m[1]] === m[2]) return t.id;
    }
  }
  return null;
}

/**
 * Servicios esenciales con CHIP PROPIO EN EL MAPA (30-nov, petición de la
 * usuaria: la portada promete «encuentra todo lo esencial: farmacias,
 * gasolineras, tiendas y más» y un turista local/foráneo necesita esas
 * ubicaciones — «agrega también bares»; 1-dic: «agrega también otro para
 * hospitales»). El resultado del ESCANEO COMBINADO de Overpass
 * (fetchServiceScan: UNA consulta para los 5 tipos) alimenta los chips,
 * sus pines con imagen representativa y las tarjetas de la franja inferior,
 * con ficha kind:"common".
 *
 * Color/label se derivan de COMMON_TYPES (fuente única de verdad).
 */
const MAP_SERVICE_IDS = ["pharmacy", "fuel", "tiendas", "bares", "hospital", "hotel"] as const;
export type MapServiceId = (typeof MAP_SERVICE_IDS)[number];

export const MAP_SERVICES = MAP_SERVICE_IDS.map((id) => {
  const t = COMMON_TYPES.find((c) => c.id === id);
  if (!t) throw new Error(`MAP_SERVICE_IDS incluye un tipo inexistente: ${id}`);
  return { id: t.id, label: t.label, color: t.color } as {
    id: MapServiceId;
    label: string;
    color: string;
  };
});

/**
 * Chip de la fila de filtros del mapa después de «Cerca de mí»: una
 * categoría singular de la guía o un servicio esencial de OpenStreetMap.
 */
export type MapChip =
  | { kind: "category"; id: SingularCategoryId; label: string }
  | { kind: "service"; id: MapServiceId; label: string };

/**
 * FILA DE CHIPS DEL MAPA EN UN SOLO ORDEN POR CONTEO EN EL ÁREA DEL USUARIO
 * (2-dic-2026, petición de la usuaria: «los botones que estuvieran y
 * aparecieran junto de "Cerca de mí" fueran los lugares que mayor número de
 * lugares de esta categoría estuvieran en el área de ubicación del usuario —
 * ejemplo: si hay 6 lugares de Gastronomía, 5 Farmacia, 3 Playa, 2 Parque y
 * 1 Monumento, el orden sería Gastronomía → Farmacia → Playa → Parque →
 * Monumento»).
 *
 * Categorías singulares y servicios esenciales COMPITEN en la MISMA fila,
 * mezclados por conteo: los servicios ya NO forman un bloque fijo al inicio
 * (con el orden anterior los chips de servicio salían primeros —orden base
 * o del escaneo— y los lugares recién publicados por la usuaria ponían su
 * categoría al frente sin que el conteo lo justificara).
 *
 * El conteo por chip: lugares del catálogo a ≤ radiusKm (1 km, la regla que
 * ella aprobó el 17-nov) + resultados en vivo del escaneo combinado de OSM
 * para los servicios; desempate por el TOTAL de lugares de ese tipo
 * (catálogo + escaneo, aunque estén lejos del radio). Si Overpass no
 * responde, el conteo del catálogo sostiene el orden — y los servicios con
 * lugares publicados (p.category === service.id) no se van al final por un
 * fallo de red. Empate final: se conserva el orden base (categorías en su
 * orden definido arriba, luego servicios; Array.prototype.sort es estable).
 *
 * «Cerca de mí» no participa: siempre es el primer chip fijo del mapa.
 */
export function chipsByAreaCount(
  places: ReadonlyArray<{ category: string; distanceKm: number | null | undefined }>,
  serviceByType: Readonly<Record<string, ReadonlyArray<{ distanceKm: number }>>> | null | undefined,
  radiusKm = 1,
): MapChip[] {
  const stats = new Map<string, { near: number; total: number }>();
  const bump = (id: string, near: boolean) => {
    const s = stats.get(id) ?? { near: 0, total: 0 };
    s.total += 1;
    if (near) s.near += 1;
    stats.set(id, s);
  };
  // Lugares publicados (categorías singulares Y categorías de servicio —
  // un lugar publicado como "pharmacy" cuenta para el chip «Farmacias»,
  // misma fuente que muestra su franja fusionada).
  for (const p of places) {
    bump(p.category, p.distanceKm != null && p.distanceKm <= radiusKm);
  }
  // Resultados en vivo de OpenStreetMap por tipo de servicio.
  for (const [type, list] of Object.entries(serviceByType ?? {})) {
    for (const n of list ?? []) bump(type, n.distanceKm <= radiusKm);
  }
  return [
    ...SINGULAR_CATEGORIES.map((c) => ({
      kind: "category" as const,
      id: c.id,
      label: c.label,
    })),
    ...MAP_SERVICES.map((s) => ({
      kind: "service" as const,
      id: s.id,
      label: s.label,
    })),
  ].sort((a, b) => {
    const sa = stats.get(a.id);
    const sb = stats.get(b.id);
    const nearA = sa?.near ?? 0;
    const nearB = sb?.near ?? 0;
    if (nearA !== nearB) return nearB - nearA;
    return (sb?.total ?? 0) - (sa?.total ?? 0);
  });
}

export function mapServiceById(id: string) {
  return COMMON_TYPES.find((t) => t.id === id) as
    | Extract<(typeof COMMON_TYPES)[number], { id: MapServiceId }>
    | undefined;
}
