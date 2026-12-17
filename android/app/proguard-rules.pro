# ─────────────────────────────────────────────────────────────────────────────
# Reglas R8/ProGuard de RutaViva (Android)
#
# Google Play · Product Requirements (feb-2027): las apps con >10 MB de DEX
# necesitan ≥25 % de optimización/encogido/ofuscación. Esta app anda por
# ~3-5 MB de DEX (envoltura WebView con 3 plugins), así que está EXENTA —
# R8 activado en build.gradle es adelanto: DEX más pequeño, menos RAM de
# código y APK más ligera, manteniendo la app lejos del umbral.
#
# El puente de Capacito registra plugins y métodos por REFLEXIÓN: sin las
# reglas keep de abajo, R8 podría borrar o renombrar lo que el WebView busca
# por nombre y la app moriría en blanco al abrir.
# ─────────────────────────────────────────────────────────────────────────────

# ── Capacitor core: puente, WebView y runtime por reflexión ──
-keep class com.getcapacitor.** { *; }
-keep @interface com.getcapacitor.** { *; }
-keepclassmembers class com.getcapacitor.** { *; }

# ── Plugins anotados con @CapacitorPlugin (los nuestros y los oficiales:
#    Geolocation, SplashScreen y RutaVivaNative) ──
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
}

# ── Puente JS del WebView (interfaz @JavascriptInterface) ──
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# ── Plugin propio de RutaViva ──
-keep class com.rutaviva.colima.** { *; }

# ── Dependencias opcionales que los plugins tantean en runtime ──
-dontwarn io.requery.android.database.**
-dontwarn net.zetetic.database.**

# ── Trazas legibles si ella reporta un fallo ──
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
