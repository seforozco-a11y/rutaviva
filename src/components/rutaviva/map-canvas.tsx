"use client";

import { useEffect, useMemo, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Circle, MapContainer, Marker, TileLayer, useMap, useMapEvents } from "react-leaflet";
import { LocateFixed, Minus, Plus } from "lucide-react";
import { categoryLabel } from "@/lib/geo";
import { categorySvg, categoryVisual } from "@/lib/category-visual";
import { serviceVisual, serviceSvg } from "@/lib/service-visual";
import type {
  Coordinates,
  NearbyPlaceDTO,
  PlaceDetail,
  SingularPlaceDTO,
} from "@/lib/place-types";

export type MapFocus = { lat: number; lng: number; zoom?: number; k: number };

/**
 * Recorte de pines por viewport (13-dic-2026): el catálogo pasó de 174 a
 * ~3,300 lugares con la importación DENUE+OSM, y crear un marcador DOM por
 * lugar —Leaflet divIcon— se arrastra en un teléfono aunque la curva de
 * PinScaleController los desvanezca al alejar. Solo se crean los pines que
 * caen dentro del viewport (con margen) y, si aun así hay demasiados, los
 * más cercanos al centro. VISUALMENTE no cambia nada: los pines fuera de
 * pantalla son invisibles por definición, y la escala/opacidad la sigue
 * pintando PinScaleController exactamente igual.
 */
const MAX_VISIBLE_PINS = 700;
const VIEWPORT_PAD = 0.25; // 25 % más allá de cada borde

/**
 * Bounds actuales del mapa, reportados al padre vía callback (13-dic-2026).
 *
 * FIX de la incidencia de la usuaria «no me muestra el mapa»: la versión
 * previa era el hook useViewportBounds() llamado EN EL CUERPO de MapCanvas —
 * pero useMapEvents() exige el contexto de react-leaflet y MapCanvas es el
 * PADRE de <MapContainer>, así que useLeafletContext() lanzaba
 * «No context provided» en el primer render de la pantalla del mapa y el
 * boundary la derribaba a «Algo se interrumpió» SIEMPRE, con 174 o 3,268
 * lugares. Los hooks de Leaflet solo pueden vivir DENTRO de <MapContainer>:
 * este componente se monta dentro y sube los bounds por callback (setState
 * del padre es estable entre renders, no re-suscribe).
 */
function ViewportBounds({ onBounds }: { onBounds: (b: L.LatLngBounds) => void }) {
  const map = useMapEvents({
    moveend: () => onBounds(map.getBounds()),
    zoomend: () => onBounds(map.getBounds()),
  });
  // Bounds iniciales, en microtarea (la regla react-hooks/set-state-in-effect
  // prohíbe setState síncrono dentro del effect; los eventos ya cubren el resto).
  useEffect(() => {
    const t = setTimeout(() => onBounds(map.getBounds()), 0);
    return () => clearTimeout(t);
  }, [map, onBounds]);
  return null;
}

/** Pines que de verdad se crean en el DOM (ver nota de arriba). */
function cullPlaces(
  places: SingularPlaceDTO[],
  bounds: L.LatLngBounds | null,
): SingularPlaceDTO[] {
  if (places.length <= MAX_VISIBLE_PINS) return places;
  if (!bounds) return places.slice(0, MAX_VISIBLE_PINS);
  const padded = bounds.pad(VIEWPORT_PAD);
  const inView = places.filter((p) => padded.contains([p.lat, p.lng]));
  if (inView.length <= MAX_VISIBLE_PINS) return inView;
  const c = bounds.getCenter();
  return inView
    .map((p) => ({
      p,
      d: (p.lat - c.lat) ** 2 + ((p.lng - c.lng) * Math.cos((c.lat * Math.PI) / 180)) ** 2,
    }))
    .sort((a, b) => a.d - b.d)
    .slice(0, MAX_VISIBLE_PINS)
    .map(({ p }) => p);
}

/**
 * Servicio esencial activo sobre el mapa (chip Farmacias/Gasolineras/
 * Tiendas/Bares/Hospitales/Hoteles).
 *
 * 1-dic-2026 (reporte de la usuaria desde la APK, El Colomo): con un chip de
 * servicio activo los pines del catálogo DESAPARECÍAN — su «Farmacia del …»
 * publicada como lugar se ocultaba al tocar «Farmacias» y, si OpenStreetMap
 * tardaba o fallaba en la red del teléfono, el mapa quedaba VACÍO (solo el
 * punto GPS y la franja «Buscando…»). Ahora los pines del catálogo de la
 * MISMA categoría del servicio (category === service.id) se SUMAN a los
 * resultados en vivo de OpenStreetMap: la farmacia cargada por el equipo
 * siempre aparece, con su pin singular de siempre, haya o no respuesta de
 * Overpass.
 */
export type ServiceOverlay = { id: string; label: string; color: string } | null;

type MapCanvasProps = {
  origin: Coordinates | null;
  singularPlaces: SingularPlaceDTO[];
  /** Categoría seleccionada (playa, mirador…) o null para mostrar todas. */
  categoryFilter: string | null;
  focus: MapFocus | null;
  onSelect: (detail: PlaceDetail) => void;
  /** Chip de servicio activo (farmacias, gasolineras…) o null. */
  serviceOverlay: ServiceOverlay;
  /** Resultados OSM del servicio activo (en vivo, ya ordenados por cercanía). */
  servicePlaces: NearbyPlaceDTO[];
};

/**
 * Pin de lugar singular en ALFILER (15-dic-2026, mockup «mejora 3» de la
 * dueña): cabeza circular de 11 px + tallo de 1.5 px (globals.css .rv-pin);
 * color e icono según la categoría (playa, mirador, monumento…). Sin
 * estrellas: la calificación de los usuarios solo se muestra en la hoja de
 * detalle del lugar.
 *
 * La punta del tallo cae en (15, 30) del cuadro de 30 px y el iconAnchor es
 * EXACTAMENTE ese punto — antes el teardrop rotado tenía su vértice en
 * y≈36 con anchor (15,27), o sea que todos los pines quedaban ~9 px por
 * debajo del lugar. El pin vive dentro de `.rv-pin-scale`, el envoltorio
 * que se encoge gradualmente al alejar el zoom (ver PinScaleController)
 * manteniendo la punta clavada en el lugar que marca.
 */
function singularIcon(categoryId: string): L.DivIcon {
  const v = categoryVisual(categoryId);
  return L.divIcon({
    className: "rv-icon",
    html:
      `<div class="rv-pin-scale">` +
      `<div class="rv-pin" style="background:${v.fg}">` +
      categorySvg(categoryId, { className: "rv-pin-ico", style: "color:#fff" }) +
      `</div></div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 30],
  });
}

/**
 * Pin de un servicio esencial de OpenStreetMap (farmacia, gasolinera,
 * tienda, bar, hospital) con su IMAGEN REPRESENTATIVA dentro — 30-nov-2026,
 * petición de la usuaria: antes eran puntos .rv-dot de color sin nada, y
 * los lugares singulares sí llevaban su icono. Ahora el servicio usa EL
 * MISMO alfiler que las categorías (`.rv-pin` + `.rv-pin-scale`, misma
 * punta clavada y misma curva de zoom) pintado del color del servicio y
 * con su icono blanco (píldora, dispensario, canasta, jarra, edificio con
 * cruz), que aparece al acercar el mapa (opacidad ligada a --rv-pin-scale).
 */
function servicePin(serviceId: string): L.DivIcon {
  const v = serviceVisual(serviceId);
  return L.divIcon({
    className: "rv-icon",
    html:
      `<div class="rv-pin-scale">` +
      `<div class="rv-pin" style="background:${v.fg}">` +
      serviceSvg(serviceId, { className: "rv-pin-ico", style: "color:#fff" }) +
      `</div></div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 30],
  });
}

/**
 * Escala y desvanecido de los pines según el nivel de zoom (petición de la
 * usuaria, 25-nov-2026 · rondas 2-4 del 29-nov): acercado (menos territorio)
 * los pines están GRANDES y siguen creciendo al acercar más; al alejar se
 * encogen, se desvanecen y desaparecen pronto para no tapar el mapa. La
 * escala y la opacidad se publican en las variables CSS --rv-pin-scale /
 * --rv-pin-opacity del contenedor del mapa y .rv-pin-scale (globals.css) las
 * aplica con el origen de la transformación en la punta del pin, sin
 * recalcular iconos de Leaflet (barato con pellizco, botones +/− y flyTo).
 *
 * Curva (16-dic, 11.ª ronda, petición de la dueña tras probar el techo 2.5
 * en producción: «me sigue pareciendo muy pequeño el pin al hacer zoom; haz
 * el mismo procedimiento de aumento en un 50 % para verlo más grande — el
 * pin debe aumentar solo al hacer zoom»): el MISMO procedimiento de la
 * 10.ª ronda (apertura intacta, crecimiento gradual SOLO al hacer zoom)
 * pero el techo SUBE OTRO 50 %.
 * · Tamaño: z<14 INTACTO (13→0.40 · 12→0.12, suelo 0.075, apertura z14→0.68
 *   igual que hoy) y de 14 a 19 el alfiler CRECE en línea recta 0.614/nivel
 *   hasta el techo 3.75 en z19 (2.5 × 1.5 = +50 % sobre el techo de la
 *   10.ª ronda; la cabeza de 11 px pasa de 27.5 px a 41.2 px en z19):
 *   15→1.294 · 16→1.908 · 17→2.522 · 18→3.136 · 19→3.75.
 *   (Historial 15-dic, 10.ª ronda: techo 2.5 con +0.364/nivel, el doble del
 *   techo anterior 1.25; 30-nov, 9.ª ronda: techo 1.25 en ≥ 18 con
 *   −0.155/nivel de 14 a 18, término medio de la 7.ª y la 8.ª ronda.)
 * · Opacidad (intacta desde la 6.ª ronda, aprobada por la usuaria): 1.0
 *   hasta zoom 13; desvanecido rápido 13→12.5; desaparecen en 12.5. Pin
 *   invisible no captura toques (--rv-pin-pe: none).
 */
function PinScaleController() {
  const map = useMap();
  useEffect(() => {
    const applyScale = () => {
      const z = map.getZoom();
      // 16-dic (11.ª ronda): apertura INTACTA (z14→0.68; z<14 resta 0.28/nivel
      // con suelo 0.075) y de 14 a 19 CRECE 0.614/nivel hasta 3.75 en z19
      // (+50 % sobre el techo 2.5 de la 10.ª ronda):
      // 15→1.294 · 16→1.908 · 17→2.522 · 18→3.136 · 19→3.75.
      const scale =
        z >= 19
          ? 3.75
          : z >= 14
            ? Math.max(0.075, 0.68 + (z - 14) * 0.614)
            : Math.max(0.075, 0.68 - (14 - z) * 0.28);
      const opacity = Math.min(1, Math.max(0, (z - 12.5) / 0.5));
      const style = map.getContainer().style;
      style.setProperty("--rv-pin-scale", scale.toFixed(3));
      style.setProperty("--rv-pin-opacity", opacity.toFixed(3));
      style.setProperty("--rv-pin-pe", opacity <= 0.02 ? "none" : "auto");
    };
    applyScale();
    map.on("zoom", applyScale);
    map.on("zoomend", applyScale);
    return () => {
      map.off("zoom", applyScale);
      map.off("zoomend", applyScale);
    };
  }, [map]);
  return null;
}

const USER_ICON = L.divIcon({
  className: "rv-icon",
  html: '<div class="rv-user-marker" role="img" aria-label="Tu ubicación"></div>',
  iconSize: [22, 22],
  iconAnchor: [11, 11],
});

/** Ajusta el tamaño del mapa al montar y al cambiar el contenedor. */
function SizeInvalidator() {
  const map = useMap();
  useEffect(() => {
    const t = setTimeout(() => map.invalidateSize(), 200);
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(map.getContainer());
    return () => {
      clearTimeout(t);
      ro.disconnect();
    };
  }, [map]);
  return null;
}

/** Vuela hacia un destino cuando cambia `focus`. */
function FocusController({ focus }: { focus: MapFocus | null }) {
  const map = useMap();
  useEffect(() => {
    if (!focus) return;
    map.flyTo([focus.lat, focus.lng], focus.zoom ?? 16, { duration: 0.9 });
  }, [focus, map]);
  return null;
}

/** Controles propios (+, −, centrar) dentro del contenedor del mapa. */
function MapControls({ origin }: { origin: Coordinates | null }) {
  const map = useMap();
  const btn =
    "flex h-11 w-11 items-center justify-center rounded-xl border border-emerald-900/10 bg-white/95 text-emerald-800 shadow-lg backdrop-blur transition hover:bg-white active:scale-95";
  return (
    <div className="absolute right-3 top-3 z-[900] flex flex-col gap-2">
      <button type="button" aria-label="Acercar" className={btn} onClick={() => map.zoomIn()}>
        <Plus className="h-5 w-5" aria-hidden />
      </button>
      <button type="button" aria-label="Alejar" className={btn} onClick={() => map.zoomOut()}>
        <Minus className="h-5 w-5" aria-hidden />
      </button>
      {origin && (
        <button
          type="button"
          aria-label="Centrar en mi ubicación"
          className={btn}
          onClick={() => map.flyTo(origin, 15, { duration: 0.8 })}
        >
          <LocateFixed className="h-5 w-5" aria-hidden />
        </button>
      )}
    </div>
  );
}

export function MapCanvas({
  origin,
  singularPlaces,
  categoryFilter,
  focus,
  onSelect,
  serviceOverlay,
  servicePlaces,
}: MapCanvasProps) {
  // Bounds del viewport para el recorte de pines (cullPlaces). El estado vive
  // aquí; quien lo llena es <ViewportBounds/> montado DENTRO de MapContainer.
  const [bounds, setBounds] = useState<L.LatLngBounds | null>(null);
  const center: [number, number] = origin ? [origin.lat, origin.lng] : [19.4326, -99.1332];
  // Solo lugares singulares: filtrados por la categoría elegida (null = todas),
  // luego recortados al viewport (ver cullPlaces).
  const visiblePlaces = useMemo(() => {
    const all = categoryFilter
      ? singularPlaces.filter((p) => p.category === categoryFilter)
      : singularPlaces;
    return cullPlaces(all, bounds);
  }, [singularPlaces, categoryFilter, bounds]);
  // Pines del catálogo cuando un chip de servicio está activo (ver
  // ServiceOverlay): misma categoría, también recortados al viewport.
  const serviceCatalogPlaces = useMemo(
    () =>
      serviceOverlay
        ? cullPlaces(
            singularPlaces.filter((p) => p.category === serviceOverlay.id),
            bounds,
          )
        : [],
    [singularPlaces, serviceOverlay, bounds],
  );

  /** Abre la ficha de un servicio OSM (kind "common", con su color). */
  const openCommon = (n: NearbyPlaceDTO) => {
    onSelect({
      kind: "common",
      id: n.id,
      name: n.name,
      lat: n.lat,
      lng: n.lng,
      distanceKm: n.distanceKm,
      categoryLabel: serviceOverlay?.label ?? "Servicio",
      color: serviceOverlay?.color,
      serviceId: serviceOverlay?.id,
    });
  };

  return (
    <MapContainer
      center={center}
      zoom={origin ? 14 : 12}
      zoomControl={false}
      className="h-full w-full"
      scrollWheelZoom
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        maxZoom={19}
        // Auditoría 20-nov-2026: si un tile falla (OSM saturado o red débil)
        // se muestra un gris piedra en lugar del ícono de imagen rota.
        errorTileUrl="data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='256' height='256'><rect width='256' height='256' fill='%23f5f5f4'/><text x='128' y='136' text-anchor='middle' font-family='system-ui' font-size='14' fill='%23a8a29e'>Sin mapa</text></svg>"
      />
      <ViewportBounds onBounds={setBounds} />
      <SizeInvalidator />
      <FocusController focus={focus} />
      <PinScaleController />
      <MapControls origin={origin} />

      {origin && (
        <>
          <Circle
            center={origin}
            radius={90}
            pathOptions={{ color: "#059669", weight: 1, fillOpacity: 0.08 }}
          />
          <Marker position={origin} icon={USER_ICON} zIndexOffset={1000} interactive={false} />
        </>
      )}

      {serviceOverlay ? (
        <>
          {/* Lugares del CATÁLOGO de la misma categoría del servicio
              (1-dic-2026, reporte de la usuaria: su farmacia publicada como
              lugar desaparecía al tocar el chip «Farmacias»). Con el servicio
              activo SOLO se muestran los del servicio — el resto del catálogo
              se oculta para no competir por la atención, igual que antes. */}
          {serviceCatalogPlaces.map((p) => (
              <Marker
                key={`cat-${p.id}`}
                position={[p.lat, p.lng]}
                icon={singularIcon(p.category)}
                eventHandlers={{ click: () => toDetail(p, onSelect) }}
              />
            ))}
          {/* Resultados EN VIVO de OpenStreetMap del servicio activo. */}
          {servicePlaces.map((n) => (
            <Marker
              key={`osm-${n.id}`}
              position={[n.lat, n.lng]}
              icon={servicePin(serviceOverlay.id)}
              eventHandlers={{ click: () => openCommon(n) }}
            />
          ))}
        </>
      ) : (
        visiblePlaces.map((p) => (
          <Marker
            key={p.id}
            position={[p.lat, p.lng]}
            icon={singularIcon(p.category)}
            eventHandlers={{ click: () => toDetail(p, onSelect) }}
          />
        ))
      )}
    </MapContainer>
  );
}

function toDetail(p: SingularPlaceDTO, onSelect: (d: PlaceDetail) => void) {
  onSelect({
    kind: "singular",
    id: p.id,
    name: p.name,
    lat: p.lat,
    lng: p.lng,
    distanceKm: p.distanceKm,
    category: p.category,
    categoryLabel: p.categoryLabel || categoryLabel(p.category),
    description: p.description,
    address: p.address,
    tips: p.tips,
    imageUrl: p.imageUrl,
  });
}
