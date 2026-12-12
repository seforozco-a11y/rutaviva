/**
 * Autenticación del panel de administración (equipo RutaViva).
 *
 * MVP: PIN + cookie httpOnly firmada con HMAC (ADMIN_SECRET).
 * Para producción conviene migrar a NextAuth con usuarios/roles reales;
 * la interfaz `isAdminRequest` ya está pensada para ese cambio.
 *
 * Seguridad de la sesión: el token no es estático — incluye el bloque de
 * tiempo actual (ventanas de 12 h). Así, una cookie robada deja de ser
 * aceptada por el servidor a las 24 h como máximo, aunque sobreviva en
 * disco. Rotar ADMIN_SECRET invalida TODAS las sesiones al instante
 * (botón de pánico).
 *
 * FAIL CLOSED en producción (desde 12-dic 2026): este archivo es público en
 * GitHub, así que NO existe valor de respaldo cuando NODE_ENV=production —
 * si ADMIN_PIN o ADMIN_SECRET no están definidos, el login queda inhabilitado
 * (pinIsValid → false) y la sesión nunca se acepta (isAdminRequest → false)
 * en lugar de caer a credenciales públicas. Los valores por defecto SOLO
 * existen en desarrollo. Las rutas públicas que importan este módulo solo
 * usan ipHashOf (HMAC pseudonimizado), que no depende de credenciales.
 */
import crypto from "crypto";
import type { NextRequest } from "next/server";

export const ADMIN_COOKIE = "rv_admin";

const IS_PRODUCTION = process.env.NODE_ENV === "production";

/** Credencial de entorno; en producción sin valor ⇒ cadena vacía (fail closed).
 * Los defaults públicos SOLO aplican en desarrollo. */
function credentialEnv(name: string, devDefault: string): string {
  const value = (process.env[name] ?? "").trim();
  if (value.length > 0) return value;
  return IS_PRODUCTION ? "" : devDefault;
}

const SECRET = credentialEnv("ADMIN_SECRET", "rutaviva-dev-secret");
const PIN = credentialEnv("ADMIN_PIN", "rutaviva2025");
/**
 * PIN de demostración (opcional) SOLO para la declaración de "Detalles de
 * acceso" de Google Play Console: permite al revisor entrar al panel de
 * moderación sin conocer el PIN de producción. Se revoca al instante
 * eliminando la variable de entorno ADMIN_DEMO_PIN y redesplegando.
 * Nunca se sube al repo (es público).
 */
const DEMO_PIN = (process.env.ADMIN_DEMO_PIN || "").trim();

/** Ventana de vida de cada token de sesión (12 horas). */
export const SESSION_WINDOW_MS = 12 * 60 * 60 * 1000;

function sessionBucket(now: number): number {
  return Math.floor(now / SESSION_WINDOW_MS);
}

/** Token de sesión del bloque de tiempo actual (rota solo cada 12 h).
 * Con ADMIN_SECRET ausente en producción lanza: nunca se firma con una clave
 * vacía/pública. Las llamadas legítimas pasan antes por pinIsValid, que ya
 * exigió credenciales. */
export function adminToken(now = Date.now()): string {
  if (SECRET.length === 0) {
    throw new Error(
      "[admin-auth] ADMIN_SECRET no definido en producción: sesión no firmable (fail closed)."
    );
  }
  const bucket = sessionBucket(now);
  return crypto.createHmac("sha256", SECRET).update(`admin-v1|${bucket}`).digest("hex");
}

/** Comparación en tiempo constante entre dos strings. */
function timingSafeMatches(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export function pinIsValid(pin: unknown): boolean {
  // Fail closed: sin ADMIN_PIN en producción no hay login (ni siquiera con el
  // PIN demo del revisor de Google — ese requiere el PIN real configurado).
  if (PIN.length === 0) return false;
  if (typeof pin !== "string") return false;
  // Tolerante a errores de tecleo: se compara normalizado (sin espacios
  // accidentales y sin distinguir mayúsculas/minúsculas) en tiempo constante.
  const a = Buffer.from(pin.trim().toUpperCase());
  // 1) PIN real de producción.
  const b = Buffer.from(PIN.trim().toUpperCase());
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
  // 2) PIN de demostración para el revisor de Google Play (si está definido).
  if (DEMO_PIN.length > 0) {
    const d = Buffer.from(DEMO_PIN.toUpperCase());
    if (a.length === d.length && crypto.timingSafeEqual(a, d)) return true;
  }
  return false;
}

/** Verifica la cookie del request contra el token del bloque actual o el
 * anterior (gracia para no cortar sesiones justo en el cambio de ventana). */
export function isAdminRequest(req: NextRequest): boolean {
  // Fail closed: sin ADMIN_SECRET en producción ninguna cookie se acepta.
  if (SECRET.length === 0) return false;
  const token = req.cookies.get(ADMIN_COOKIE)?.value;
  if (!token) return false;
  const now = Date.now();
  return (
    timingSafeMatches(token, adminToken(now)) ||
    timingSafeMatches(token, adminToken(now - SESSION_WINDOW_MS))
  );
}

/**
 * Hash pseudonimizado de la IP del request (HMAC con sal del servidor,
 * truncado e irreversible) para el registro de seguridad del login.
 * Nunca se guarda ni se transmite la IP en claro.
 */
export function ipHashOf(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for") ?? "";
  const ip = fwd.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "desconocida";
  return crypto.createHmac("sha256", SECRET).update(`ip|${ip}`).digest("hex").slice(0, 32);
}

/** Respuesta 401 estándar para endpoints de admin. */
export function unauthorized() {
  return Response.json({ error: "No autorizado. Inicia sesión como administrador." }, { status: 401 });
}
