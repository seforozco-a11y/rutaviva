# RutaViva

**Guía turística móvil de Manzanillo, Colima, México** — descubre lugares singulares y los servicios esenciales cerca de ti, con reseñas moderadas y mapa GPS en tiempo real.

<p align="center">
  <a href="#características">Características</a> ·
  <a href="#stack">Stack</a> ·
  <a href="#arquitectura">Arquitectura</a> ·
  <a href="#seguridad">Seguridad</a> ·
  <a href="#desarrollo-local">Desarrollo local</a>
</p>

> 🚀 **App en producción:** https://rutaviva-seven.vercel.app — web app instalable (PWA) y app Android (`com.rutaviva.colima`, Capacitor) disponible para Google Play.

## Características

- **Mapa GPS interactivo (Leaflet)** con pines personalizados por categoría y curva de escala por zoom: lugares singulares (playas, miradores, monumentos, mercados…) sobre el catálogo curado, y **servicios esenciales en vivo** (farmacias, gasolineras, tiendas, bares, hospitales, hoteles) consultados directamente a OpenStreetMap/Overpass desde el navegador, con espejos de respaldo y proxy best-effort.
- **Chips de filtro ordenados por conteo en el área**: la fila «Cerca de mí | Gastronomía | Farmacias | …» se recalcula según el número de lugares de cada categoría alrededor del usuario; los chips de servicio fusionan el catálogo propio con los resultados en vivo de OSM.
- **Buscador difuso «como suena»**: encuentra un lugar aunque lo escribas mal o como lo escuchaste — normaliza acentos, sustituciones fonéticas (v/b, z/s, ll/y), transposiciones (Damerau-Levenshtein) y muletillas. Batería de regresión con 44 casos reales (`bun scripts/test-fuzzy.ts`).
- **Reseñas de viajeros** con fotos (compresión cliente, hasta 1280 px), calificación 1–5 estrellas y lightbox — todo pasa por **moderación previa**; nada se publica directo.
- **Reporte de contenido** (requisito UGC de Google Play): cualquier reseña puede reportarse in-app; se oculta de inmediato y entra a la cola del admin para descartar o rechazar.
- **Sugerir un lugar** con crédito al autor y foto — entra como propuesta pendiente al panel de administración.
- **Panel de administración** (login por PIN): dashboard con stats, cola de validación con checklist de formatos en vivo, gestión de lugares (destacar/editar/eliminar), moderación de reseñas y reportes, alta directa de lugares.
- **PWA instalable** (manifest standalone portrait) y **APK Android** vía Capacitor 8 que carga el mismo backend: web y app siempre sincronizadas sin recompilar.
- **CI GitHub Actions**: en cada push a `main` genera AAB + APK firmados con el keystore desde secrets.

## Stack

| Capa | Tecnología |
|---|---|
| Frontend | Next.js (App Router) · React · TypeScript · Tailwind CSS + shadcn/ui · Leaflet |
| Backend | Next.js API Routes (serverless-friendly, sin escrituras a disco en runtime) |
| Datos | Prisma ORM — SQLite en desarrollo · PostgreSQL (Neon) en producción; fotos como data URLs servidas por API |
| Móvil | Capacitor 8 (plugins: Geolocation, SplashScreen, App) |
| Infra | Vercel (producción) · GitHub Actions (CI del AAB) · OpenStreetMap/Overpass (POIs en vivo) |

### Fuentes de datos del catálogo

El catálogo propio de lugares singulares se alimenta de tres fuentes: la **captura del equipo RutaViva** (alta manual vía panel), **OpenStreetMap** (© OpenStreetMap contributors, ODbL 1.0) y el **DENUE** de INEGI (datos públicos; INEGI, DENUE). Las cargas masivas se hacen con importadores idempotentes (`scripts/import-*.ts`) que corren en cada deploy y solo insertan lo que falta, con deduplicación por nombre normalizado/distancia y similitud LCS (`scripts/build-categorias-excel.py` documenta el mapeo del Excel de categorías DENUE+OSM).

## Arquitectura

```
┌──────────────────────────────────────────────────────────┐
│                 APK Android (Capacitor)                  │
│                 PWA (navegador móvil)                    │
└──────────────────────────┬───────────────────────────────┘
                           │  HTTPS
                           ▼
┌──────────────────────────────────────────────────────────┐
│         Backend Next.js desplegado en Vercel             │
│  ┌──────────────┐  ┌──────────────┐  ┌────────────────┐  │
│  │ /api/places  │  │ /api/reviews │  │ /api/nearby    │  │
│  │ /api/images  │  │ /api/reports │  │  (proxy Over-  │  │
│  │ /api/admin/* │  │              │  │   pass)        │  │
│  └──────┬───────┘  └──────┬───────┘  └────────┬───────┘  │
└─────────┼─────────────────┼───────────────────┼──────────┘
          ▼                 ▼                   ▼
   ┌──────────────┐   Moderación previa   OpenStreetMap
   │ PostgreSQL   │   (cola del admin)    (Overpass API,
   │ (Neon)       │                        espejos con
   │ Prisma       │                        reintentos)
   └──────────────┘
```

- **Un solo backend**: la web y la APK consumen las mismas API routes — agregar un lugar o municipio = insertar datos, sin tocar código.
- **Gobernanza de contenido**: usuario propone/reseña → validación del equipo en el panel → publicación. Los formatos (nombre, descripción, categoría, ubicación, foto) se validan en cliente y servidor (`src/lib/server/moderation.ts`).

## Seguridad

- 🔒 **Fail closed en producción**: el panel admin no tiene credenciales de respaldo en el código público — sin `ADMIN_PIN`/`ADMIN_SECRET` definidos, el login queda inhabilitado por diseño (`src/lib/admin-auth.ts`, batería en `scripts/test-admin-failclosed.ts`).
- 🍪 Sesión del admin: cookie httpOnly firmada con HMAC-SHA256, rotación cada 12 h, comparación en tiempo constante.
- 🛡️ Anti fuerza bruta en login y rate limiting por IP pseudonimizada (hash HMAC truncado — nunca la IP en claro, coherente con la política de privacidad).
- ✅ Moderación previa de todo el UGC + reporte in-app de reseñas (requisitos de Google Play).
- 🔑 Cero secretos en el repo: credenciales solo como variables de entorno (Vercel / GitHub Secrets). Plantilla en [`.env.example`](.env.example).

¿Encontraste una vulnerabilidad? Lee [`SECURITY.md`](SECURITY.md) — reporta por el canal privado de GitHub, no abras un issue público.

## Desarrollo local

Requisitos: [Bun](https://bun.sh) (o Node 20+ con npm), y opcionalmente Android Studio + JDK 17 para la APK.

```bash
bun install                # instala dependencias y genera el cliente Prisma
cp .env.example .env       # valores locales (SQLite; PIN y secreto de desarrollo)
bun run db:generate        # cliente Prisma
bun prisma/seed.ts         # catálogo demo idempotente de Manzanillo
bun run dev                # http://localhost:3000
```

Scripts útiles:

```bash
bun scripts/test-fuzzy.ts            # batería del buscador difuso (44 casos)
bun scripts/test-admin-failclosed.ts # batería del fail-closed del panel admin
bun run lint                         # ESLint
bun run cap:sync                     # sincroniza la web al proyecto Android
bun run cap:assets                   # regenera íconos/splash desde assets/
```

> La app es **agnóstica de ciudad**: el catálogo vive en la base de datos; expandir a otro municipio es insertar datos, no escribir código.

## Estado y roadmap

- ✅ Producción en línea (web + APK) con catálogo real de Manzanillo.
- 🚧 Expansión a los 10 municipios de Colima · fotos en la nube · iOS · modo offline (service worker).

---

© 2026 RutaViva — Todos los derechos reservados. Ver [LICENSE](LICENSE). El código se muestra públicamente con fines de demostración; su reutilización requiere autorización.
