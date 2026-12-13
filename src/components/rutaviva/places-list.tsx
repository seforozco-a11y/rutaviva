"use client";

import { useMemo, useState } from "react";
import { MapPin, RotateCcw, Search, ShieldCheck, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { categoryVisual } from "@/lib/category-visual";
import { searchPlaces } from "@/lib/fuzzy-search";
import { CategoryIcon } from "./category-icon";
import { PrivacyNotice } from "./privacy-notice";
import {
  COMMON_TYPES,
  SERVICE_PLACE_CATEGORIES,
  SINGULAR_CATEGORIES,
  commonTypeById,
  formatDistance,
} from "@/lib/geo";
import type {
  Coordinates,
  NearbyPlaceDTO,
  PlaceDetail,
  SingularPlaceDTO,
} from "@/lib/place-types";

type PlacesListProps = {
  origin: Coordinates | null;
  places: SingularPlaceDTO[];
  placesLoading: boolean;
  placesError: string | null;
  nearby: NearbyPlaceDTO[];
  nearbyLoading: boolean;
  nearbyError: string | null;
  tab: "singulares" | "servicios";
  onTabChange: (tab: "singulares" | "servicios") => void;
  onFlyTo: (c: Coordinates) => void;
  onSelect: (d: PlaceDetail) => void;
  onRetryPlaces: () => void;
  onRetryNearby: () => void;
};

export function PlacesList({
  origin,
  places,
  placesLoading,
  placesError,
  nearby,
  nearbyLoading,
  nearbyError,
  tab,
  onTabChange,
  onFlyTo,
  onSelect,
  onRetryPlaces,
  onRetryNearby,
}: PlacesListProps) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>("all");
  // Revelado progresivo (13-dic-2026): el catálogo pasó de 174 a ~3,300
  // lugares con la importación DENUE+OSM y montar miles de tarjetas a la vez
  // se arrastra al abrir la vista. Mismo orden de siempre, en páginas; el
  // contador NO se reinicia al cambiar búsqueda/categoría a propósito — la
  // búsqueda difusa ya devuelve máx 60 y conservar la intención «mostrar
  // más» del usuario es válido en ambos caminos.
  const PAGE_SIZE = 120;
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const filtered = useMemo(() => {
    let list = places;
    if (category !== "all") list = list.filter((p) => p.category === category);
    // Búsqueda difusa «como suena» (24-nov-2026): tolera ortografía,
    // acentos, ñ sin tilde y nombres parciales/fonéticos. Sin consulta,
    // queda el orden por cercanía de siempre.
    const q = query.trim();
    if (!q) {
      return [...list].sort(
        (a, b) => (a.distanceKm ?? 1e9) - (b.distanceKm ?? 1e9)
      );
    }
    return searchPlaces(list, q, 60);
  }, [places, query, category]);

  return (
    <div className="mx-auto w-full max-w-md space-y-4 px-4 pb-24 pt-5">
      <header className="space-y-1">
        <h1 className="text-2xl font-black tracking-tight text-stone-800">Lugares</h1>
        <p className="text-sm text-stone-500">
          {origin
            ? "Ordenados por cercanía a tu ubicación."
            : "Activa tu ubicación para ver distancias."}
        </p>
      </header>

      {/* Segmentado */}
      <div
        role="tablist"
        aria-label="Tipo de lugares"
        className="grid grid-cols-2 gap-1 rounded-2xl bg-stone-100 p-1"
      >
        {(
          [
            ["singulares", "Singulares"],
            ["servicios", "Servicios"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => onTabChange(id)}
            className={
              "min-h-[40px] rounded-xl text-sm font-bold transition " +
              (tab === id
                ? "bg-white text-emerald-700 shadow"
                : "text-stone-500 hover:text-stone-700")
            }
          >
            {label}
          </button>
        ))}
      </div>

      {/* Buscador (solo singulares) */}
      {tab === "singulares" && (
        <>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400"
              aria-hidden
            />
            <Input
              spellCheck={false}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar: exacto, parcial o como suena…"
              aria-label="Buscar lugares singulares por nombre, parcial o como suena"
              className="h-11 rounded-xl border-stone-200 bg-white pl-9 focus-visible:ring-emerald-600"
            />
          </div>
          <p className="px-1 text-[11px] leading-snug text-stone-400">
            No importa la ortografía ni los acentos: escribe una parte del
            nombre o cómo lo escuchaste («escolera» sí encuentra la Escollera).
          </p>

          <div className="rv-scroll -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
            <Chip
              active={category === "all"}
              onClick={() => setCategory("all")}
              label="Todas"
            />
            {SINGULAR_CATEGORIES.map((c) => (
              <Chip
                key={c.id}
                active={category === c.id}
                onClick={() => setCategory(c.id)}
                label={c.label}
              />
            ))}
            {/* Servicios sugeribles (1-dic-2026, petición de la usuaria:
                «falto que incluyeras los lugares en esta ventana») — los
                lugares publicados como Farmacia/Gasolinera/Tienda/Bar/
                Hospital/Hotel se filtran IGUAL que los de la guía: mismos
                chips, misma estructura. */}
            {SERVICE_PLACE_CATEGORIES.map((c) => (
              <Chip
                key={c.id}
                active={category === c.id}
                onClick={() => setCategory(c.id)}
                label={c.label}
              />
            ))}
          </div>

          {placesLoading ? (
            <div className="space-y-3">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-28 w-full rounded-2xl" />
              ))}
            </div>
          ) : placesError ? (
            <ErrorBox message={placesError} onRetry={onRetryPlaces} />
          ) : filtered.length === 0 ? (
            <EmptyState
              title="Sin coincidencias"
              text="Escribe una parte del nombre o como lo escuchas — la búsqueda tolera errores de ortografía — o quita el filtro de categoría."
            />
          ) : (
            <>
              <ul className="space-y-3">
              {filtered.slice(0, visibleCount).map((p) => {
                const cat = categoryVisual(p.category);
                return (
                <li key={p.id}>
                  <article className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm transition hover:border-emerald-300 hover:shadow-md">
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="text-base font-bold leading-snug text-stone-800">
                        {p.name}
                      </h2>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      <Badge
                        className="gap-1 border-0 hover:opacity-90"
                        style={{ background: cat.bg, color: cat.fg }}
                      >
                        <CategoryIcon category={p.category} className="h-3 w-3" />
                        {p.categoryLabel}
                      </Badge>
                      {p.ratingCount > 0 && (
                        <span className="inline-flex items-center gap-1 text-xs text-stone-500">
                          <Star
                            className="h-3.5 w-3.5 fill-amber-400 text-amber-400"
                            aria-hidden
                          />
                          {(p.ratingAvg ?? 0).toFixed(1)} ({p.ratingCount})
                        </span>
                      )}
                      {p.distanceKm != null && (
                        <span className="text-xs font-semibold text-emerald-700">
                          a {formatDistance(p.distanceKm)}
                        </span>
                      )}
                    </div>
                    <p className="mt-2 line-clamp-2 text-sm leading-relaxed text-stone-500">
                      {p.description}
                    </p>
                    <Button
                      size="sm"
                      onClick={() => {
                        onFlyTo({ lat: p.lat, lng: p.lng });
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
                      }}
                      className="mt-3 h-9 w-full gap-1.5 bg-emerald-700 hover:bg-emerald-800"
                    >
                      <MapPin className="h-3.5 w-3.5" aria-hidden />
                      Ver en mapa
                    </Button>
                  </article>
                </li>
                );
              })}
              </ul>
              {filtered.length > visibleCount && (
                <button
                  type="button"
                  onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
                  className="w-full rounded-2xl border border-stone-200 bg-white py-3 text-sm font-semibold text-emerald-800 shadow-sm transition hover:border-emerald-300 hover:bg-emerald-50"
                >
                  Mostrar más — quedan {(filtered.length - visibleCount).toLocaleString("es-MX")}
                </button>
              )}
            </>
          )}
        </>
      )}

      {/* Servicios (OSM en vivo + catálogo) */}
      {tab === "servicios" && (
        <div className="space-y-3">
          <p className="text-sm text-stone-500">
            En vivo de OpenStreetMap a ~1.5 km de ti, junto con los lugares publicados en RutaViva de cada categoría.
          </p>
          {!origin ? (
            <EmptyState
              title="Falta tu ubicación"
              text="Usa el botón de centrar en el mapa o vuelve a la portada para activar el GPS."
            />
          ) : (
            COMMON_TYPES.map((t) => {
              // FRANJA FUSIONADA en la lista (1-dic-2026, reporte de la
              // usuaria): los lugares del catálogo de la misma categoría
              // (su «Farmacia del …» publicada como lugar) aparecen JUNTO
              // a los resultados en vivo de OpenStreetMap — igual que en
              // el mapa, para que el servicio se entienda igual en todas
              // las ventanas.
              const items: ServiceRowItem[] = [
                ...nearby.filter((n) => n.type === t.id).map((n) => ({ n })),
                ...places
                  .filter((p) => p.category === t.id)
                  .map((p) => ({
                    n: {
                      id: p.id,
                      name: p.name,
                      lat: p.lat,
                      lng: p.lng,
                      type: t.id,
                      distanceKm: p.distanceKm ?? 1e9,
                    },
                    singular: p,
                  })),
              ];
              return (
                <ServiceRow
                  key={t.id}
                  type={t}
                  items={items}
                  loading={nearbyLoading}
                  onOpenItem={({ n, singular }) =>
                    singular
                      ? onSelect(singularDetail(singular))
                      : onSelect({
                          kind: "common",
                          id: n.id,
                          name: n.name,
                          lat: n.lat,
                          lng: n.lng,
                          distanceKm: n.distanceKm,
                          categoryLabel: t.label,
                          color: t.color,
                          serviceId: t.id,
                        })
                  }
                />
              );
            })
          )}
          {nearbyError && (
            <ErrorBox
              message={nearbyError}
              onRetry={onRetryNearby}
            />
          )}
        </div>
      )}

      {/* Aviso de privacidad: reglas de fotos y contenido para la comunidad */}
      <PrivacyNotice
        className="mt-2 flex w-full items-start gap-3 rounded-2xl border border-stone-200 bg-white p-4 text-left shadow-sm transition hover:border-emerald-300 hover:bg-emerald-50/50"
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
          <ShieldCheck className="h-4 w-4" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold text-stone-800">Aviso de privacidad</span>
          <span className="mt-0.5 block text-xs leading-relaxed text-stone-500">
            Qué podemos y qué no podemos hacer con las fotos y la información que se comparte en
            RutaViva. Aplica a viajeros y administradores.
          </span>
        </span>
      </PrivacyNotice>
    </div>
  );
}

function Chip({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={
        "min-h-[34px] shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition " +
        (active
          ? "border-emerald-700 bg-emerald-700 text-white shadow"
          : "border-stone-200 bg-white text-stone-600 hover:border-emerald-300 hover:text-emerald-700")
      }
    >
      {label}
    </button>
  );
}

/**
 * Elemento de una sección de servicio en la pestaña Servicios: puede venir
 * EN VIVO de OpenStreetMap o del CATÁLOGO (los lugares publicados como
 * Farmacia/Gasolinera/Tienda/Bar/Hospital/Hotel — 1-dic-2026, reporte de la
 * usuaria: su «Farmacia del …» no aparecía bajo el servicio).
 */
type ServiceRowItem = {
  n: NearbyPlaceDTO;
  /** Lugar del catálogo detrás del elemento (undefined si es de OSM). */
  singular?: SingularPlaceDTO;
};

/** Ficha singular estándar (la misma que abre la pestaña Singulares). */
function singularDetail(p: SingularPlaceDTO): PlaceDetail {
  return {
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
  };
}

/**
 * Sección de un servicio esencial en la pestaña Servicios. 1-dic-2026
 * (reporte de la usuaria): la lista de «cerca de ti» FUSIONA los resultados
 * en vivo de OpenStreetMap con los lugares del catálogo de la misma
 * categoría, ordenados por cercanía — abrir uno del catálogo abre su ficha
 * singular completa (descripción, fotos, reseñas).
 */
function ServiceRow({
  type,
  items,
  loading,
  onOpenItem,
}: {
  type: (typeof COMMON_TYPES)[number];
  items: ServiceRowItem[];
  loading: boolean;
  onOpenItem: (item: ServiceRowItem) => void;
}) {
  const near = [...items]
    .sort((a, b) => a.n.distanceKm - b.n.distanceKm)
    .slice(0, 3);
  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-2">
        <span
          className="h-3 w-3 rounded-full border border-white shadow"
          style={{ background: type.color }}
          aria-hidden
        />
        <h2 className="text-sm font-bold text-stone-800">{type.label}</h2>
        <span className="ml-auto text-xs font-medium text-stone-400">
          {loading ? `${items.length} cerca de ti · buscando más…` : `${items.length} cerca de ti`}
        </span>
      </div>
      {/* Los lugares del catálogo se muestran DESDE YA (1-dic-2026, reporte
          de la usuaria): mientras Overpass responde la sección ya tiene
          contenido — los resultados en vivo se suman al terminar. */}
      {near.length > 0 && (
        <ul className="mt-2.5 space-y-1.5">
          {near.map((item) => (
            <li key={item.n.id}>
              <button
                type="button"
                onClick={() => onOpenItem(item)}
                className="flex min-h-[40px] w-full items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-left transition hover:bg-emerald-50"
              >
                <span className="line-clamp-1 text-sm font-medium text-stone-700">{item.n.name}</span>
                <span className="shrink-0 text-xs font-semibold text-emerald-700">
                  {formatDistance(item.n.distanceKm)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {!loading && near.length === 0 && (
        <p className="mt-2 text-xs text-stone-400">
          {commonTypeById(type.id) ? "Sin resultados en el radio de búsqueda." : ""}
        </p>
      )}
    </section>
  );
}

function ErrorBox({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-center">
      <p className="text-sm font-medium text-amber-800">{message}</p>
      <Button size="sm" variant="outline" onClick={onRetry} className="gap-1.5 border-amber-300">
        <RotateCcw className="h-4 w-4" aria-hidden /> Reintentar
      </Button>
    </div>
  );
}

function EmptyState({ title, text }: { title: string; text: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-stone-300 bg-stone-50 p-6 text-center">
      <p className="text-sm font-bold text-stone-700">{title}</p>
      <p className="mt-1 text-xs leading-relaxed text-stone-500">{text}</p>
    </div>
  );
}
