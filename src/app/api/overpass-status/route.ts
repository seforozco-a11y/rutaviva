import { NextResponse } from "next/server";
import { OVERPASS_ENDPOINTS } from "@/lib/nearby-client";

export const dynamic = "force-dynamic";

/**
 * GET /api/overpass-status
 *
 * Herramienta de diagnóstico (30-nov-2026): «¿por qué no cargan las
 * farmacias?». Le hace un GET pequeño (endpoint /api/status de cada
 * servidor Overpass) a cada espejo y reporta código HTTP y latencia DESDE
 * ESTE servidor — así se distingue a simple vista entre:
 *  · egress roto (todas cuelgan / fallan desde el servidor), y
 *  · saturación de un espejo puntual (uno contesta lento o 429 y los demás
 *    bien — los mirrors del cliente/proxy toman el siguiente en la lista).
 *
 * GET /api/status no consume slots de consulta: es barato y seguro.
 */
export async function GET() {
  const results = await Promise.all(
    OVERPASS_ENDPOINTS.map(async (endpoint) => {
      const statusUrl = endpoint.replace("/interpreter", "/status");
      const t0 = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      try {
        const res = await fetch(statusUrl, {
          signal: controller.signal,
          cache: "no-store",
        });
        return {
          endpoint: statusUrl,
          http: res.status,
          ms: Date.now() - t0,
          ok: res.ok,
        };
      } catch (err) {
        return {
          endpoint: statusUrl,
          http: 0,
          ms: Date.now() - t0,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      } finally {
        clearTimeout(timer);
      }
    })
  );

  return NextResponse.json({
    checkedAt: new Date().toISOString(),
    ok: results.some((r) => r.ok),
    results,
  });
}
