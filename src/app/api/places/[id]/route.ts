import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { categoryLabel } from "@/lib/geo";
import { photoImageUrl, placeCoverUrl } from "@/lib/image-urls";

export const dynamic = "force-dynamic";

/**
 * Caché en memoria por lugar (Task 40, límite de transferencia de Neon):
 * cada ficha lee la DB como máximo 1 vez por minuto por instancia.
 */
const DETAIL_CACHE_TTL = 60_000;
const detailCache = new Map<string, { ts: number; body: Record<string, unknown> }>();

/**
 * Single-flight (anti-estampida) por lugar: si la caché de una ficha expira
 * justo cuando N usuarios la abren a la vez (p. ej. un lugar compartido en
 * redes), SOLO UNO ejecuta las lecturas y los demás esperan la misma promesa.
 * Las conexiones a la base no se multiplican en los picos.
 */
const detailInflight = new Map<string, Promise<Record<string, unknown> | null>>();

/**
 * Contador de lecturas reales a la DB desde que arrancó la instancia.
 * Expuesto como header X-Detail-DB-Reads: el número NO sube cuando las
 * fichas se sirven de memoria o cuando varias coinciden en single-flight.
 */
let dbReads = 0;

/**
 * Consultas y armado del body del detalle (SIN caché — la orquesta
 * loadDetailBody). Devuelve null si el lugar no es visible al público
 * (no existe, PENDING o REJECTED): el público solo ve contenido validado.
 */
async function buildDetailBody(id: string): Promise<Record<string, unknown> | null> {
  dbReads += 1;
  const place = await db.singularPlace.findUnique({
    where: { id },
    // SIN imageUrl ni photos.url: los base64 pueden pesar 150 KB por fila.
    select: {
      id: true,
      name: true,
      description: true,
      category: true,
      lat: true,
      lng: true,
      address: true,
      tips: true,
      featured: true,
      city: true,
      state: true,
      status: true,
      active: true,
      coverInline: true,
      updatedAt: true,
      photos: {
        // Galería pública del lugar (fotos aprobadas y NO apartadas en el
        // baúl, en el orden que el equipo definió; order 0 = portada).
        where: { status: "APPROVED", archived: false },
        orderBy: [{ order: "asc" }, { createdAt: "asc" }],
        select: { id: true, inline: true, createdAt: true },
      },
      reviews: {
        where: { status: "APPROVED", flagged: false },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: {
          id: true,
          authorName: true,
          rating: true,
          comment: true,
          createdAt: true,
          photos: {
            where: { status: "APPROVED" },
            select: { id: true, inline: true, createdAt: true },
          },
        },
      },
    },
  });

  if (!place || place.status !== "APPROVED" || !place.active) {
    return null;
  }

  // Portada: inline → ruta API; normal → segunda lectura barata. La URL
  // SIEMPRE pasa por placeCoverUrl, que además detecta base64 con bandera
  // desincronizada y lo sirve por la API (nunca base64 crudo al cliente).
  const rawCover = place.coverInline
    ? null
    : (
        await db.singularPlace.findUnique({
          where: { id },
          select: { imageUrl: true },
        })
      )?.imageUrl ?? null;
  const coverUrl = placeCoverUrl(place.id, rawCover, place.coverInline, place.updatedAt);

  // Fotos no inline (estáticas/https): una sola segunda lectura para todas.
  const nonInlineIds = [
    ...place.photos.filter((p) => !p.inline).map((p) => p.id),
    ...place.reviews.flatMap((r) => r.photos.filter((p) => !p.inline).map((p) => p.id)),
  ];
  const staticUrls = new Map<string, string>();
  if (nonInlineIds.length > 0) {
    const raws = await db.photo.findMany({
      where: { id: { in: nonInlineIds } },
      select: { id: true, url: true },
    });
    for (const r of raws) if (r.url) staticUrls.set(r.id, r.url);
  }

  const ratings = place.reviews.map((r) => r.rating);
  const ratingCount = ratings.length;
  const ratingAvg =
    ratingCount > 0
      ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratingCount) * 10) / 10
      : null;

  const galleryUrls = place.photos.map((p) => ({
    id: p.id,
    url: photoImageUrl(p.id, staticUrls.get(p.id) ?? null, p.inline, p.createdAt)!,
  }));

  // ¿La galería aprobada ya contiene la imagen de la portada? Comparar URLs
  // ligeras NO puede responderlo: la portada expone /api/images/place/[id] y
  // su fila de galería /api/images/photo/[id] — entidades distintas para la
  // MISMA imagen, así que la comparación por string fallaba y la ficha pública
  // mostraba la portada dos veces en el carrusel (defecto del 19 nov 2026).
  // La identidad se decide EN LA BASE con un EXISTS que cruce la fila real:
  // transfiere un booleano, jamás el base64 de la portada.
  let coverInGallery = false;
  if (coverUrl && place.photos.length > 0) {
    const rows = await db.$queryRaw<{ present: number | boolean }[]>`
      SELECT EXISTS (
        SELECT 1
        FROM "Photo" p
        JOIN "SingularPlace" s ON s."id" = p."placeId"
        WHERE p."placeId" = ${id}
          AND p."url" = s."imageUrl"
          AND p."status" = 'APPROVED'
          AND p."archived" = false
      ) AS present`;
    coverInGallery = Boolean(Number(rows[0]?.present ?? 0));
  }

  const body = {
    place: {
      id: place.id,
      name: place.name,
      description: place.description,
      category: place.category,
      // Guía + servicios esenciales sugeribles (Farmacia, Gasolinera…).
      categoryLabel: categoryLabel(place.category),
      lat: place.lat,
      lng: place.lng,
      address: place.address,
      imageUrl: coverUrl,
      // Galería: la portada (imageUrl) va primero SOLO si ninguna foto de la
      // galería es la misma imagen (p. ej. portadas de filas históricas que no
      // tienen fila propia en la galería).
      photos: [
        ...(coverUrl && !coverInGallery ? [{ id: "cover", url: coverUrl }] : []),
        ...galleryUrls,
      ],
      tips: place.tips,
      featured: place.featured,
      city: place.city,
      state: place.state,
      ratingAvg,
      ratingCount,
    },
    reviews: place.reviews.map((r) => ({
      id: r.id,
      authorName: r.authorName,
      rating: r.rating,
      comment: r.comment,
      createdAt: r.createdAt.toISOString(),
      photos: r.photos.map((p) => ({
        id: p.id,
        url: photoImageUrl(p.id, staticUrls.get(p.id) ?? null, p.inline, p.createdAt)!,
      })),
    })),
  };
  return body;
}

/**
 * Orquestador de lectura del detalle: caché en memoria → single-flight → DB.
 * Máximo 1 lectura de DB por minuto por instancia y por lugar. Los 404 (lugar
 * no visible) NO se cachean, pero la lectura sí queda deduplicada en curso.
 */
async function loadDetailBody(id: string): Promise<Record<string, unknown> | null> {
  let inflight = detailInflight.get(id);
  if (!inflight) {
    inflight = (async () => {
      try {
        const body = await buildDetailBody(id);
        if (body) {
          // Higiene del mapa de caché: si crece mucho, expulsa las vencidas.
          if (detailCache.size > 100) {
            for (const [k, v] of detailCache) {
              if (Date.now() - v.ts > DETAIL_CACHE_TTL) detailCache.delete(k);
            }
          }
          detailCache.set(id, { ts: Date.now(), body });
        }
        return body;
      } finally {
        detailInflight.delete(id);
      }
    })();
    detailInflight.set(id, inflight);
  }
  return inflight;
}

/**
 * GET /api/places/[id] → detalle público de un lugar + reseñas APROBADAS
 * (con sus fotos aprobadas). Las reseñas reportadas por usuarios (flagged,
 * mecanismo "Reportar reseña" de la política UGC de Google Play) se excluyen
 * mientras el equipo las revisa. Si el lugar está PENDING/REJECTED responde
 * 404: el público solo ve contenido validado por el equipo RutaViva.
 *
 * Blindaje de transferencia: las fotos inline (base64) NUNCA se leen de la DB
 * aquí — solo sus ids + flags; el JSON expone rutas /api/images/... que sirven
 * la imagen convertida a WebP con caché inmutable. Solo las fotos con URL
 * normal (estática/https, ≤ 2000 chars) se leen en una segunda pasada.
 */
export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;

    const hit = detailCache.get(id);
    if (hit && Date.now() - hit.ts < DETAIL_CACHE_TTL) {
      const cached = NextResponse.json(hit.body);
      cached.headers.set("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");
      cached.headers.set("X-Detail-DB-Reads", String(dbReads));
      return cached;
    }

    const body = await loadDetailBody(id);
    if (!body) {
      return NextResponse.json({ error: "Lugar no encontrado" }, { status: 404 });
    }

    const res = NextResponse.json(body);
    res.headers.set("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");
    res.headers.set("X-Detail-DB-Reads", String(dbReads));
    return res;
  } catch (err) {
    console.error("[api/places/[id] GET]", err);
    return NextResponse.json({ error: "No se pudo cargar el lugar" }, { status: 500 });
  }
}
