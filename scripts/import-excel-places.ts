/**
 * Importación de lugares del Excel de captura (scripts/data/lugares-excel.json)
 * al catálogo de RutaViva como ADMINISTRADOR (source ADMIN, status APPROVED).
 *
 * Origen de los datos: manzanillo_lugares.xlsx (hoja "Lugares") provisto por la
 * dueña del proyecto. Mapeo que ella definió:
 *   - "Nombre completo"  → name        (Nombre del lugar)
 *   - "Palabra(s) clave" → description (Descripción; no exige longitud mínima)
 *   - "Latitud"          → lat
 *   - "Longitud"         → lng
 *   - "Direccion"        → address     (SOLO el nombre de la calle: primer
 *                                      segmento antes de la coma)
 * Los demás encabezados del Excel (Foto, Telefono, Horario, Sitio web, OSM,
 * Categoria…) se ignoran a petición suya. Toda la hoja es comida
 * (amenity/restaurant, amenity/fast_food y un building/commercial con "tacos"),
 * así que la categoría asignada es "gastronomia".
 *
 * IDEMPOTENTE: se puede correr N veces (local, o en el build de Vercel contra
 * Neon) y SOLO inserta lo que falte. Antes de insertar compara cada fila contra
 * los lugares ya publicados (y contra las filas ya aceptadas en esta misma
 * corrida) con dos reglas de duplicidad calibradas con el catálogo real:
 *   A) mismo nombre normalizado Y a menos de 250 m  → ya existe, se omite
 *      (nodo OSM vs. centroide pueden diferir ~100-200 m)
 *   B) nombre parecido (similitud LCS ≥ 0.60) Y a menos de 50 m → ya existe
 *      con otra grafía ("Tacos Ericka" vs "Tacos Erika", "El Bigotes 1" vs
 *      "Mariscos El Bigotes", "Cochinita Taquería Don Pepe" vs
 *      "Taqueria Don Pepe", "Monster Burger B.B.Q." vs "Monster Burger" [bares],
 *      "Tacos y carnes Julio" vs "Tacos Don Julio" — comparten el sitio web
 *      tacosdonjulio.com y distan 19 m)
 * Sucursales reales del mismo negocio (mismo nombre a >250 m) SÍ se insertan.
 *
 * EXCEPCIONES revisadas a mano (nombres que parecen dupes pero son negocios
 * vecinos DISTINTOS y deben insertarse sí o sí):
 *   - "Menudería Tere" junto a "Menudería Jiménez" (16 m): dos puestos
 *     distintos en la misma cuadra de Calle Francisco I. Madero.
 *   - "OM oasis marina" junto a "Altamar Marina" (35 m): dos locales
 *     distintos en la misma marina de Las Hadas.
 *
 * Ejecutar: bun scripts/import-excel-places.ts
 */
import { readFileSync } from "fs";
import { join } from "path";
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

const CATEGORY = "gastronomia"; // toda la hoja del Excel es comida
const CITY = "Manzanillo";
const STATE = "Colima";
const RADIUS_SAME_NAME_M = 250; // regla A
const RADIUS_FUZZY_M = 50; // regla B
const FUZZY_MIN = 0.6; // regla B

/** Nombres revisados a mano que NUNCA se omiten por la regla B (vecinos
 * distintos; ver comentario de cabecera). */
const NEVER_FUZZY_SKIP = new Set([norm("Menudería Tere"), norm("OM oasis marina")]);

type ExcelPlace = {
  name: string;
  description: string;
  lat: number;
  lng: number;
  address: string;
};

type KnownPlace = { name: string; lat: number; lng: number };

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
 * 2·LCS / (len(a) + len(b)). Equivalente razonable al ratio de difflib
 * (SequenceMatcher) de Python con el que se calibraron los umbrales.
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

/** ¿La fila del Excel ya existe entre los lugares conocidos? */
function findDuplicate(
  row: ExcelPlace,
  known: KnownPlace[],
): { place: KnownPlace; distanceM: number; reason: string } | null {
  const nRow = norm(row.name);
  for (const p of known) {
    const nDb = norm(p.name);
    const d = distM(row.lat, row.lng, p.lat, p.lng);
    if (nRow === nDb && d < RADIUS_SAME_NAME_M) {
      return { place: p, distanceM: d, reason: `mismo nombre a ${Math.round(d)} m` };
    }
    if (
      d < RADIUS_FUZZY_M &&
      lcsRatio(nRow, nDb) >= FUZZY_MIN &&
      !NEVER_FUZZY_SKIP.has(nRow)
    ) {
      return {
        place: p,
        distanceM: d,
        reason: `nombre parecido (${lcsRatio(nRow, nDb).toFixed(2)}) a ${Math.round(d)} m`,
      };
    }
  }
  return null;
}

async function main() {
  const file = join(process.cwd(), "scripts", "data", "lugares-excel.json");
  const rows: ExcelPlace[] = JSON.parse(readFileSync(file, "utf8"));

  // Dedup contra TODAS las filas (cualquier estado/active): si el equipo
  // desactiva o rechaza una fila desde el panel, el siguiente deploy NO debe
  // re-insertarla (antes comparaba solo APPROVED+active y podía resucitarla).
  const existing = await db.singularPlace.findMany({
    select: { name: true, lat: true, lng: true },
  });
  console.log(
    `Excel: ${rows.length} filas · catálogo actual: ${existing.length} lugares publicados`,
  );

  const known: KnownPlace[] = existing.map((p) => ({
    name: p.name,
    lat: p.lat,
    lng: p.lng,
  }));

  let inserted = 0;
  let skipped = 0;
  for (const row of rows) {
    if (!row.name || !row.name.trim() || !isFinite(row.lat) || !isFinite(row.lng)) {
      console.log(`OMITIDA (datos incompletos): ${row.name ?? "(sin nombre)"}`);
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
    await db.singularPlace.create({
      data: {
        name: row.name.trim(),
        description: (row.description || "").trim(),
        category: CATEGORY,
        lat: row.lat,
        lng: row.lng,
        address: (row.address || "").trim() || null,
        source: "ADMIN",
        status: "APPROVED",
        city: CITY,
        state: STATE,
      },
    });
    known.push({ name: row.name.trim(), lat: row.lat, lng: row.lng });
    inserted++;
    console.log(`INSERTADO [${CATEGORY}]: ${row.name.trim()} @ ${row.lat}, ${row.lng}`);
  }

  const total = await db.singularPlace.count();
  console.log(
    `Resumen: ${inserted} insertados · ${skipped} omitidos · catálogo ahora ${total} lugares`,
  );
}

main()
  .catch((e) => {
    console.error("import-excel-places falló:", e);
    process.exit(1);
  })
  .finally(() => process.exit(0));
