# RutaViva · Estado del proyecto (documento de continuidad)

> **Guardado el:** sesión de 2-dic 2026 (tarde) — **✅ CHIPS DEL MAPA EN UN SOLO ORDEN POR CONTEO EN EL ÁREA — EN PRODUCCIÓN Y VERIFICADO (commits `c56400c`+`ab74b89`, deploy `dpl_6BBuM9S7DVL7x6cXjLryPTBypWcZ` READY ~50 s, token 15 → rutaviva-seven.vercel.app HTTP 200):** petición de la usuaria («no me pongas los "botones" de estos lugares como los primeros, ya que me los pones junto de "Cerca de mí"» + su regla del 17-nov reconfirmada: orden por NÚMERO DE LUGARES DE LA CATEGORÍA EN EL ÁREA — ej. 6 Gastronomía, 5 Farmacia, 3 Playa, 2 Parque, 1 Monumento → Gastronomía → Farmacia → Playa → Parque → Monumento). CAUSA: la fila tenía dos órdenes separados (6 servicios SIEMPRE primero con `servicesByProximity`, 11 categorías después) y su catálogo creció a 91 lugares (45 gastronomía…). FIX: UNA SOLA FILA mezclada — nueva `chipsByAreaCount(places, serviceByType)` en geo.ts reemplaza ambas funciones: cuenta catálogo a ≤1 km (incluye lugares publicados de categorías de servicio) + escaneo OSM en vivo; cerca desc → total desc → orden base estable; con Overpass caído el catálogo sostiene el orden. E2E dev EXACTO en ambos escenarios (sin escaneo: servicios al final; con mock: Tiendas→Farmacias→Bares→Hoteles→Monumento→Plaza→Gastronomía→Gasolineras intercalados). E2E PRODUCCIÓN (91 lugares reales): chips **Cerca de mí | Gastronomía | Monumento | Bares | Plaza histórica | Playa | Servicios Públicos | Farmacias | Parque | …** — Gastronomía PRIMERA, servicios intercalados; chip Farmacias → SUS 4 farmacias del catálogo al instante + nota suave de Overpass caído (peor caso real resuelto); Gastronomía → sus 10 más cercanas (Mercado Municipal, La Michoacana, Entamalados Don Gil…); «Cerca de mí» intacto; 0 errores; lint limpio. Capturas .zscripts/prod-chips-conteo.png y dev-chips-conteo.png. GPS del headless denegado (limitación del método; en su teléfono con GPS activo el conteo se calcula desde SU ubicación — El Colomo: Gastronomía 5 cerca). ⏮ **ANTES (1-dic madrugada): FIX EN PRODUCCIÓN Y VERIFICADO (commit `37ac299`, deploy `dpl_GzPhXSoxrn4ARYkBjap78tasWPPc` READY ~60 s → rutaviva-seven.vercel.app): EL CHIP DE UN SERVICIO NO MOSTRABA LOS LUGARES PUBLICADOS DE ESA CATEGORÍA (reporte de la usuaria con 2 capturas, El Colomo) — al tocar «Farmacias» su «Farmacia del …» (cargada como lugar) DESAPARECÍA y, con Overpass lento/caído en la red del teléfono, el mapa quedaba colgado en «Buscando farmacias cerca…» sin nada; con «Cerca de mí» la farmacia sí aparecía. CAUSA (o/o en 2 capas): map-canvas renderizaba `serviceOverlay ? servicePlaces : visiblePlaces` (el catálogo se ocultaba entero con un servicio activo) y la franja solo mostraba serviceByType (Overpass); retry:1 duplicaba la espera (~1 min). FIX: FUSIÓN — el chip de servicio muestra SIEMPRE los lugares del catálogo de su misma categoría (p.category === service.id) + los resultados en vivo de OSM, intercalados por cercanía, en mapa (2 capas) y franja (stripItems, tarjeta singular con descripción + tarjeta OSM con badge de servicio), y en la pestaña Servicios de la lista (ServiceRow fusionado, «N cerca de ti · buscando más…», abrir uno del catálogo abre la ficha singular completa). Estados: «Buscando X cerca…» solo si no hay nada que mostrar; Overpass caído → nota suave inline con Reintentar si hay contenido, aviso completo solo si no; retry del escaneo 1→0. E2E dev completo (sandbox sin Overpass = red débil simulada + mock para el caso feliz): farmacia del catálogo instantánea con Overpass muerto, franja Benavides 61m → Guadalajara 79m → Farmacia del Colomo E2E 178m → Similares 291m con mock, 5 pines carmesí, ficha singular desde franja y lista, «Cerca de mí» intacto (14 pines), aviso completo con catálogo vacío; lugar de prueba eliminado; lint limpio. E2E PRODUCCIÓN: franja fusionada Benavides 61m → Guadalajara 79m → Similares 291m → del Bordo → **Farmacia Dr Simi (catálogo, 5.3 km) → Farmacia del Dr Simi → Farmacias Dr Simi**, 7 pines carmesí (4 OSM + 3 del catálogo real), ficha singular abre, 0 errores — el escenario EXACTO de la usuaria resuelto. Capturas .zscripts/prod-farmacias-fusion.png y dev-*.png. — **✅ ANTES (mismo día): AJUSTES FINOS DE SERVICIOS EN PRODUCCIÓN (sha `d8dc6c8`, deploy `dpl_Hb2EpQB8rpiq5AG7ofoFdWN6DjnW` READY ~40 s → rutaviva-seven.vercel.app HTTP 200): ① CHIPS DE SERVICIOS EN LA VENTANA LUGARES — la pestaña Singulares filtra por Farmacia/Gasolinera/Tienda/Bar/Hospital/Hotel con los MISMOS chips que la guía (los lugares publicados como servicio ya eran visibles pero no había chip para filtrarlos, ej. «Farmacia del Dr Simi» — verificado en producción: filtro Farmacia → «Farmacia Dr Simi · a 5.3 km») — ② CATEGORÍA NUEVA «HOTEL» (#92400e, icono cama BedDouble de lucide; tourism=hotel en OSM): 6.º chip de servicio del mapa (escaneo combinado lo incluye solo), chip de filtro en Lugares, categoría sugerible en el formulario y admin; E2E prod: chip Hoteles en 4.ª posición del orden por cercanía, 2 pines #92400e con cama blanca, franja «Marino 123 m → Puerto 618 m», ficha, lista «Hoteles 2 cerca de ti»; EXTENSIBLE — la usuaria irá anexando más en el futuro y añadir otra = 1 línea en COMMON_TYPES/MAP_SERVICE_IDS/SERVICE_PLACE_CATEGORIES + su visual en service-visual.ts — ③ FORMULARIO «SUGERE UN LUGAR» PLANO: sin los grupos «Lugares de la guía»/«Servicios esenciales», 17 categorías en una sola lista (add-place-form + place-fields-form del admin; verificado en producción: 17 opciones, trigger Hotel, cero etiquetas de grupo). Lista Servicios prod fiel: Tiendas 6, Bares 3, Farmacias 4, Conveniencia 4, Súper 2, Hospitales 1, Gasolineras 1, Hoteles 2, Cajeros/Comida 0 con estado vacío elegante. 0 errores página/consola, sin contaminar el catálogo. LECCIONES: (a) el parche window.fetch fiel a Overpass divide el body POR LÍNEA — cada línea del bloque de unión `( \n ["k"="v"] \n ["k2"="v2"] \n )` es un OR; dividir por «;» produce AND y falsos «Tiendas 0/Bares 0»; (b) la caché de módulo de nearby-client (TTL 5 min en globalThis.__rvNearbyCache) sobrevive entre pestañas en el mismo contexto: para re-verificar, RECARGAR y parchar ANTES de abrir la pestaña. **Sesión 1-dic (noche, en dev):** misma petición completada con E2E dev (chips+filtro Hotel con lugar de prueba eliminado, mapa 6 servicios con desempate, lint limpio, 0 errores). **Sesión 30-nov (madrugada, ya en producción):** ① PINES DE SERVICIO CON IMAGEN (adiós puntos `.rv-dot`: el MISMO pin `.rv-pin` de los singulares, 30px, curva de zoom aprobada, color del servicio + icono blanco; fuente única `service-visual.ts`) · ② chip «HOSPITALES» #dc2626 · ③ chips de servicio ordenados por cercanía (`servicesByProximity`) con ESCANEO COMBINADO `fetchServiceScan` (1 consulta Overpass para todos los tipos) · ④ servicios sugeribles. Deploy `dpl_DrjhDpjwaEqJADeszZcXQmHDinke` READY (sha `6f233aa`, token `vcp_5Q9Y…` que no lista proyectos pero SÍ crea deploys vía gitSource sin teamId) + E2E producción completo (chips ordenados 5/4/2/1/0, pines con SVG, franja 61m→652m, lista con filtrado fiel, 0 errores). LECCIÓN: `agent-browser network route` SÍ cruza origen CON `--allow-origin <origen>` (sin la flag muere por CORS); para la lista por tipo mockear con filtrado según los selectores del body (fetchNearbyPlaces etiqueta por tipo pedido sin re-chequear tags — Overpass real filtra server-side).
>
> **Sesión previa (30-nov):** **HITO: ACCESO A PRODUCCIÓN DE PLAY CONCEDIDO (correo 29-nov)** → lanzar 1.0.6 v7 en Producción (biblioteca + notas es-419 + Iniciar lanzamiento). Además **PINES ESCALABLES 9.ª ronda EN PRODUCCIÓN** (deploy `dpl_HCQHvykRaQxSdwshVqyeMYNM6a7V` READY → alias rutaviva-seven.vercel.app · sha `78f2694`): la usuaria aprobó la 8.ª pero con pocos lugares el mapa se ve vacío — pidió **TÉRMINO MEDIO EXACTO** entre la curva de la 7.ª (techo 1.5, −0.40/nivel) y la 8.ª (techo 1.0, −0.16/nivel): **techo 1.25 en zoom ≥18** · tramo 14≤z<18 a −0.155/nivel (**17→1.145 · 16→0.99 · 15→0.835 · 14→0.68**) · z<14 a −0.28/nivel (**13→0.40**) · suelo 0.075; **desaparición INTACTA** (1.0 hasta zoom 13, desvanecido 13→12.5, desaparecen en 12.5 — aprobada en la 6.ª ronda). NOTA: cuando el catálogo de lugares crezca, volver a la curva de la 8.ª ronda (documentada en PinScaleController). Pin invisible no captura toques (regla `.leaflet-container .leaflet-marker-icon.rv-icon` vence a leaflet-interactive; el dispatch sintético del E2E ignora pointer-events — limitación conocida del método, el toque real sí los respeta). Verificado E2E dev y PRODUCCIÓN (72 pines, curva medida nivel por nivel contra el z real de los tiles: 18→1.250 · 17→1.145 · 16→0.990 · 15→0.835 · 14→0.680 · 13→0.400/1.0 · 12→0.120/0.0/none; pasada limpia tras recarga, clic en pin visible a z14 abre ficha «El Palmar»; 0 errores página/consola; lint limpio). Token Vercel reenviado por la usuaria y guardado chmod 600 (el sandbox lo borra repetidamente). Lecciones: el sandbox RESTAURA/RECREA commits (rebase tras divergencia non-fast-forward); Turbopack cachea CSS en disco (fix: rm -rf .next + reinicio); cascada leaflet-interactive (fix: especificidad + contenedor). Buscador «como suena» en producción (24-nov).
>
> **⚡ SERVICIOS ESENCIALES EN EL MAPA (30-nov 2026, petición de la usuaria — la portada promete «todo lo esencial: farmacias, gasolineras, tiendas y más»):** 4 chips PROPIOS tras «Cerca de mí» — **Farmacias (#e11d48) · Gasolineras (#57534e) · Tiendas (#0d9488, convenience+supermarket unificados) · Bares (#7c3aed, bar+pub)** — activan UNA consulta Overpass en vivo (fetchNearbyPlaces, caché compartida con la pestaña Servicios vía queryKey ["nearby", id]) cuyos puntos `.rv-dot` SUSTITUYEN a los pines y escalan/desvanecen con la MISMA curva aprobada (`.rv-dot-scale`, transform-origin centro 9px); franja inferior muestra hasta 10 tarjetas (badge + icono lucide + distancia) con ficha kind:"common"; filtros de categoría y servicio son MUTUAMENTE EXCLUYENTES y «Cerca de mí» limpia ambos (svcFilter separado de filter en rutaviva-app). **EN PRODUCCIÓN** (deploys `dpl_A8LGD45azwvgoxBSuotSABN9hChz` + espejos `b797984` + `/api/overpass-status` `d15df05`). **ARQUITECTURA OVERPASS (lección clave): Overpass limita por IP — las IPs compartidas de Vercel reciben 406/429 de los 3 espejos (diagnosticado con /api/overpass-status), por lo que el camino CONFIABLE es el DIRECTO del navegador del usuario (queryOverpass → espejos en orden: overpass-api.de → kumi.systems → private.coffee, 12 s c/u); el proxy /api/nearby es respaldo best-effort.** E2E producción del camino real del cliente: Farmacias 5 puntos+tarjetas+ficha, Bares 3 puntos morados ordenados, 0 errores. En el sandbox no hay salida a Overpass → probado con stub de window.fetch (agent-browser network route NO intercepta cross-origin). Lección reconfirmada: Turbopack sirve CSS viejo de caché de disco → rm -rf .next + reinicio.
> **Objetivo de este documento:** que cualquier sesión futura retome el proyecto exactamente donde quedó, sin rehacer trabajo.
>
> **⚡ SITUACIÓN ACTUAL (24-nov 2026):** **PRODUCCIÓN EN LÍNEA Y AL DÍA** → https://rutaviva-seven.vercel.app (Next + Neon Postgres iad1 · **38 lugares** moderados). **ÚLTIMO DEPLOY: `dpl_CFWoTmfz1JMNvQJZ4LvZqbkHZoux` · sha `9d1ef28` · target production · READY · alias `rutaviva-seven.vercel.app`**. Contiene el **BUSCADOR DIFUSO «COMO SUENA»** (petición de la usuaria: encontrar un lugar sabiendo solo cómo lo ESCUCHÓ o una parte del nombre): en la **VENTANA DEL MAPA** (`place-finder.tsx`, combobox ARIA con teclado) y en la **VISTA DE LUGARES** (`places-list.tsx`, filtro en vivo). Motor cliente sin llamadas al servidor: `src/lib/fuzzy-search.ts` (normaliza acentos/mayúsculas, clave fonética v/b z/s c/s ll/y h-muda x/s, **Damerau-Levenshtein** — letras intercambiadas «mercdao» cuestan 1 —, nombres pegados «decampos», muletillas de/del/la/el ignoradas, tolera UNA palabra de más «mercado manzanillo», umbral fonético 4+ letras para evitar falsos positivos como «hola»). **Batería de regresión: `bun scripts/test-fuzzy.ts` → 44/44** contra los nombres REALES del catálogo de producción. Verificado E2E dev y PRODUCCIÓN: «mercdao»→Mercado Municipal, «decampos»→Playa De Campos, «polvorrete»→Tortas/Loncheria El Polvorete, «taxolandia»→Tacolandia, «playa de santiago»→Playa Santiago (1.ª), «mercado manzanillo»→Mercado Municipal 1.º, «hola»→vacío; Enter abre la ficha. Lint limpio, 0 errores de consola.
>
> **🚨 NUEVA FORMA DE DESPLEGAR (LEER ANTES DE DESPLEGAR):** ① el **auto-deploy de GitHub NO disparó** con los commits `829b33c`/`9d1ef28` (ningún deployment creado; el último deploy por GitHub fue el `762fa44` del 22-nov) → **desplegar SIEMPRE con `bun scripts/deploy-vercel.ts`** (nuevo script de esta sesión: POST a `/v13/deployments?teamId=team_kHOKJaxDF4lHveDDN7pZvho6` con los archivos de `git ls-files` en línea, excluye docs/android/assets/db, ~183 archivos 4.5 MB, **ya incluye `"target":"production"` y `projectSettings.framework: "nextjs"`**); ② el **CLI de Vercel está BLOQUEADO** con este token de equipo: `--scope=oroxco` y `--scope=team_...` fallan igual con «User not found» (el CLI llama `/v2/user`, que este token no expone; la API REST sí funciona — el token lista proyectos con `?teamId=`); ③ el token de equipo no puede listar equipos (403) pero el slug del equipo es **oroxco** (visible en los claims OIDC de los deployments); ④ REGLA VIEJA que sigue: POST manual a `/v13/deployments` SIEMPRE con `"target":"production"` (el script ya lo trae). Token guardado en `/home/z/.vercel-token` chmod 600 (enviado por la usuaria al abrir esta sesión). Si el token falla (el sandbox suele borrarlo), pedirlo a la usuaria. Investigar en otro momento por qué la integración de GitHub dejó de disparar (no urgente: el script funciona y es más rápido, ~2 min).
>
> **LECCIONES DEL MOTOR DIFUSO (por si se toca de nuevo):** puntaje mínimo `MIN_SCORE = 20`; distancia solo para palabras de 3+ letras (evita «hola»≈«la»); substring fonético y compacto fonético exigen consulta de 4+ letras («ola» ⊂ «takolandia» era falso positivo); con una palabra desconocida permitida se ordena por `avg × cobertura × 0.7` para que gane el lugar que cubre más palabras; muletillas FILLERS ignoradas solo si NO coinciden (si coinciden suman 60). La batería `scripts/test-fuzzy.ts` es la red de seguridad: correrla tras CUALQUIER cambio al motor.
>
> **SIGUIENTE OBJETIVO (Play Console — LANZAR A PRODUCCIÓN):** **① ACCESO A PRODUCCIÓN CONCEDIDO por Google (correo recibido 29-nov)** — «Congratulations! Your app has been granted Google Play production access» para RutaViva (com.rutaviva.colima). **② LANZAR:** Play Console → Producción → Crear versión nueva → «Agregar desde la biblioteca» (1.0.6 v7, ya revisado en la Alpha) → notas `<es-419>Primera versión pública: guía de Manzanillo con mapa GPS, reseñas moderadas y reporte de contenido.</es-419>` → Revisar versión → Iniciar lanzamiento (completo o por fases 10→50→100%; ese envío TAMBIÉN pasa revisión de Google). **③ Verificar Alpha:** fila 1.0.6 v7 «Disponible para verificadores» (si sigue en revisión, la producción no depende de ella). **④ Pendientes menores:** banner "Declara tu condición de comerciante" (solo declaración para app gratuita) · usuaria actualiza celular a 1.0.6 y prueba GPS negando permiso (banner ámbar + «Abrir ajustes») · fase 2 del blindaje (service worker offline, otra sesión). La **EDICIÓN RÁPIDA DESDE EL MAPA** (762fa44), el **buscador «como suena»** (9d1ef28) y los **pines escalables por zoom** (9ae17b0) están en producción. Pasos de Play en `docs/store-assets/PLAY-CHECKLIST.md` (§D). App agnóstica de ciudad; APK Capacitor `com.rutaviva.colima` sin cambios (site remoto — **las mejoras web ya están dentro de la APK sin recompilar**; cerrar/reabrir basta).

---

## 1. Visión confirmada (decisiones del usuario)

| Decisión | Valor confirmado |
|---|---|
| **Nombre de la app** | **RutaViva** |
| **Qué es** | Guía turística móvil para descubrir la ubicación del usuario y lugares "singulares" + servicios comunes (como Google Maps: tiendas de conveniencia, farmacias, gasolineras…) |
| **Plataformas** | Android (APK/AAB para **Google Play Store**) primero; **iOS en el futuro** |
| **Región inicial** | **Manzanillo, Colima, México** (después: los 10 municipios del estado) |
| **Gobernanza de contenido** | ① Solo el **administrador** autoriza que un lugar aparezca en la app. ② Los **usuarios** envían reseñas, referencias y fotos. ③ Todo pasa por **validación previa** ("previa estudio se dará la validación"). ④ Lo aprobado se publica **bajo formatos y principios** definidos. |
| **Escalabilidad** | Agregar un municipio/lugar = insertar datos, sin tocar código |

---

## 2. Qué está construido y VERIFICADO (funciona hoy)

### Aplicación móvil-first (web app / PWA en `/`)
- **Splash "portada viral"** con imagen aérea de la bahía de Manzanillo (generada por IA), badge *"Disponible hoy en Manzanillo, Colima"* y botón de ubicación demo.
- **Mapa interactivo (Leaflet)** con marcadores personalizados: lugares singulares (pines) y servicios comunes (puntos OSM vía Overpass), controles de filtro, franja de tarjetas ordenada por distancia real (Haversine).
- **Geolocalización GPS** con fallback a ubicación demo (Centro Histórico de Manzanillo, 19.0536, -104.3149) si el usuario niega el permiso.
- **Lista de lugares** con búsqueda, segmentado *Singulares / Servicios*, indicador de rating (⭐ 4.8 (12)).
- **Detalle (bottom-sheet)** con foto, distancia, tip, "Cómo llegar", resumen de calificación y **reseñas de viajeros con fotos + lightbox**.
- **Escribir reseña** inline: nombre, estrellas interactivas, comentario, hasta **3 fotos** (compresión cliente, máx 1280px JPEG) → queda **PENDING** con aviso "Tu reseña está en revisión".
- **Sugerir un lugar singular**: formulario con crédito al autor (`suggestedBy`) + 1 foto → **PENDING**, nunca se publica directo.
- **Guía** (panel "about"): stats reales, tarjeta "De Manzanillo a todo Colima" (roadmap de los 10 municipios), "¿Cómo funciona la publicación?" (3 pasos: viajero → equipo → app).
- **PWA**: `manifest.webmanifest` standalone portrait, íconos 192/512/1024, tema esmeralda.

### Empaquetado Android (Capacitor 8) + CI — NUEVO
- **Proyecto `android/` completo** (`com.rutaviva.colima`, appName RutaViva, versionCode 1 / versionName 1.0.0, minSdk 24 / target+compile 36).
- **Arquitectura**: la app nativa carga el backend Next.js desplegado (`server.url` desde env `CAP_SERVER_URL`; default dev = emulador `10.0.2.2:3000` con cleartext). Un solo backend = web + APK siempre sincronizados.
- **Plugins**: `@capacitor/geolocation` (GPS de la portada; permisos ACCESS_FINE/COARSE ya en manifest) y `@capacitor/splash-screen` (splash esmeralda con ícono, 1.8s).
- **Assets generados**: 100 recursos (íconos adaptativos + splash en todas las densidades) desde `assets/icon.png` y `assets/splash.png` (composición sharp en `scripts/cap-assets.ts`, comando `bun run cap:assets`).
- **Firma release**: `android/app/build.gradle` lee `android/keystore.properties` (git-ignorado); sin él, artefacto sin firmar.
- **CI GitHub Actions** (`.github/workflows/android-build.yml`): en cada push a main genera **AAB + APK firmados** con secrets (`CAP_SERVER_URL`, `ANDROID_KEYSTORE_B64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`); sin keystore secreto genera uno temporal SOLO de pruebas. Artefacto descargable: `rutaviva-android`.

### Cumplimiento UGC para Play Store — NUEVO
- **Botón "Reportar"** en cada reseña del detalle → dialog con motivo opcional (≤300) → `POST /api/reviews/[id]/report`.
- Reseña reportada se **oculta del público inmediatamente** (listado y detalle) y aparece en **"Reseñas reportadas"** del panel admin con su motivo → admin puede **Descartar reporte** (vuelve a visible) o **Rechazar reseña**.
- Respuesta de la política UGC de Play: moderación previa ✓ + reporte in-app ✓ + remoción por admin ✓ + reglas visibles ✓.

### Panel de administración (rol admin, en la barra inferior de la app)
- **Login por PIN** (cookie httpOnly firmada con HMAC-SHA256, `timingSafeEqual`).
- **Dashboard** con stats (publicados / por revisar / reseñas).
- **Tab "Por revisar"**: sugerencias con **dialog "Validar y publicar"** + **checklist de formatos en vivo** (nombre, descripción ≥30, categoría, ubicación, foto); reseñas con aprobar/rechazar y visor de fotos; **sección "Reseñas reportadas"** con motivo del reporte y acciones Descartar/Rechazar.
- **Tab "Lugares"**: badges de estado, destacar (featured), editar, eliminar.
- **Tab "Nuevo lugar"**: alta directa APPROVED.
- Al aprobar una sugerencia con foto: se **publica y su foto se promueve a portada**.

### Backend (Next.js API Routes + Prisma/SQLite)
- `GET /api/places` — solo APPROVED+active, orden por cercanía, incluye ratingAvg/ratingCount.
- `GET /api/places/[id]` — detalle + reseñas aprobadas con fotos.
- `POST /api/places` — ya NO publica: crea **sugerencia PENDING** (source USER).
- `POST /api/reviews` — reseña PENDING con hasta 3 fotos (máx 2.6MB c/u, validación).
- `POST /api/reviews/[id]/report` — reporte público anónimo de una reseña (motivo opcional; requisito UGC de Play).
- `GET /api/nearby` — proxy Overpass con caché en memoria 5 min (respaldo del cliente).
- Admin (protegidos): `login|logout|session`, `overview` (stats + colas), `places` (alta directa), `places/[id]` (approve/reject/feature/update/delete), `reviews/[id]` (approve/reject).
- Validadores compartidos en `src/lib/server/moderation.ts`.

### Modelo de datos (Prisma — `prisma/schema.prisma`)
- `SingularPlace`: + `status` (PENDING/APPROVED/REJECTED), `source` (ADMIN/USER), `suggestedBy`, `city` (default "Manzanillo"), `state` (default "Colima").
- `Review`: placeId, authorName, rating 1..5, comment, status, `flagged/flagReason/flaggedAt` (reporte UGC).
- `Photo`: url (dataURL o /images/), placeId?, reviewId?, status.
- Índices y cascadas listos para multi-municipio.

### Estado actual de la base de datos (verificado al guardar)
| Registro | Cantidad |
|---|---|
| Lugares publicados (APPROVED) | **13** (catálogo real de Manzanillo) |
| Sugerencias pendientes (PENDING) | **1** (para poblar la cola del admin) |
| Reseñas aprobadas | **6** (2 con fotos) |
| Reseñas pendientes | **2** |
| Fotos totales | 4 |

### Verificación E2E (hecha con Agent Browser — móvil 390×844 y desktop 1280×800)
- Splash → demo → mapa con marcadores y franja → detalle → reseña con 2 fotos → POST 201 → PENDING en BD. ✔
- Sugerencia de lugar → PENDING. ✔
- Admin: PIN erróneo → "PIN incorrecto"; PIN correcto → dashboard; validar con checklist → publicar → aparece en la app con foto como portada y rating recalculado. ✔
- Cero errores de página en consola; lint limpio (0 problemas); dev.log solo 200s. ✔

### Infraestructura de despliegue — NUEVO (esta sesión)
- **GitHub: COMPLETADO.** Repo público `seforozco-a11y/rutaviva` (rama main). Autorización vía OAuth device flow con el client_id público de gh CLI (scopes repo+workflow; gh CLI no almacena el token por falta de read:org → usar `GH_TOKEN` env o URL autenticada para push).
- **CI del AAB:** tres fallos diagnosticados y corregidos en cadena: ① `android-actions/setup-android@v3` usaba el paquete SDK obsoleto `tools` → paso eliminado (SDK ya viene preinstalado en ubuntu-latest); ② `cap sync` exige `index.html` en webDir → **`webDir: "www"`** con `www/index.html` de respaldo (NO usar public/index.html: sombrearía la ruta `/` de Next); ③ `:app:validateSigningRelease` no hallaba el keystore → **`storeFile` resuelve relativo a `android/app/`**, no a la raíz `android/` → el workflow ahora escribe el .jks en `app/rutaviva-release.jks`. Run de verificación final: 40065285320 (resultado en /tmp/ci-run3.log o en la pestaña Actions).
- **Railway: DESCARTADO por ahora.** Registro de cuentas nuevas pausado oficialmente (incidente en status.railway.com desde 2026-10-23, sin ETA). El kit completo (Dockerfile, railway.toml, scripts/start-railway.sh, docs/RAILWAY.md) queda intacto como plan B cuando reabran.
- **Vercel + Neon: ACTIVO (prod).** Kit pusheado: `scripts/vercel-build.sh` (reescribe datasource a postgresql SOLO en el contenedor de build, prisma generate + db push no destructivo + seed-if-empty + next build; el desarrollo local sigue en SQLite), `vercel.json` (buildCommand + header privacidad), `package.json` con postinstall `prisma generate` + script `vercel-build`. Sin escrituras a disco en runtime (fotos = data URLs en BD) → serverless compatible. Vercel CLI 65.2.0 en el sandbox. Binarios npm globales en `~/.npm-global/bin` (añadir al PATH).
- **Deploy producción (2026-10-25):** https://rutaviva-seven.vercel.app · proyecto Vercel `oroxco/rutaviva` (prj_XbO1kRv2IGWGp5BPG0fRLPaOlRzf) · Neon `neon-charcoal-prism` (iad1) · 3 deploys (el 3° con privacidad real) · seed-if-empty corregido (subproceso) · login admin verificado 200.
- **Keystore producción:** alias `rutaviva`, RSA 2048, 2026→2056 · SHA-256 `C6:4B:2C:D2:0D:1C:05:F6:45:10:E4:2F:AD:49:8A:01:A4:4B:9D:AB:D3:78:48:3C:00:66:9B:B3:FA:0A:D4:A6`. **⚠️ Al reiniciar el sandbox (26-oct) se perdió la copia local** (`~/keystore-backup/`); el keystore vive SOLO en los secrets de GitHub (cifrados, no exportables por API — repo PÚBLICO: jamás exportarlo como artefacto de CI). CI puede seguir firmando sin límite de tiempo. Red de seguridad: al subir el primer AAB, Play App Signing retiene la app key y la upload key pasa a ser reseteable desde Play Console.
- **Credenciales de producción** (archivo `.tmp-auth/produccion-credenciales.txt`, chmod 600, git-ignorado — también muere si el sandbox se reinicia): `ADMIN_PIN=RV•••••• (en envs de Vercel)`, notas del keystore y URLs. El valor del PIN NUNCA en archivos tracked (repo público; verificado por scan).

---

## 3. Acceso y operación

- **URL:** `/` (única ruta; todo es vistas dentro de `src/components/rutaviva/`).
- **PIN del admin (por defecto):** `rutaviva2025` — sobrescribible con env `ADMIN_PIN` (los defaults viven en código porque el boot del sandbox borra `.env`).
- **Servidor dev:** `bun run dev` puerto 3000. **IMPORTANTE en este sandbox:** los procesos lanzados desde tool-calls son segados; usar `scripts/daemon.py` (doble fork + setsid) para mantenerlo vivo.
- **Re-seed demo (idempotente):** `bun prisma/seed.ts`.
- **Servicios comunes (OSM/Overpass):** el sandbox no tiene salida a internet del servidor; el cliente los consulta directo a Overpass (CORS OK) con fallback al proxy `/api/nearby`. En producción con internet real, funcionarán las farmacias/gasolineras/tiendas reales.

---

## 4. Pendiente — Ruta siguiente (orden actualizado tras esta sesión)

**✅ Completado (GitHub + CI + Deploy + AAB):**
1. ~~Repo GitHub + CI AAB~~ ✓ (verde, artefacto con keystore real)
2. ~~Autorizar Vercel~~ ✓ (usuario seforozco-a11y; re-autorizar GitHub vía device flow watcher cuando el token expire)
3. ~~Base Neon~~ ✓ store `neon-charcoal-prism` creada desde el dashboard por el usuario, conectada al proyecto (inyecta DATABASE_URL pooler + POSTGRES_URL_NON_POOLING; CLI/API no lo permiten headless: callback 127.0.0.1)
4. ~~Deploy producción~~ ✓ **https://rutaviva-seven.vercel.app** — envs ADMIN_PIN/ADMIN_SECRET; seed corregido (bug: `await import()` no esperaba la promesa flotante del seed → ahora subproceso; validado con BD temporal); `/api/places` = 13 lugares; admin login 200
5. ~~Secrets CI + keystore~~ ✓ keytool RSA 2048 válido a 2056 (huellas en keystore-backup); secrets `ANDROID_KEYSTORE_B64/PASSWORD`, `ANDROID_KEY_ALIAS=rutaviva`, `ANDROID_KEY_PASSWORD`, `CAP_SERVER_URL=https://rutaviva-seven.vercel.app`; AAB firmado y descargado a `~/play-release/`
6. **Primera tarea del 26-oct (usuario, 5–10 min): probar la APK en su celular.** Tres vías ya explicadas: ① **PWA** (1 min): Chrome → https://rutaviva-seven.vercel.app → "Agregar a pantalla de inicio"; ② **Sideload del APK firmado** (5 min): bajar `<URL-preview>/rutaviva.apk` a la PC (o directo en el teléfono) → transferir por USB (MTP) o WhatsApp/Drive → instalar (permitir "apps desconocidas" para Archivos; Play Protect avisará → "Instalar de todas formas", es normal); misma firma → la versión de Play se instalará encima como actualización; ③ **Pruebas internas de Play** (la oficial, privada) cuando se haga el paso siguiente. APK verificado: 7,321,057 bytes · SHA-256 `8fa60a90…b28c`.
7. **Segunda tarea (5 min): probar el panel admin personalmente** (app → Admin → PIN en envs de Vercel) y **limpiar los 3 registros de demo** del Task 14 si se desea catálogo puro: lugar *"Mirador La Pozahualca"* (APPROVED, ubicación inventada), reseña *"Marisol T."* en Mercado Municipal (APPROVED), *"Prueba Curl"* (REJECTED, ya invisible — solo aparece si se filtra por estado). Todo borrable desde Admin → Lugares (eliminar).
8. **Google Play Console** (requiere al usuario): seguir `docs/store-assets/PLAY-CHECKLIST.md` — crear app "RutaViva: Guía de Manzanillo", AAB desde Actions run 40160381094 (artefacto `rutaviva-android`, usar `bundle/release/app-release.aab`; re-descargable, ver nota de sandbox abajo), privacidad `https://rutaviva-seven.vercel.app/privacidad.html` (YA sin placeholders), pruebas internas (cuenta personal nueva = 12 testers × 14 días en CERRADAS para producción; internas = hasta 100 testers sin espera), IARC/Seguridad de datos con las respuestas del checklist §C.
9. **Después del lanzamiento:** fotos en la nube (hoy dataURLs), expansión Colima, iOS, extras.

> **Notas de sesión (sandbox):** tokens de auth NO persisten entre días — regenerar device codes al retomar. Procesos background sobreviven con `setsid --fork nohup cmd < /dev/null > log 2>&1 &` (nohup simple muere). Flujos OAuth device de GitHub se bloquean con `slow_down` si se encuesta demasiado seguido (usar interval ≥8s y backoff).
> **⚠️ Reinicio del sandbox 26-oct:** el directorio home fue limpiado (se perdieron `~/play-release/`, `~/keystore-backup/`, Vercel CLI), pero el proyecto, `.tmp-auth/` (token GH vigente) y el repo sobrevivieron. `gh` CLI NO está instalado → usar `curl` + REST API con `GH_TOKEN=$(cat .tmp-auth/gh-token)`. **Re-descargar APK/AAB del CI:** artefacto 12586187151 (run 40160381094, expira 2027-01-23) → `curl -sL -H "Authorization: Bearer $GH_TOKEN" -o art.zip https://api.github.com/repos/seforozco-a11y/rutaviva/actions/artifacts/12586187151/zip && unzip art.zip` → copiar APK a `public/rutaviva.apk` para volver a servirlo. Si el token GH expiró: reactivar watcher `.tmp-auth/gh-watch.sh` (device flow). Vercel CLI: reinstalar solo si se necesita redeploy (`bunx vercel login`).

## 5. Mapa rápido de archivos clave

```
capacitor.config.ts        → config Capacitor 8 (appId com.rutaviva.colima, server.url)
android/                   → proyecto Android nativo (firma en app/build.gradle)
.github/workflows/         → android-build.yml (AAB firmado en CI)
assets/ + scripts/cap-assets.ts → fuente de íconos/splash Android
src/components/rutaviva/   → splash, map-canvas, map-view, places-list, place-detail-sheet,
                             add-place-form, photo-upload, photo-lightbox, bottom-nav,
                             about-panel, rutaviva-app (orquestador), admin/ (panel+formulario)
src/app/api/               → places, reviews (+report), nearby, admin/* (login/session/overview/places/reviews)
src/lib/                   → geo, place-types, admin-auth, image-client, nearby-client, db,
                             server/moderation (validadores de formatos)
prisma/schema.prisma       → SingularPlace, Review (+flagged), Photo
prisma/seed.ts             → 13 lugares de Manzanillo + reseñas demo + cola pendiente
public/                    → icon-*, hero-manzanillo.png, manifest.webmanifest, images/places|reviews
docs/PLAY-STORE.md         → guía completa de publicación en Google Play
docs/RAILWAY.md            → plan B de hosting (Railway) para cuando reabra registros
scripts/vercel-build.sh    → build Vercel: switch postgresql + db push + seed + next build
vercel.json                → buildCommand Vercel + header de privacidad.html
www/index.html             → webDir de Capacitor (respaldo del APK; cap sync lo exige)
.tmp-auth/                 → credenciales de producción + token GH (git-ignorado; muere si el sandbox se reinicia)
public/rutaviva.apk        → APK firmado servido para sideload (git-ignorado; re-descargar del CI si falta)
scripts/daemon.py          → forma correcta de mantener procesos vivos en el sandbox
worklog.md                 → bitácora técnica detallada por tarea
```

---

*Detalle técnico completo de cada tarea en `worklog.md` (Tasks 1–5, verificación E2E incluida).*
