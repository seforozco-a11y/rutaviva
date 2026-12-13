/**
 * Reporte de tamaño de la base de datos (diagnóstico de cuota de Neon).
 *
 * Corre al final de scripts/vercel-build.sh (paso 6b) en cada deploy, DESPUÉS
 * de las importaciones, así que el log del build deja registrado el tamaño
 * real de la BD con el catálogo ya actualizado — la pregunta "¿cabe?" queda
 * contestada con números, no con estimados.
 *
 * Contra SQLite (desarrollo local) no aplica: los diagnósticos
 * pg_database_size / pg_stat_user_tables son de PostgreSQL, así que solo
 * informa y sale sin error.
 *
 * Ejecutar: bun scripts/measure-db.ts   (o npx tsx scripts/measure-db.ts)
 */
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

const isSqlite = (process.env.DATABASE_URL ?? "").startsWith("file:");

async function main() {
  if (isSqlite) {
    console.log("measure-db: DATABASE_URL es SQLite (dev local) — reporte Postgres no aplica.");
    return;
  }

  const dbSize = await db.$queryRawUnsafe<{ size: bigint }[]>(
    "SELECT pg_database_size(current_database()) AS size",
  );
  const total = Number(dbSize[0]?.size ?? 0);
  console.log(
    `BD completa: ${total.toLocaleString("es-MX")} bytes (${(total / 1024 / 1024).toFixed(1)} MB)`,
  );

  const tables = await db.$queryRawUnsafe<{
    tabla: string;
    total: string;
    datos: string;
    filas: bigint;
  }[]>(`
    SELECT c.relname AS tabla,
           pg_size_pretty(pg_total_relation_size(c.oid)) AS total,
           pg_size_pretty(pg_relation_size(c.oid)) AS datos,
           s.n_live_tup AS filas
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_stat_user_tables s ON s.relid = c.oid
    WHERE c.relkind = 'r' AND n.nspname = 'public'
    ORDER BY pg_total_relation_size(c.oid) DESC
  `);
  for (const t of tables) {
    console.log(
      `  · ${t.tabla}: ${t.total} (${Number(t.filas).toLocaleString("es-MX")} filas aprox.)`,
    );
  }

  const counts = await db.$queryRawUnsafe<{ status: string; n: bigint }[]>(
    'SELECT status, count(*)::bigint AS n FROM "SingularPlace" GROUP BY status ORDER BY n DESC',
  );
  const resumen = counts.map((c) => `${c.status}=${Number(c.n)}`).join(", ");
  console.log(`SingularPlace por estado: ${resumen}`);
}

main()
  .catch((e) => {
    // Diagnóstico: un fallo aquí NO debe tumbar el deploy.
    console.error("measure-db falló (no bloquea el build):", e instanceof Error ? e.message : e);
  })
  .finally(() => process.exit(0));
