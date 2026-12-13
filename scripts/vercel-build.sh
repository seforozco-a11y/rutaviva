#!/bin/bash
# Build de producción para Vercel: cambia Prisma a PostgreSQL, sincroniza
# la base, siembra si está vacía y compila Next.js.
# El desarrollo local sigue usando SQLite (este script SOLO corre en Vercel).
set -e
cd "$(dirname "$0")/.."

echo "── RutaViva · build Vercel (PostgreSQL) ──"

# 1) Resolver conexión Postgres (Vercel + Neon inyecta POSTGRES_URL / DATABASE_URL)
PG_URL="${DATABASE_URL:-${POSTGRES_URL:-}}"
if [ -z "$PG_URL" ]; then
  echo "ERROR: falta DATABASE_URL/POSTGRES_URL (conecta Neon Postgres al proyecto)" >&2
  exit 1
fi
case "$PG_URL" in
  postgresql://*|postgres://*) : ;;
  *) echo "ERROR: la conexión no es PostgreSQL" >&2; exit 1 ;;
esac
export DATABASE_URL="$PG_URL"
# Conexión directa para db push (Neon: POSTGRES_URL_NON_POOLING; si no hay, usa la misma)
DIRECT_URL="${DIRECT_URL:-${POSTGRES_URL_NON_POOLING:-$PG_URL}}"
export DIRECT_URL

# 2) Reescribir el datasource a PostgreSQL en el contenedor de build (no toca el repo)
node - <<'EOF'
const fs = require("fs");
let s = fs.readFileSync("prisma/schema.prisma", "utf8");
s = s.replace(
  /datasource db \{[^}]*\}/,
  `datasource db {
  provider  = "postgresql"
  url       = env("DATABASE_URL")
  directUrl = env("DIRECT_URL")
}`
);
fs.writeFileSync("prisma/schema.prisma", s);
console.log("schema.prisma → provider postgresql ✓");
EOF

# 3) Generar cliente Prisma PostgreSQL
echo "prisma generate..."
npx prisma generate

# 4) Sincronizar schema (no destructivo: falla a propósito si un cambio perdería datos)
echo "prisma db push..."
npx prisma db push --skip-generate

# 4b) Auto-reparación de banderas de imágenes incrustadas (idempotente, corre
# en cada build): coverInline/inline deben reflejar SIEMPRE el contenido real
# de la fila — si una fila tiene base64 sin bandera, el JSON público lo
# expondría (defecto visto en producción el 18 nov 2026). Una sentencia por
# llamada: db execute no garantiza lotes multi-statement. IMPORTANTE: usar
# --schema (el datasource ya reescrito a PostgreSQL); con --url aislada el
# comando puede ejecutarse contra el datasource del schema y no contra Neon.
echo "reparando banderas de imágenes inline..."
npx prisma db execute --schema prisma/schema.prisma --stdin <<'SQL'
UPDATE "SingularPlace" SET "coverInline" = ("imageUrl" LIKE 'data:%') WHERE "coverInline" <> ("imageUrl" LIKE 'data:%');
SQL
npx prisma db execute --schema prisma/schema.prisma --stdin <<'SQL'
UPDATE "Photo" SET "inline" = ("url" LIKE 'data:%') WHERE "inline" <> ("url" LIKE 'data:%');
SQL

# 4c) Dedupe de la galería (idempotente, corre en cada build): filas Photo de
# galería (sin reviewId) con el MISMO lugar y la MISMA url quedaron duplicadas
# por el defecto del 19 nov 2026 (el diálogo de edición antepone la portada
# aunque la galería ya la contiene; recortar una copia dejaba original + recorte
# publicados). Se conserva UNA fila por (placeId, url): preferimos la visible
# (archived=false), luego la de menor orden, luego la más antigua. Las fotos de
# reseñas (reviewId) y las sugerencias sin lugar (placeId null) NO se tocan.
echo "deduplicando galería..."
npx prisma db execute --schema prisma/schema.prisma --stdin <<'SQL'
DELETE FROM "Photo"
WHERE "reviewId" IS NULL AND "placeId" IS NOT NULL AND "id" NOT IN (
  SELECT DISTINCT ON ("placeId", "url") "id" FROM "Photo"
  WHERE "reviewId" IS NULL AND "placeId" IS NOT NULL
  ORDER BY "placeId" ASC, "url" ASC, "archived" ASC, "order" ASC, "createdAt" ASC, "id" ASC
);
SQL

# 5) Sembrar e importar — SE OMITE con SKIP_IMPORTS=1 (builds de diagnóstico:
# el log de las importaciones es de miles de líneas "OMITIDA" y la API de
# eventos de Vercel trunca ~410, perdiendo el reporte de tamaño; sin las
# importaciones el log cabe completo). El reporte 6b corre SIEMPRE.
if [ "${SKIP_IMPORTS:-0}" = "1" ]; then
  echo "SKIP_IMPORTS=1: omitiendo seed e importaciones (build de diagnóstico)"
else
# 5) Sembrar catálogo solo si la BD está vacía
echo "seed si está vacía..."
if command -v bun >/dev/null 2>&1; then
  bun scripts/seed-if-empty.ts
else
  npx tsx scripts/seed-if-empty.ts
fi

# 5b) Importar los lugares del Excel de captura (idempotente, corre en cada
# build): SOLO inserta las filas que falten en la base (reglas de duplicidad
# por nombre normalizado <250 m y nombre parecido <50 m), así que la segunda
# vez no inserta nada. En desarrollo corre contra SQLite; en Vercel contra
# Neon Postgres (el datasource ya fue reescrito a PostgreSQL arriba).
echo "importando lugares del Excel..."
if command -v bun >/dev/null 2>&1; then
  bun scripts/import-excel-places.ts
else
  npx tsx scripts/import-excel-places.ts
fi

# 5c) Importar los lugares del Excel de categorías DENUE+OSM (idempotente,
# corre en cada build; mismas reglas de dedup que el importador v1).
echo "importando lugares del Excel de categorías (DENUE+OSM)..."
if command -v bun >/dev/null 2>&1; then
  bun scripts/import-categorias-excel.ts
else
  npx tsx scripts/import-categorias-excel.ts
fi
fi

# 6b) Reporte de tamaño de la BD (diagnóstico de cuota de Neon; corre DESPUÉS
# de las importaciones para dejar en el log del build el tamaño real con el
# catálogo actualizado. Contra SQLite (dev) solo informa y no aplica).
echo "reporte de tamaño de BD..."
if command -v bun >/dev/null 2>&1; then
  bun scripts/measure-db.ts || echo "(reporte de tamaño falló; no bloquea el build)"
else
  npx tsx scripts/measure-db.ts || echo "(reporte de tamaño falló; no bloquea el build)"
fi

# 6) Build de Next.js (el script "build" también copia static+public a standalone)
echo "next build..."
if command -v bun >/dev/null 2>&1; then
  bun run build
else
  npm run build
fi
