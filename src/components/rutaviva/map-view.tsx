"use client";

import Image from "next/image";
import dynamic from "next/dynamic";
import { useRef, useState } from "react";
import {
  AlertTriangle,
  Loader2,
  LocateFixed,
  MapPin,
  Settings,
  X,
} from "lucide-react";
import { ensureLocationPermission, isNativeApp, openAppSettings, openLocationSettings } from "./gps";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  MAP_SERVICES,
  SINGULAR_CATEGORIES,
  categoriesByProximity,
  formatDistance,
  mapServiceById,
  servicesByProximity,
  type MapServiceId,
  type SingularCategoryId,
} from "@/lib/geo";
import { categoryVisual } from "@/lib/category-visual";
import { ScrollHint } from "./scroll-hint";
import { CategoryIcon } from "./category-icon";
import { ServiceIcon } from "./service-icon";
import { PlaceFinder } from "./place-finder";
import type {
  Coordinates,
  NearbyPlaceDTO,
  PlaceDetail,
  SingularPlaceDTO,
} from "@/lib/place-types";
import type { ServiceScan } from "@/lib/nearby-client";
import type { MapFocus, ServiceOverlay } from "./map-canvas";

/** Leaflet solo en el navegador (evita errores de SSR). */
const MapCanvas = dynamic(() => import("./map-canvas").then((m) => m.MapCanvas), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center bg-emerald-50/60">
      <div className="flex flex-col items-center gap-2 text-emerald-700">
        <Loader2 className="h-7 w-7 animate-spin" aria-hidden />
        <p className="text-sm font-medium">Cargando mapa…</p>
      </div>
    </div>
  ),
});

/**
 * Filtro del mapa de inicio: una categoría de lugar singular concreta
 * (playa, mirador, monumento…) o null para mostrar TODAS las categorías.
 *
 * 30-nov-2026 — VUELVEN los servicios esenciales de OpenStreetMap al mapa
 * (la portada promete «encuentra todo lo esencial: farmacias, gasolineras,
 * tiendas y más»): viven en chips PROPIOS (Farmacias, Gasolineras, Tiendas,
 * Bares) manejados por `serviceFilter`, SEPARADO de este filtro de
 * categorías — ambos estados son mutuamente excluyentes y lo garantiza el
 * padre al cambiar cualquiera de los dos.
 */
export type MapFilter = SingularCategoryId | null;

/** Por qué la app está en modo demo en vez de GPS real. */
export type GpsProblem = "denied" | "off" | "timeout";

/* ==================== Apertura de tarjetas: tap y gesto ==================== */

function openSingular(p: SingularPlaceDTO, onSelect: (d: PlaceDetail) => void) {
  onSelect({
    kind: "singular",
    id: p.id,
    name: p.name,
    lat: p.lat,
    lng: p.lng,
    distanceKm: p.distanceKm,
    category: p.category,
    categoryLabel: p.categoryLabel,
    description: p.description,
    address: p.address,
    tips: p.tips,
    imageUrl: p.imageUrl,
  });
}

/**
 * Abre la ficha de un servicio esencial OSM (kind "common", con su color e
 * id de servicio para el icono representativo del badge).
 */
function openCommon(
  n: NearbyPlaceDTO,
  svc: { id: string; label: string; color: string },
  onSelect: (d: PlaceDetail) => void
) {
  onSelect({
    kind: "common",
    id: n.id,
    name: n.name,
    lat: n.lat,
    lng: n.lng,
    distanceKm: n.distanceKm,
    categoryLabel: svc.label,
    color: svc.color,
    serviceId: svc.id,
  });
}

/** Marca de tiempo del último despliegue por gesto; evita un "click fantasma" tras el arrastre. */
let lastSwipeOpenAt = 0;

function swipeJustOpened() {
  return Date.now() - lastSwipeOpenAt < 700;
}

/**
 * Gesto "dedo hacia arriba" sobre una tarjeta emergente: si el arrastre es
 * predominantemente vertical hacia arriba (>=48px), despliega la hoja de
 * detalle. El tap normal sigue funcionando y el scroll horizontal de la
 * franja no se ve afectado (con touch-action pan-x el gesto vertical no
 * compite con el carrusel).
 */
function swipeUpHandlers(onOpen: () => void) {
  let startX = 0;
  let startY = 0;
  let tracking = false;
  return {
    onTouchStart: (e: React.TouchEvent) => {
      const t = e.touches[0];
      if (!t) return;
      startX = t.clientX;
      startY = t.clientY;
      tracking = true;
    },
    onTouchEnd: (e: React.TouchEvent) => {
      if (!tracking) return;
      tracking = false;
      const t = e.changedTouches[0];
      if (!t) return;
      const dy = startY - t.clientY; // positivo = arrastre hacia arriba
      const dx = Math.abs(startX - t.clientX);
      if (dy > 48 && dy > dx * 1.3) {
        lastSwipeOpenAt = Date.now();
        onOpen();
      }
    },
    onTouchCancel: () => {
      tracking = false;
    },
  };
}

type MapViewProps = {
  origin: Coordinates | null;
  originSource: "gps" | "demo" | null;
  places: SingularPlaceDTO[];
  filter: MapFilter;
  focus: MapFocus | null;
  onFilterChange: (f: MapFilter) => void;
  onSelect: (d: PlaceDetail) => void;
  onRequestGps: () => void;
  /** true mientras se intenta obtener la posición real. */
  locating: boolean;
  /** Último fallo de GPS (null si no hay problema o el usuario eligió demo). */
  gpsProblem: GpsProblem | null;
  /**
   * Error de carga del catálogo (auditoría 20-nov-2026): antes solo la Lista
   * lo mostraba y en el Mapa el usuario veía un mapa vacío sin explicación
   * (parecía que la app no tenía lugares). Ahora el mapa avisa y permite
   * reintentar sin cambiar de pestaña.
   */
  placesError: string | null;
  onRetryPlaces: () => void;
  /**
   * Búsqueda «como suena» (24-nov-2026): el usuario eligió un resultado
   * del buscador del mapa → la app centra el mapa ahí y abre la ficha.
   */
  onFinderPick: (p: SingularPlaceDTO) => void;
  /**
   * Servicio esencial activo (farmacias, gasolineras, tiendas, bares,
   * hospitales) o null.
   */
  serviceFilter: MapServiceId | null;
  onServiceFilterChange: (id: MapServiceId | null) => void;
  /**
   * Resultado del ESCANEO COMBINADO de Overpass por tipo de servicio (en
   * vivo, cada lista ya ordenada por cercanía): alimenta el orden de los
   * chips, la franja y los pines. null mientras no haya datos.
   */
  serviceByType: ServiceScan | null;
  /** true mientras el escaneo combinado sigue sin datos. */
  serviceLoading: boolean;
  serviceError: string | null;
  onRetryServices: () => void;
};

export function MapView({
  origin,
  originSource,
  places,
  filter,
  focus,
  onFilterChange,
  onSelect,
  onRequestGps,
  locating,
  gpsProblem,
  placesError,
  onRetryPlaces,
  onFinderPick,
  serviceFilter,
  onServiceFilterChange,
  serviceByType,
  serviceLoading,
  serviceError,
  onRetryServices,
}: MapViewProps) {
  // Refs de las franjas deslizables: el letrero «Desliza…» mide cuánto
  // contenido queda fuera de vista en cada una.
  const chipsRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);

  // El aviso se puede cerrar, pero reaparece ante cada fallo: como se
  // desmonta cuando gpsProblem vuelve a null (cada reintento pasa por ahí),
  // su estado interno se destruye y se remonta abierto.

  // Franja inferior: lugares singulares visibles según la categoría elegida
  // (null = todas), ordenados por cercanía, máximo 10 tarjetas.
  const visiblePlaces = filter
    ? places.filter((p) => p.category === filter)
    : places;
  const stripSingulars = [...visiblePlaces]
    .sort((a, b) => (a.distanceKm ?? 1e9) - (b.distanceKm ?? 1e9))
    .slice(0, 10);
  const activeLabel = filter
    ? (SINGULAR_CATEGORIES.find((c) => c.id === filter)?.label ?? "")
    : "";

  // Servicio esencial activo (farmacias, gasolineras, tiendas, bares,
  // hospitales): su visual alimenta chips, franja inferior y la capa de
  // pines del mapa.
  const serviceVisual = serviceFilter
    ? (MAP_SERVICES.find((s) => s.id === serviceFilter) ?? null)
    : null;
  const serviceOverlay: ServiceOverlay = serviceVisual
    ? { id: serviceVisual.id, label: serviceVisual.label, color: serviceVisual.color }
    : null;
  // FRANJA FUSIONADA del servicio activo (1-dic-2026, reporte de la usuaria
  // desde la APK: al tocar «Farmacias» desaparecía SU farmacia publicada y,
  // si OpenStreetMap tardaba o fallaba en su red, la franja quedaba en
  // «Buscando…» sin nada): se fusionan los lugares del catálogo de la misma
  // categoría (p.category === service.id — los servicios sugeridos se
  // publican así) con los resultados en vivo de OpenStreetMap, TODO
  // ordenado por cercanía. El catálogo ya está en memoria → contenido
  // instantáneo aunque Overpass tarde o falle.
  const stripItems = serviceVisual
    ? [
        ...places
          .filter((p) => p.category === serviceVisual.id)
          .map((p) => ({ kind: "catalog" as const, p, km: p.distanceKm ?? 1e9 })),
        ...(serviceByType?.[serviceVisual.id] ?? [])
          .slice(0, 10)
          .map((n) => ({ kind: "osm" as const, n, km: n.distanceKm })),
      ].sort((a, b) => a.km - b.km)
    : [];

  // Chips por categoría en orden dinámico: primero las categorías con más
  // lugares dentro de 1 km del origen (si Gastronomía tiene 15 cerca va
  // antes que Monumento con 10 y Parque con 2); al final las que no tienen
  // lugares aquí. Sin ubicación (distanceKm null en todo el catálogo) el
  // orden es el definido en SINGULAR_CATEGORIES. «Cerca de mí» no
  // participa: es el primer chip fijo.
  const chipsOrder = categoriesByProximity(places);

  // Chips de SERVICIO también en orden dinámico por cercanía (30-nov-2026,
  // petición de la usuaria: «la misma estructura del orden que los demás»):
  // primero el servicio con más lugares a ≤1 km según el escaneo combinado;
  // sin datos del escaneo aún, quedan en su orden base.
  const svcChipsOrder = servicesByProximity(serviceByType);

  return (
    <div className="absolute inset-0">
      <MapCanvas
        origin={origin}
        singularPlaces={places}
        categoryFilter={filter}
        focus={focus}
        onSelect={onSelect}
        serviceOverlay={serviceOverlay}
        servicePlaces={
          serviceVisual ? (serviceByType?.[serviceVisual.id] ?? []) : []
        }
      />

      {/* Capa superior: marca, estado de ubicación y filtros. El pr-16 evita
          que el contenido toque la columna de controles de zoom/centrado del
          mapa (esquina derecha), que tapa la X del aviso. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-[850] space-y-2 p-3 pr-16">
        {originSource === "demo" && gpsProblem && (
          <GpsProblemBanner problem={gpsProblem} onRetry={onRequestGps} />
        )}
        {placesError && (
          <div
            role="alert"
            className="pointer-events-auto flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50/95 px-3 py-2 text-xs font-semibold text-amber-900 shadow-md backdrop-blur"
          >
            <span className="flex-1">No se pudieron cargar los lugares. Revisa tu conexión.</span>
            <button
              onClick={onRetryPlaces}
              className="min-h-11 shrink-0 rounded-full bg-amber-900 px-3 py-1 text-xs font-bold text-white transition-colors hover:bg-amber-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-900 md:min-h-9"
            >
              Reintentar
            </button>
          </div>
        )}
        <div className="pointer-events-auto flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-900/10 bg-white/95 px-3 py-1.5 text-xs font-bold text-emerald-800 shadow-md backdrop-blur">
            <Image src="/icon-1024.png" alt="" width={16} height={16} className="h-4 w-4 rounded" />
            RutaViva
          </span>
          {locating ? (
            <span
              role="status"
              className="inline-flex items-center gap-1.5 rounded-full border border-emerald-900/10 bg-white/95 px-3 py-1.5 text-xs font-semibold text-stone-600 shadow-md backdrop-blur"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              Buscando tu ubicación…
            </span>
          ) : originSource === "gps" ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-md">
              <span className="h-2 w-2 animate-pulse rounded-full bg-lime-300" aria-hidden />
              GPS activo
            </span>
          ) : originSource === "demo" ? (
            <button
              type="button"
              onClick={onRequestGps}
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full bg-amber-400 px-3 py-1.5 text-xs font-semibold text-emerald-950 shadow-md transition hover:bg-amber-300"
            >
              <MapPin className="h-3.5 w-3.5" aria-hidden />
              {gpsProblem === "denied"
                ? "GPS sin permiso · activar"
                : gpsProblem === "off"
                  ? "GPS apagado · activar"
                  : gpsProblem === "timeout"
                    ? "GPS lento · reintentar"
                    : "Ubicación demo · usar mi GPS"}
            </button>
          ) : null}
        </div>

        {/* Buscador «como suena»: exacto, parcial o con errores de ortografía.
            El z-40 hace que sus sugerencias tapen los chips de categoría. */}
        <PlaceFinder
          places={places}
          onPick={onFinderPick}
          className="pointer-events-auto z-40"
        />

        <div>
          <div
            ref={chipsRef}
            role="tablist"
            aria-label="Filtros del mapa: cerca de mí, servicios esenciales o por categoría"
            className="rv-scroll pointer-events-auto flex gap-2 overflow-x-auto pb-1"
          >
          {/* «Cerca de mí»: el estado base del mapa. Siempre primer chip y
              activo al abrir; un toque regresa a la lista de lugares más
              cercanos según el GPS, desde cualquier categoría o servicio. */}
          <FilterChip
            active={filter === null && serviceFilter === null}
            onClick={() => {
              onFilterChange(null);
              onServiceFilterChange(null);
            }}
            label="Cerca de mí"
            icon={<LocateFixed className="h-3.5 w-3.5" />}
          />
          {/* Servicios esenciales (30-nov + Hospitales 1-dic, peticiones de
              la usuaria): la portada promete «todo lo esencial — farmacias,
              gasolineras, tiendas y más», y un turista necesita ubicarlos al
              instante. ORDENADOS POR CERCANÍA igual que las categorías y con
              el MISMO icono representativo que después verá en su pin del
              mapa (service-visual.ts). */}
          {svcChipsOrder.map((id) => {
            const s = mapServiceById(id);
            if (!s) return null;
            return (
              <FilterChip
                key={`svc-${s.id}`}
                active={serviceFilter === s.id}
                onClick={() => onServiceFilterChange(serviceFilter === s.id ? null : s.id)}
                label={s.label}
                icon={<ServiceIcon id={s.id} className="h-3.5 w-3.5" />}
              />
            );
          })}
          {chipsOrder.map((c) => (
            <FilterChip
              key={c.id}
              active={filter === c.id}
              onClick={() => onFilterChange(filter === c.id ? null : c.id)}
              label={c.label}
              icon={<CategoryIcon category={c.id} className="h-3.5 w-3.5" />}
            />
          ))}
          </div>
          {/* Letrero «Desliza…»: indica si quedan más categorías fuera de
              vista y hacia qué lado (se apaga solo cuando todas caben). */}
          <ScrollHint target={chipsRef} />
        </div>
      </div>

      {/* Franja inferior: tarjetas del filtro activo — servicios esenciales
          OSM (farmacias, gasolineras, tiendas, bares) o lugares singulares
          por categoría. El padding inferior despeja la barra de navegación
          fija (h-16 + safe-area) para que las tarjetas y avisos NUNCA
          queden tapados. */}
      <div className="absolute inset-x-0 bottom-0 z-[880] p-3 pb-[calc(env(safe-area-inset-bottom)+78px)]">
        <div
          ref={stripRef}
          className="rv-scroll flex gap-3 overflow-x-auto pb-1 [touch-action:pan-x]"
        >
          {serviceVisual ? (
            <>
              {/* FRANJA FUSIONADA (1-dic-2026, reporte de la usuaria): los
                  lugares del catálogo de la MISMA categoría del servicio
                  (su «Farmacia del …») + los resultados en vivo de OSM,
                  todo junto y ordenado por cercanía. Así el chip nunca se
                  ve vacío mientras Overpass responde: lo publicado por el
                  equipo aparece AL INSTANTE, con red buena o mala. */}
              {stripItems.map((item) =>
                item.kind === "catalog" ? (
                  <SingularStripCard
                    key={`cat-${item.p.id}`}
                    p={item.p}
                    onSelect={onSelect}
                  />
                ) : (
                  <button
                    key={`osm-${item.n.id}`}
                    type="button"
                    onClick={() => {
                      if (swipeJustOpened()) return;
                      openCommon(item.n, serviceVisual, onSelect);
                    }}
                    {...swipeUpHandlers(() => openCommon(item.n, serviceVisual, onSelect))}
                    className="w-60 shrink-0 rounded-2xl border border-emerald-900/10 bg-white/97 p-3 text-left shadow-lg backdrop-blur transition hover:-translate-y-0.5 hover:shadow-xl"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="line-clamp-1 text-sm font-bold text-stone-800">{item.n.name}</p>
                      <span
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
                        style={{ background: `${serviceVisual.color}1a`, color: serviceVisual.color }}
                        role="img"
                        aria-label={`Servicio: ${serviceVisual.label}`}
                      >
                        <ServiceIcon id={serviceVisual.id} className="h-4 w-4" />
                      </span>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <Badge
                        className="gap-1 border-0 hover:opacity-90"
                        style={{ background: `${serviceVisual.color}1a`, color: serviceVisual.color }}
                      >
                        <ServiceIcon id={serviceVisual.id} className="h-3 w-3" />
                        {serviceVisual.label}
                      </Badge>
                      {origin && (
                        <span className="text-xs font-semibold text-emerald-700">
                          a {formatDistance(item.n.distanceKm)}
                        </span>
                      )}
                    </div>
                  </button>
                )
              )}
              {/* Cargando: SOLO si la franja fusionada quedó vacía — con
                  lugares del catálogo ya se ve contenido mientras Overpass
                  responde (antes la tarjeta «Buscando…» tapaba una espera
                  de hasta ~40 s en redes lentas). */}
              {serviceLoading && stripItems.length === 0 && (
                <div className="flex w-60 shrink-0 items-center gap-2 rounded-2xl bg-white/95 p-4 text-sm font-medium text-stone-600 shadow-lg">
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-emerald-700" aria-hidden />
                  Buscando {serviceVisual.label.toLowerCase()} cerca…
                </div>
              )}
              {/* Error de Overpass: aviso COMPLETO solo si no hay nada que
                  mostrar; con lugares del catálogo en pantalla basta una
                  nota suave (el usuario ya ve resultados útiles). */}
              {serviceError && stripItems.length === 0 && (
                <div
                  role="alert"
                  className="w-full rounded-2xl border border-amber-300 bg-amber-50/95 p-4 shadow-lg"
                >
                  <p className="text-sm font-semibold text-amber-900">{serviceError}</p>
                  <button
                    onClick={onRetryServices}
                    className="mt-2 min-h-11 rounded-full bg-amber-900 px-3 py-1 text-xs font-bold text-white transition-colors hover:bg-amber-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-900 md:min-h-9"
                  >
                    Reintentar
                  </button>
                </div>
              )}
              {serviceError && stripItems.length > 0 && (
                <div className="flex w-full items-center gap-2 rounded-2xl border border-amber-200 bg-amber-50/95 px-3 py-2 shadow-lg">
                  <p className="min-w-0 flex-1 text-xs font-semibold text-amber-900">
                    No pudimos consultar OpenStreetMap ahora; se muestran los lugares publicados en RutaViva.
                  </p>
                  <button
                    onClick={onRetryServices}
                    className="min-h-11 shrink-0 rounded-full bg-amber-900 px-3 py-1 text-xs font-bold text-white transition-colors hover:bg-amber-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-900 md:min-h-9"
                  >
                    Reintentar
                  </button>
                </div>
              )}
              {!serviceLoading && !serviceError && stripItems.length === 0 && origin && (
                <div className="w-full rounded-2xl bg-white/95 p-4 text-center text-sm text-stone-500 shadow-lg">
                  No encontramos «{serviceVisual.label}» en un radio de ~1.5 km ni lugares de esta categoría publicados aún. Acércate en el mapa o prueba otro filtro.
                </div>
              )}
              {!origin && (
                <div className="w-full rounded-2xl bg-white/95 p-4 text-center text-sm text-stone-500 shadow-lg">
                  Esperando tu ubicación…
                </div>
              )}
            </>
          ) : (
            <>
              {stripSingulars.map((p) => (
                <SingularStripCard key={p.id} p={p} onSelect={onSelect} />
              ))}
          {stripSingulars.length === 0 && !origin && (
            <div className="w-full rounded-2xl bg-white/95 p-4 text-center text-sm text-stone-500 shadow-lg">
              Esperando tu ubicación…
            </div>
          )}
          {stripSingulars.length === 0 && origin && (
            <div className="w-full rounded-2xl bg-white/95 p-4 text-center text-sm text-stone-500 shadow-lg">
              {filter
                ? `Aún no hay lugares «${activeLabel}» en el mapa. Toca «Cerca de mí» para volver a ver lo que hay cerca.`
                : "Aún no hay lugares singulares publicados cerca. Prueba acercando el mapa."}
            </div>
          )}
            </>
          )}
        </div>
        {/* Letrero «Desliza…»: el usuario descubre que hay más lugares
            fuera de vista y hacia qué lado (se apaga si todos caben). */}
        <ScrollHint target={stripRef} />
      </div>
    </div>
  );
}

/**
 * Tarjeta de lugar singular para la franja inferior (1-dic-2026): extraída
 * del render para reutilizarla TAMBIÉN en la franja de un servicio activo —
 * los lugares del catálogo de la misma categoría del servicio se fusionan
 * con los resultados de OpenStreetMap ordenados por cercanía (reporte de la
 * usuaria: su «Farmacia del …» desaparecía al tocar el chip «Farmacias»).
 */
function SingularStripCard({
  p,
  onSelect,
}: {
  p: SingularPlaceDTO;
  onSelect: (d: PlaceDetail) => void;
}) {
  const cat = categoryVisual(p.category);
  return (
    <button
      type="button"
      onClick={() => {
        if (swipeJustOpened()) return;
        openSingular(p, onSelect);
      }}
      {...swipeUpHandlers(() => openSingular(p, onSelect))}
      className="w-60 shrink-0 rounded-2xl border border-emerald-900/10 bg-white/97 p-3 text-left shadow-lg backdrop-blur transition hover:-translate-y-0.5 hover:shadow-xl"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="line-clamp-1 text-sm font-bold text-stone-800">{p.name}</p>
        <span
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
          style={{ background: cat.bg, color: cat.fg }}
          role="img"
          aria-label={`Categoría: ${p.categoryLabel}`}
        >
          <CategoryIcon category={p.category} className="h-4 w-4" />
        </span>
      </div>
      <p className="mt-1 line-clamp-2 text-xs leading-snug text-stone-500">
        {p.description}
      </p>
      <div className="mt-2 flex items-center gap-2">
        <Badge
          className="gap-1 border-0 hover:opacity-90"
          style={{ background: cat.bg, color: cat.fg }}
        >
          <CategoryIcon category={p.category} className="h-3 w-3" />
          {p.categoryLabel}
        </Badge>
        {p.distanceKm != null && (
          <span className="text-xs font-semibold text-emerald-700">
            a {formatDistance(p.distanceKm)}
          </span>
        )}
      </div>
    </button>
  );
}

/**
 * Chip de categoría del mapa, siempre en verde: sólido cuando está activo,
 * verde claro cuando no, con el icono de la categoría. Segundo toque sobre
 * el activo lo deselecciona (lo maneja el onClick del padre).
 */
function FilterChip({
  active,
  onClick,
  label,
  icon,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  icon: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={
        "inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold shadow-md transition " +
        (active
          ? "border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-600"
          : "border-emerald-700/25 bg-emerald-50/95 text-emerald-900 hover:bg-emerald-100/90")
      }
    >
      <span
        style={{ color: active ? "#ffffff" : "#047857" }}
        className="inline-flex"
        aria-hidden
      >
        {icon}
      </span>
      {label}
    </button>
  );
}

/* ==================== Aviso de GPS con recuperación ==================== */

const GPS_BANNER_COPY: Record<GpsProblem, { title: string; text: string; cta: string }> = {
  denied: {
    title: "Tu GPS no tiene permiso",
    text: "Toca «Activar GPS». Si la ventana de permiso ya no aparece, te llevamos directo a Ajustes → RutaViva → Permisos.",
    cta: "Activar GPS",
  },
  off: {
    title: "GPS apagado o sin señal",
    text: "Activa la Ubicación de tu teléfono y reintenta. Puedes seguir explorando en modo demo.",
    cta: "Reintentar",
  },
  timeout: {
    title: "El GPS tardó demasiado",
    text: "Suele pasar en interiores. Sal a un lugar abierto y reintenta.",
    cta: "Reintentar",
  },
};

/**
 * Aviso persistente (se puede cerrar, reaparece ante cada fallo) que explica
 * por qué la app está en modo demo y ofrece acciones directas: activar el
 * permiso, abrir Ajustes o reintentar. Clave para que el usuario NUNCA sienta
 * que "la navegación falló en silencio".
 */
function GpsProblemBanner({
  problem,
  onRetry,
}: {
  problem: GpsProblem;
  onRetry: () => void;
}) {
  const copy = GPS_BANNER_COPY[problem];
  // El usuario puede cerrarlo; reaparece solo ante el siguiente fallo
  // (el banner se desmonta cuando gpsProblem pasa a null y se remonta).
  const [closed, setClosed] = useState(false);
  // Solo se renderiza del lado del cliente (gpsProblem llega tras un fallo),
  // así que leer el puente nativo aquí no causa mismatch de hidratación.
  const native = isNativeApp();
  const [working, setWorking] = useState(false);

  if (closed) return null;

  // denied → pedir el permiso de nuevo (diálogo nativo) y, si el sistema ya
  // no lo muestra, abrir Ajustes automáticamente; luego reintentar si cedió.
  const handleCta = () => {
    if (problem !== "denied") {
      onRetry();
      return;
    }
    setWorking(true);
    void ensureLocationPermission().then((granted) => {
      setWorking(false);
      if (granted) onRetry();
    });
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-auto flex items-start gap-2 rounded-2xl border border-amber-300 bg-amber-50/97 p-3 shadow-lg"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-bold text-amber-900">{copy.title}</p>
        <p className="mt-0.5 text-xs leading-snug text-amber-800/90">{copy.text}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            onClick={handleCta}
            disabled={working}
            className="min-h-[36px] gap-1.5 bg-amber-500 text-emerald-950 hover:bg-amber-400"
          >
            {working ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <MapPin className="h-3.5 w-3.5" aria-hidden />
            )}
            {copy.cta}
          </Button>
          {native && (problem === "denied" || problem === "off") && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                void (problem === "denied"
                  ? openAppSettings()
                  : openLocationSettings())
              }
              className="min-h-[36px] gap-1.5 text-amber-900 hover:bg-amber-100 hover:text-amber-950"
            >
              <Settings className="h-3.5 w-3.5" aria-hidden />
              {problem === "denied" ? "Abrir ajustes" : "Abrir ubicación"}
            </Button>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={() => setClosed(true)}
        aria-label="Cerrar aviso de ubicación"
        className="-m-1 rounded-full p-1.5 text-amber-700 transition hover:bg-amber-100"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}
