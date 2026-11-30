import { serviceVisual } from "@/lib/service-visual";

type ServiceIconProps = {
  /** Id del servicio (pharmacy, fuel, tiendas, bares, hospital). */
  id: string;
  className?: string;
};

/**
 * Icono de un servicio esencial (misma fuente de datos que los pines del
 * mapa y los chips). El color se hereda por `currentColor`.
 */
export function ServiceIcon({ id, className }: ServiceIconProps) {
  const v = serviceVisual(id);
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <g dangerouslySetInnerHTML={{ __html: v.svg }} />
    </svg>
  );
}
