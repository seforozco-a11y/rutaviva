#!/usr/bin/env python3
"""
Convierte la hoja "Todos" de manzanillo_categorias.xlsx (3,206 lugares DENUE+OSM)
al JSON que consumirá el importador multi-categoría de RutaViva.

Reglas de mapeo definidas por la dueña del proyecto (13-dic-2026):
  - "acomodar toda la información posible en los espacios correspondientes,
    en especial la dirección y teléfonos": la dirección y el teléfono van
    JUNTOS en el campo Dirección (opcional) de la app (schema: address),
    porque SingularPlace NO tiene columna de teléfono.
  - La dirección es SOLO el nombre de la calle (con número): se omite colonia,
    ciudad, CP y localidad (columnas aparte en el Excel, pedidas fuera).
  - Los duplicados contra el catálogo los omite el importador (misma lógica
    calibrada del 3-dic); aquí solo se limpia y normaliza.

Salida: scripts/data/categorias-excel.json + estadísticas para el estimado
de espacio en la base de datos.
"""
import json
import re
import openpyxl
from collections import Counter

import sys
# Uso: python3 scripts/build-categorias-excel.py [excel.xlsx [salida.json]]
# (rutas relativas al directorio del repo)
REPO = __import__("pathlib").Path(__file__).resolve().parent.parent
XLSX = sys.argv[1] if len(sys.argv) > 1 else str(REPO / "upload" / "manzanillo_categorias.xlsx")
OUT = sys.argv[2] if len(sys.argv) > 2 else str(REPO / "scripts" / "data" / "categorias-excel.json")

HEADERS = ["Nombre", "Categoria(s)", "Fuente", "Clase / Etiqueta", "Estrato",
           "Latitud", "Longitud", "Localidad", "Colonia", "Direccion", "CP",
           "Telefono", "Correo", "Sitio web", "Google Maps"]
IDX = {h: i for i, h in enumerate(HEADERS)}

# ── Categorías de la app (src/lib/geo.ts: SINGULAR_CATEGORIES + SERVICE_PLACE_CATEGORIES)
OSM_CATEGORY = {
    "leisure=park": "parque",
    "leisure=garden": "parque",
    "natural=beach": "playa",
    "tourism=viewpoint": "mirador",
    "tourism=museum": "museo",
    "place=square": "plaza",
    "historic=monument": "monumento",
    "historic=memorial": "monumento",
    "shop=mall": "tiendas",
}
OSM_DESC = {
    "leisure=park": "Parque público",
    "leisure=garden": "Jardín público",
    "natural=beach": "Playa",
    "tourism=viewpoint": "Mirador",
    "tourism=museum": "Museo",
    "place=square": "Plaza pública",
    "historic=monument": "Monumento histórico",
    "historic=memorial": "Memorial",
    "shop=mall": "Centro comercial",
}

# Direcciones-basura del DENUE (la calle no existe; solo se conserva el teléfono)
JUNK_STREET = re.compile(
    r"^(ninguno|sin nombre|sin direccion|sin domicilio|s/?n\.?|no aplica|"
    r"calle (ninguno|sin nombre)|av(enuida)?\.? (ninguno|sin nombre)|"
    r"(calle|av) ([.-]))", re.IGNORECASE)

PARTICLES = {"de", "del", "la", "las", "los", "el", "y", "en", "a", "al", "e", "o", "u"}
# Tokens que SI deben quedarse en mayúsculas (escaneo real del dataset):
# marcas (OXXO), siglas sin punto (SIM, TM, KM) y números romanos.
KEEP_CAPS = {"OXXO", "SIM", "TM", "KM", "II", "III", "IV", "VI", "IX", "XI", "XII"}


def title_token(i: int, w: str) -> str:
    """Un token ya en caja mixta (OpenStreetMap, 'int. 2124') NO se toca.
    Un token con dígitos tampoco ('5', '104', 'E10832', '7-ELEVEN')."""
    if any(c.islower() for c in w) or any(c.isdigit() for c in w):
        return w
    if "." in w:  # siglas con punto: S.A., C.A.R.A.
        return w
    core = w.strip(".,")
    if core in KEEP_CAPS:
        return w
    if i > 0 and core.lower() in PARTICLES:
        return core.lower()
    return w[:1].upper() + w[1:].lower()


def title_case_es(s: str) -> str:
    """Caja título para textos del DENUE (que llega EN MAYÚSCULAS). Los
    nombres ya en caja mixta (OpenStreetMap) quedan token a token intactos."""
    return " ".join(title_token(i, w) for i, w in enumerate(s.split()))


def clean_phone(raw: str) -> tuple[str | None, str]:
    """Devuelve (teléfono normalizado, nota de anomalía)."""
    digits = re.sub(r"\D", "", raw)
    if len(digits) == 10:
        return f"{digits[:3]} {digits[3:6]} {digits[6:]}", ""
    if len(digits) == 12 and digits.startswith("52"):
        d = digits[2:]
        return f"{d[:3]} {d[3:6]} {d[6:]}", "lada 52"
    if len(digits) == 11 and digits.startswith("52"):
        d = digits[2:]
        return f"{d[:3]} {d[3:6]} {d[6:]}", "lada 52 (11)"
    if not digits:
        return None, ""
    return None, f"crudo({len(digits)})"


def build_address(street: str, phone: str | None) -> tuple[str | None, str]:
    """Instrucción de la dueña: dirección (solo calle) + teléfono JUNTOS en
    el campo Dirección (opcional). Formato: «Calle 5 de Mayo 34 · Tel. 314 353 9175»."""
    note = ""
    tel = None
    if phone and phone.strip():
        tel, note = clean_phone(phone)
    parts = []
    st = street.strip() if street else ""
    if st and not JUNK_STREET.match(st):
        parts.append(title_case_es(st))
    if tel:
        parts.append(f"Tel. {tel}")
    return (" · ".join(parts) if parts else None), note


def main():
    wb = openpyxl.load_workbook(XLSX, read_only=True, data_only=True)
    ws = wb["Todos"]

    # ── Identificar el duplicado entre hojas (1753+361+115+978 = 3207 vs 3206)
    sheet_keys: dict[str, set] = {}
    for sh in ("Alimentos y bebidas", "Salud", "Turismo y espacios", "Comercio y servicios"):
        keys = set()
        for i, row in enumerate(wb[sh].iter_rows(values_only=True)):
            if i == 0:
                continue
            keys.add((str(row[IDX["Nombre"]]).strip(), round(float(row[IDX["Latitud"]]), 6),
                      round(float(row[IDX["Longitud"]]), 6)))
        sheet_keys[sh] = keys
    seen: set = set()
    cross_dupes = []
    for sh, keys in sheet_keys.items():
        for k in keys:
            if k in seen:
                cross_dupes.append((sh, k))
            seen.add(k)

    rows_out = []
    cat_count = Counter()
    stats = Counter()
    phone_anoms = Counter()
    long_streets = []
    text_bytes = 0

    for i, row in enumerate(ws.iter_rows(values_only=True)):
        if i == 0:
            continue
        name = row[IDX["Nombre"]]
        if name is None or not str(name).strip():
            stats["sin_nombre"] += 1
            continue
        name = title_case_es(str(name).strip())
        try:
            lat, lng = float(row[IDX["Latitud"]]), float(row[IDX["Longitud"]])
        except (TypeError, ValueError):
            stats["sin_coords"] += 1
            continue
        if not (-90 <= lat <= 90 and -180 <= lng <= 180) or (lat == 0 and lng == 0):
            stats["coords_invalidas"] += 1
            continue

        cats_raw = str(row[IDX["Categoria(s)"]] or "").strip()
        cats = {t.strip().lower() for t in cats_raw.split(",") if t.strip()}
        fuente = str(row[IDX["Fuente"]] or "").strip()
        clase = str(row[IDX["Clase / Etiqueta"]] or "").strip()
        street = str(row[IDX["Direccion"]] or "").strip()
        phone = str(row[IDX["Telefono"]] or "").strip()
        correo = str(row[IDX["Correo"]] or "").strip().lower()
        web = str(row[IDX["Sitio web"]] or "").strip()

        # ── Categoría según hoja de origen (fuente) y etiquetas
        if fuente == "OpenStreetMap":
            category = OSM_CATEGORY.get(clase, "otro")
            description = OSM_DESC.get(clase, "Lugar de interés turístico")
        elif "farmacia" in cats:
            category, description = "pharmacy", clase or "Farmacia"
        elif "hospitales" in cats:
            category, description = "hospital", clase or "Hospital"
        elif fuente == "DENUE (INEGI)" and cats and cats <= {"clinicas", "consultorio", "laboratorios", "salud", "enfermerias", "asilos", "opticas"} - {"farmacia", "hospitales"}:
            category, description = "servicios", clase or "Servicio de salud"
        elif "gasolineras" in cats:
            category, description = "fuel", clase or "Gasolinera"
        elif "bares" in cats:
            category, description = "bares", clase or "Bar"
        elif "discotecas" in cats:
            category, description = "otro", clase or "Discoteca"
        elif cats & {"abarrotes", "estanquillo", "tiendas", "supermercados", "minisupers"}:
            category, description = "tiendas", clase or "Tienda"
        else:
            category, description = "gastronomia", clase or "Lugar para comer"

        address, note = build_address(street, phone)
        if note:
            phone_anoms[note] += 1
        if street and len(street) > 55:
            long_streets.append((name, street))
        if street and JUNK_STREET.match(street):
            stats["calle_basura"] += 1

        tips = None
        tparts = []
        if correo:
            tparts.append(f"Correo: {correo}")
        if web:
            tparts.append(f"Sitio web: {web}")
        if tparts:
            tips = " · ".join(tparts)

        if address is None and not phone:
            stats["sin_direccion_ni_tel"] += 1

        rec = {
            "name": name,
            "category": category,
            "description": description.strip(),
            "lat": lat,
            "lng": lng,
            "address": address,
            "tips": tips,
            "fuente": fuente,
        }
        rows_out.append(rec)
        cat_count[category] += 1
        text_bytes += len(rec["name"].encode()) + len(rec["description"].encode()) \
            + len((rec["address"] or "").encode()) + len((rec["tips"] or "").encode())

    # orden alfabético para diffs legibles (igual que lugares-excel.json)
    rows_out.sort(key=lambda r: (r["name"], r["lat"], r["lng"]))

    # Marca "La Comer" (la partícula no es artículo aquí)
    for r in rows_out:
        r["name"] = r["name"].replace(" la Comer", " La Comer")

    with open(OUT, "w", encoding="utf8") as f:
        json.dump(rows_out, f, ensure_ascii=False, indent=1)

    print(f"Filas convertidas: {len(rows_out)}")
    print(f"Categorías: {dict(cat_count.most_common())}")
    print(f"Stats: {dict(stats)}")
    print(f"Teléfonos con anomalía: {dict(phone_anoms) or 'ninguno'}")
    print(f"Calles >55 chars: {len(long_streets)} (ej: {long_streets[:2]})")
    print(f"TEXTO total: {text_bytes} bytes ({text_bytes/1024:.1f} KB) · promedio {text_bytes/len(rows_out):.0f} B/lugar")
    print(f"Duplicado entre hojas ({len(cross_dupes)}): {cross_dupes[:3]}")

    # muestras para revisión visual
    print("\n── Muestras ──")
    for cat in ("gastronomia", "tiendas", "pharmacy", "hospital", "servicios", "fuel", "bares", "parque", "playa", "mirador", "otro"):
        for r in rows_out:
            if r["category"] == cat:
                print(f"[{cat}] {r['name']} | {r['description'][:50]} | dir={r['address']} | tips={r['tips']}")
                break


if __name__ == "__main__":
    main()
