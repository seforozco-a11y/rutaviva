/**
 * Importación de los lugares del Excel de categorías (scripts/data/categorias-excel.json)
 * al catálogo de RutaViva como ADMINISTRADOR (source ADMIN, status APPROVED).
 *
 * Origen de los datos: manzanillo_categorias.xlsx (hoja "Todos", 3,206 lugares
 * del municipio de Manzanillo) provisto por la dueña del proyecto el 13-dic-2026.
 *   - 3,091 filas DENUE (INEGI): sectores SCIAN 72 (alimentos), 46 (comercio)
 *     y 62 (salud) — con dirección, teléfono, correo y sitio web.
 *   - 115 filas OpenStreetMap: parques, playas, miradores, museos, monumentos,
 *     plazas y centros comerciales.
 * Mapeo definido por ella:
 *   - "Nombre"      → name (con caja título; siglas/romanos conservados)
 *   - "Clase/Etiqueta" (DENUE) o etiqueta OSM traducida → description
 *   - "Latitud"/"Longitud" → lat/lng
 *   - "Direccion" + "Telefono" → address, JUNTOS («Calle 5 de Mayo 34 ·
 *     Tel. 314 353 9175»), porque SingularPlace NO tiene columna de teléfono.
 *     La dirección es SOLO la calle (sin colonia/ciudad/CP); las calles
 *     inexistentes del DENUE («CALLE NINGUNO») se descartan y queda solo el
 *     teléfono si lo hay.
 *   - "Correo"/"Sitio web" → tips («Correo: x · Sitio web: y»)
 *   - Categoría asignada por hoja/etiquetas al vocabulario real de la app
 *     (SINGULAR_CATEGORIES + SERVICE_PLACE_CATEGORIES): gastronomia 1699,
 *     tiendas 942, servicios 240, pharmacy 105, parque 59, bares 51, fuel 40,
 *     playa 31, hospital 16, mirador 12, monumento 4, museo 3, plaza 3, otro 1.
 *
 * IDEMPOTENTE: corre en cada deploy (paso 5c de vercel-build.sh) y SOLO inserta
 * lo que falte. Duplicidad con las MISMAS dos reglas calibradas del 3-dic:
 *   A) mismo nombre normalizado Y a menos de 250 m  → ya existe, se omite
 *      (nodo OSM vs coordenada del censo DENUE pueden diferir ~100-200 m)
 *   B) nombre parecido (similitud LCS ≥ 0.60) Y a menos de 50 m → misma
 *      Grafía distinta ("Tacos Ericka" vs "Tacos Erika")
 * Sucursales reales del mismo negocio (mismo nombre a >250 m) SÍ se insertan.
 *
 * DIFERENCIA con import-excel-places.ts (v1):
 *   1. El dedup compara contra TODAS las filas de SingularPlace (cualquier
 *      estado/active). Motivo: si el equipo desactiva o rechaza una fila desde
 *      el panel, el siguiente deploy NO debe re-insertarla (el v1 solo
 *      comparaba APPROVED+active y podía resucitarla).
 *   2. La regla difusa B SOLO aplica contra filas pre-existentes en la base
 *      (fuente mezclada: OSM comunitario/curado vs DENUE oficial — ahí sí hay
 *      variantes de grafía del MISMO negocio). DENTRO del lote DENUE no:
 *      INEGI registra cada establecimiento una sola vez, así que dos filas
 *      DENUE con nombres parecidos y cercanas son negocios vecinos DISTINTOS
 *      ("Abarrotes Bety" junto a "Abarrotes Cecy", 16 m — LCS 0.85 por el
 *      prefijo genérico compartido; el primer ensayo seco las omitía mal).
 *   3. Regla B con umbral en DOS NIVELES: misma categoría → ≥0.60 (calibrado
 *      en el 3-dic); categoría distinta → ≥0.80 ("Monster Burger B.B.Q." vs
 *      "Monster Burger" = 0.92 sí se omite; "Parque Las Torres" vs
 *      "Restaurante Las Torres" = 0.65 NO: son lugares distintos).
 *
 * Rendimiento: createMany por lotes de 250 (3,200 inserciones tardan segundos
 * en Neon; una a una tardaría minutos dentro del build de Vercel).
 *
 * Ejecutar: bun scripts/import-categorias-excel.ts
 */
import { readFileSync } from "fs";
import { join } from "path";
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

const CITY = "Manzanillo";
const STATE = "Colima";
const RADIUS_SAME_NAME_M = 250; // regla A
const RADIUS_FUZZY_M = 50; // regla B
const FUZZY_MIN = 0.6; // regla B, misma categoría
const FUZZY_MIN_CROSS = 0.8; // regla B, categoría distinta
const CHUNK = 250;

type ExcelPlace = {
  name: string;
  category: string;
  description: string;
  lat: number;
  lng: number;
  address: string | null;
  tips: string | null;
  /** Proveniencia de la fila («DENUE (INEGI)» / «OpenStreetMap»); el JSON la trae
   * desde el 13-dic. Permite aplicar la regla B CRUZANDO fuentes dentro del lote. */
  fuente?: string;
};

type KnownPlace = {
  name: string;
  lat: number;
  lng: number;
  category: string;
  fromBatch: boolean; // true = fila insertada en esta misma corrida
  fuente?: string; // solo filas del lote (las de la BD no guardan fuente)
};

/** Normaliza para comparar: minúsculas, sin acentos, solo letras/números. */
function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

/** Distancia haversine en metros entre dos puntos geográficos. */
function distM(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371;
  const p1 = (aLat * Math.PI) / 180;
  const p2 = (bLat * Math.PI) / 180;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(p1) * Math.cos(p2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h)) * 1000;
}

/**
 * Similitud 0..1 basada en la subsecuencia común más larga (LCS):
 * 2·LCS / (len(a) + len(b)). Mismo criterio del importador v1.
 */
function lcsRatio(a: string, b: string): number {
  if (!a || !b) return 0;
  const m = a.length;
  const n = b.length;
  let prev = new Array<number>(n + 1).fill(0);
  let curr = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      curr[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], curr[j - 1]);
    }
    [prev, curr] = [curr, prev];
  }
  return (2 * prev[n]) / (m + n);
}

/** ¿La fila del Excel ya existe entre los lugares conocidos?
 *
 * Regla A (mismo nombre normalizado <250 m): contra todo el catálogo, lote
 * incluido — un establecimiento con el mismo nombre a <250 m es indistinguible.
 * Regla B (nombre parecido <50 m): contra filas pre-existentes en la BD y,
 * desde el 14-dic, TAMBIÉN contra filas del MISMO lote cuando provienen de
 * OTRA fuente (OSM vs DENUE) — el Excel del 14-dic mezcla ambas en un solo
 * lote y el mismo negocio puede aparecer dos veces («Customs Suites Hotel» de
 * OSM a 19 m de «Marthas Custoums Suites y Hotel» del DENUE, LCS 0.80).
 * Fuente IGUAL dentro del lote sigue exenta: dos filas DENUE parecidas y
 * cercanas son vecinos distintos («Abarrotes Bety» junto a «Abarrotes Cecy»).
 */
function findDuplicate(
  row: ExcelPlace,
  known: KnownPlace[],
): { place: KnownPlace; distanceM: number; reason: string } | null {
  const nRow = norm(row.name);
  for (const p of known) {
    const d = distM(row.lat, row.lng, p.lat, p.lng);
    if (nRow === norm(p.name) && d < RADIUS_SAME_NAME_M) {
      return { place: p, distanceM: d, reason: `mismo nombre a ${Math.round(d)} m` };
    }
    if (!p.fromBatch || (p.fuente && row.fuente && p.fuente !== row.fuente)) {
      // regla B: vs BD siempre; vs el lote solo cruzando fuentes (OSM↔DENUE)
      if (d < RADIUS_FUZZY_M) {
        const ratio = lcsRatio(nRow, norm(p.name));
        const threshold = p.category === row.category ? FUZZY_MIN : FUZZY_MIN_CROSS;
        if (ratio >= threshold) {
          return {
            place: p,
            distanceM: d,
            reason: `nombre parecido (${ratio.toFixed(2)}${p.category === row.category ? "" : ", categoría distinta"}) a ${Math.round(d)} m`,
          };
        }
      }
    }
  }
  return null;
}

async function main() {
  const file = join(process.cwd(), "scripts", "data", "categorias-excel.json");
  const rows: ExcelPlace[] = JSON.parse(readFileSync(file, "utf8"));

  // Dedup contra TODAS las filas (PENDING/REJECTED/active=false incluidas):
  // respeta decisiones de moderación previas del panel (ver cabecera).
  const existing = await db.singularPlace.findMany({
    select: { name: true, lat: true, lng: true, category: true },
  });
  console.log(
    `Excel categorías: ${rows.length} filas · catálogo actual: ${existing.length} lugares (todos los estados)`,
  );

  const known: KnownPlace[] = existing.map((p) => ({
    name: p.name,
    lat: p.lat,
    lng: p.lng,
    category: p.category,
    fromBatch: false,
  }));

  const toInsert: ExcelPlace[] = [];
  let skipped = 0;
  let incomplete = 0;
  for (const row of rows) {
    if (!row.name || !row.name.trim() || !isFinite(row.lat) || !isFinite(row.lng)) {
      console.log(`OMITIDA (datos incompletos): ${row.name ?? "(sin nombre)"}`);
      incomplete++;
      skipped++;
      continue;
    }
    const dup = findDuplicate(row, known);
    if (dup) {
      console.log(
        `OMITIDA (ya existe · ${dup.reason} · "${dup.place.name}"): ${row.name}`,
      );
      skipped++;
      continue;
    }
    known.push({
      name: row.name.trim(),
      lat: row.lat,
      lng: row.lng,
      category: row.category,
      fromBatch: true,
      fuente: row.fuente,
    });
    toInsert.push(row);
  }

  let inserted = 0;
  const byCategory = new Map<string, number>();
  for (let i = 0; i < toInsert.length; i += CHUNK) {
    const chunk = toInsert.slice(i, i + CHUNK);
    const res = await db.singularPlace.createMany({
      data: chunk.map((r) => ({
        name: r.name.trim(),
        description: (r.description || "").trim(),
        category: r.category,
        lat: r.lat,
        lng: r.lng,
        address: (r.address || "").trim() || null,
        tips: (r.tips || "").trim() || null,
        source: "ADMIN",
        status: "APPROVED",
        city: CITY,
        state: STATE,
      })),
    });
    inserted += res.count;
    for (const r of chunk) {
      byCategory.set(r.category, (byCategory.get(r.category) ?? 0) + 1);
    }
  }

  const total = await db.singularPlace.count();
  const porCategoria = [...byCategory.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([c, n]) => `${c} ${n}`)
    .join(", ");
  console.log(
    `Resumen: ${inserted} insertados (${porCategoria}) · ${skipped} omitidos de los cuales ${incomplete} incompletos · catálogo ahora ${total} lugares`,
  );
}

main()
  .catch((e) => {
    console.error("import-categorias-excel falló:", e);
    process.exit(1);
  })
  .finally(() => process.exit(0));
