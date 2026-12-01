/**
 * Visuales de los SERVICIOS ESENCIALES del mapa (farmacias, gasolineras,
 * tiendas, bares, hospitales y hoteles): icono SVG (trazos de lucide,
 * ISC License — lucide.dev) + colores propios de cada servicio.
 *
 * Fuente única de verdad: el mismo markup SVG alimenta
 *  - los pines DivIcon de Leaflet (map-canvas.tsx, vía serviceSvg) — desde el
 *    30-nov-2026 el pin de servicio lleva SU IMAGEN REPRESENTATIVA dentro,
 *    igual que los pines de lugares singulares (petición de la usuaria:
 *    antes eran puntos .rv-dot sin nada), y
 *  - el componente React <ServiceIcon /> (chips, tarjetas de la franja,
 *    ficha de detalle), y
 *  - las categorías sugeribles del formulario (category-visual.ts fusiona
 *    estas visuales, así que un lugar publicado como "pharmacy" usa el
 *    mismo icono/color que el chip y el pin del servicio).
 *
 * El color va alineado con COMMON_TYPES (geo.ts) — misma paleta que la
 * pestaña Servicios de la lista desde siempre.
 */

export type ServiceVisual = {
  /** Trazos internos del icono (viewBox 24×24, stroke). */
  svg: string;
  /** Color principal del servicio (pin del mapa, icono). */
  fg: string;
  /** Fondo suave para badges (tono claro del fg). */
  bg: string;
};

const SERVICE_SVG = {
  // Pill (lucide): cápsula en diagonal con línea divisoria.
  pharmacy:
    '<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/>',
  // Fuel (lucide): dispensario de gasolina con manguera.
  fuel: '<line x1="3" x2="15" y1="22" y2="22"/><line x1="4" x2="14" y1="9" y2="9"/><path d="M14 22V4a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v18"/><path d="M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 2 2a2 2 0 0 0 2-2V9.83a2 2 0 0 0-.59-1.42L18 5"/>',
  // ShoppingBasket (lucide): canasta de compras (tiendas de conveniencia y súper).
  tiendas:
    '<path d="m15 11-1 9"/><path d="m19 11-4-7"/><path d="M2 11h20"/><path d="m3.5 11 1.6 7.4a2 2 0 0 0 2 1.6h9.8a2 2 0 0 0 2-1.6l1.7-7.4"/><path d="M4.5 15.5h15"/><path d="m5 11 4-7"/><path d="m9 11 1 9"/>',
  // Beer (lucide): jarra con espuma (bares y pubs, sin antros).
  bares:
    '<path d="M17 11h1a3 3 0 0 1 0 6h-1"/><path d="M9 12v6"/><path d="M13 12v6"/><path d="M14 7.5c-1 0-1.44.5-3 .5s-2-.5-3-.5-1.72.5-2.5.5a2.5 2.5 0 0 1 0-5c.78 0 1.57.5 2.5.5S9.44 2 11 2s2 1.5 3 1.5 1.72-.5 2.5-.5a2.5 2.5 0 0 1 0 5c-.78 0-1.5-.5-2.5-.5Z"/><path d="M5 8v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V8"/>',
  // Hospital (lucide): edificio con cruz — salud de emergencia para el viajero.
  hospital:
    '<path d="M12 6v4"/><path d="M14 14h-4"/><path d="M14 18h-4"/><path d="M14 8h-4"/><path d="M18 12h2a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h2"/><path d="M18 22V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v18"/>',
  // BedDouble (lucide): cama doble — hospedaje del viajero (hotel, 1-dic-2026).
  hotel:
    '<path d="M2 20v-8a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v8"/><path d="M4 10V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4"/><path d="M12 4v6"/><path d="M2 18h20"/>',
  // Respaldo para un id desconocido (datos viejos): pin de lugar genérico.
  fallback:
    '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
} as const;

export type ServiceVisualId = keyof typeof SERVICE_VISUALS;

export const SERVICE_VISUALS = {
  pharmacy: { fg: "#e11d48", bg: "#ffe4e6", svg: SERVICE_SVG.pharmacy },
  fuel: { fg: "#57534e", bg: "#e7e5e4", svg: SERVICE_SVG.fuel },
  tiendas: { fg: "#0d9488", bg: "#ccfbf1", svg: SERVICE_SVG.tiendas },
  bares: { fg: "#7c3aed", bg: "#ede9fe", svg: SERVICE_SVG.bares },
  hospital: { fg: "#dc2626", bg: "#fee2e2", svg: SERVICE_SVG.hospital },
  hotel: { fg: "#92400e", bg: "#fef3c7", svg: SERVICE_SVG.hotel },
} as const satisfies Record<string, ServiceVisual>;

/** Visual de un servicio; cae a un pin genérico si el id no existe. */
export function serviceVisual(serviceId: string): ServiceVisual {
  const v = (SERVICE_VISUALS as Record<string, ServiceVisual | undefined>)[serviceId];
  if (v) return v;
  return { fg: "#57534e", bg: "#f5f5f4", svg: SERVICE_SVG.fallback };
}

/**
 * SVG completo del servicio como string (para DivIcon de Leaflet y otros
 * contextos sin React). Hereda color por `currentColor` a menos que se
 * pase `style` con un color explícito.
 */
export function serviceSvg(
  serviceId: string,
  opts?: { className?: string; style?: string }
): string {
  const v = serviceVisual(serviceId);
  const cls = opts?.className ? ` class="${opts.className}"` : "";
  const style = opts?.style ? ` style="${opts.style}"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${cls}${style}>${v.svg}</svg>`;
}
