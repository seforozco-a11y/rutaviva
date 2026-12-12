# Política de seguridad — RutaViva

Gracias por ayudar a mantener RutaViva segura para sus usuarios.

## Cómo reportar una vulnerabilidad

**NO abras un issue público con detalles de la vulnerabilidad.**

Usa el canal privado de GitHub:

1. Ve a la pestaña **Security** de este repositorio.
2. Clic en **"Report a vulnerability"** (Reportar vulnerabilidad de forma privada).
3. Describe: qué encontraste, cómo reproducirlo y, si es posible, el impacto.

Si no puedes usar ese canal, contacta por GitHub a [@seforozco-a11y](https://github.com/seforozco-a11y).

## Qué esperar

- **Acuso de recibo:** en cuanto sea posible (este es un proyecto pequeño mantenido por una persona).
- **Actualización de estado** mientras se investiga.
- **Crédito público** en el fix, si lo deseas (indícalo en tu reporte).

## Alcance (en scope)

- Endpoints públicos de la app desplegada (`/api/places`, `/api/reviews`, `/api/reports`, `/api/nearby`, `/api/images/*`).
- Panel de administración (`/api/admin/*`) — autenticación, autorización, sesión.
- Flujo de reporte/moderación UGC.
- Fuga de secretos en el repo (idealmente reportada por el canal privado en lugar de explotarse).

## Fuera de scope

- Ataques de denegación de servicio o spam de contenido (se mitigan con rate limiting; si encuentras una forma de evadirlo por diseño, eso SÍ es in-scope).
- Pruebas contra terceros (OpenStreetMap/Overpass, Vercel, Neon, Google Play).
- Ingeniería social de usuarios o del equipo.

## Medidas de seguridad ya implementadas

- **Fail closed en producción:** el panel admin NO tiene credenciales de respaldo en el código público; sin las variables `ADMIN_PIN`/`ADMIN_SECRET` el login queda inhabilitado (`src/lib/admin-auth.ts`).
- Sesión del admin: cookie httpOnly + firma HMAC-SHA256, rotación cada 12 h, comparación en tiempo constante.
- Anti fuerza bruta en login: bloqueo por IP pseudonimizada tras 5 fallos (15 min), registro pseudonimizado en BD.
- Rate limiting por IP pseudonimizada en endpoints públicos de escritura.
- Moderación previa de todo el contenido de usuarios (nada se publica directo) + reporte in-app de reseñas (cumplimiento UGC de Google Play).
- Sin secretos en el repo: credenciales solo como variables de entorno (Vercel / GitHub Secrets). El keystore de la APK vive únicamente en GitHub Secrets.
- Fotos comprimidas y validadas en el cliente; tamaño máximo por archivo.
