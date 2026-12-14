#!/usr/bin/env python3
"""
EXTENSIÓN del catálogo (14-dic-2026): convierte los DOS Excel nuevos de la dueña
y los FUSIONA con scripts/data/categorias-excel.json (3,206 lugares ya importados).

Entradas:
  1. upload/manzanillo_categorias_2 reparado.xlsx — hoja "Todos" (221 lugares:
     birria, cafés, churros, creperías, bares, cantinas, hospedaje, centros de
     salud). Mismas 15 columnas del Excel original → mismo mapeo.
  2. upload/manzanillo_lugares_2.xlsx — hoja "Lugares" (46 lugares de comida de
     OpenStreetMap, columnas distintas: incluye Horario de OSM).

Reglas de la dueña (idénticas al 13-dic):
  - dirección (SOLO calle, sin colonia/ciudad/CP) + teléfono JUNTOS en address
    («Calle 5 de Mayo 34 · Tel. 314 353 9175»); calles «NINGUNO» se descartan.
  - Correo / Sitio web → tips. En el archivo OSM además Horario → tips
    («Horario: Lun-Sáb 16:30-22:00», días traducidos de Mo/Tu/… a español).
  - Categorías al vocabulario real de la app:
      birria/cafe/churros/creperia/mariscos/heladeria/fonda/loncheria/
      cenaduria/desayunos/hot dog → gastronomia
      bar/cantina → bares
      hotel/bungalows/hostal/motel (y combinaciones) → hotel
      centro de salud (DENUE y OSM) → hospital

Dedup PRE-limpieza (solo exactos): mismo nombre normalizado a <150 m dentro de
la fusión (p. ej. «Hostal y Bar Olas Altas» repetido entre hojas, o el mismo
lugar OSM en los dos archivos). Los duplicados contra el catálogo de la BD los
omite el importador TS con sus reglas calibradas A/B — aquí NO se decide eso.

Salida: scripts/data/categorias-excel.json (3,206 base + nuevos) + reporte.
"""
import json
import math
import re
import sys
import unicodedata
from collections import Counter
from pathlib import Path

import openpyxl

REPO = Path(__file__).resolve().parent.parent
BASE_JSON = REPO / "scripts" / "data" / "categorias-excel.json"
# Los Excel de la dueña viven en el directorio de subidas del sandbox (fuera del repo)
UPLOADS = Path("/home/z/my-project/upload")
XLSX1 = UPLOADS / "manzanillo_categorias_2 reparado.xlsx"
XLSX2 = UPLOADS / "manzanillo_lugares_2.xlsx"

HEADERS = ["Nombre", "Categoria(s)", "Fuente", "Clase / Etiqueta", "Estrato",
           "Latitud", "Longitud", "Localidad", "Colonia", "Direccion", "CP",
           "Telefono", "Correo", "Sitio web", "Google Maps"]
IDX = {h: i for i, h in enumerate(HEADERS)}

# ── Categoría OSM → (categoría app, descripción) para los archivos nuevos
OSM_MAP = {
    "amenity=cafe": ("gastronomia", "Cafetería"),
    "amenity=fast_food": ("gastronomia", "Comida rápida"),
    "amenity=restaurant": ("gastronomia", "Restaurante"),
    "amenity=ice_cream": ("gastronomia", "Heladería"),
    "tourism=hotel": ("hotel", "Hotel"),
    "amenity=bar": ("bares", "Bar"),
    "amenity=clinic": ("hospital", "Centro de salud"),
    "amenity=doctors": ("hospital", "Centro de salud"),
    "amenity=hospital": ("hospital", "Hospital"),
    "healthcare=centre": ("hospital", "Centro de salud"),
}

# Traducción de los códigos de día de opening_hours de OSM
DAY_ES = {"Mo": "Lun", "Tu": "Mar", "We": "Mié", "Th": "Jue",
          "Fr": "Vie", "Sa": "Sáb", "Su": "Dom"}
DAY_RE = re.compile(r"\b(Mo|Tu|We|Th|Fr|Sa|Su)\b")

# Palabras de la dueña (columna "Palabra(s) clave") → todas son comida
FOOD_KEYWORDS = True

CUISINE_ES = {
    "fish": "pescados", "seafood": "mariscos", "mexican": "mexicana",
    "breakfast": "desayunos", "steak_house": "cortes", "burger": "hamburguesas",
    "ice_cream": "helados", "coffee_shop": "café", "bubble_tea": "té de burbujas",
    "sandwich": "sándwiches", "wings": "alitas", "hot_dog": "hot dogs",
    "cake": "pasteles", "crepe": "crepas", "chicken": "pollo", "pizza": "pizza",
}
FOOD_BASE_ES = {
    "restaurant": "Restaurante", "cafe": "Cafetería", "fast_food": "Comida rápida",
    "ice_cream": "Heladería", "bar": "Bar", "pub": "Bar", "pharmacy": "Farmacia",
}


def norm(s: str) -> str:
    s = unicodedata.normalize("NFD", (s or "").lower())
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]", "", s)


def dist_m(a: tuple, b: tuple) -> float:
    alat, alng = a
    blat, blng = b
    R = 6371
    p1, p2 = math.radians(alat), math.radians(blat)
    dlat = math.radians(blat - alat)
    dlng = math.radians(blng - alng)
    h = math.sin(dlat / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlng / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h)) * 1000


# ── Helpers idénticos a build-categorias-excel.py (13-dic) ──
JUNK_STREET = re.compile(
    r"^(ninguno|sin nombre|sin direccion|sin domicilio|s/?n\.?|no aplica|"
    r"calle (ninguno|sin nombre)|av(enuida)?\.? (ninguno|sin nombre)|"
    r"(calle|av) ([.-]))", re.IGNORECASE)
PARTICLES = {"de", "del", "la", "las", "los", "el", "y", "en", "a", "al", "e", "o", "u"}
KEEP_CAPS = {"OXXO", "SIM", "TM", "KM", "II", "III", "IV", "VI", "IX", "XI", "XII"}


def title_token(i: int, w: str) -> str:
    if any(c.islower() for c in w) or any(c.isdigit() for c in w):
        return w
    if "." in w:
        return w
    core = w.strip(".,")
    if core in KEEP_CAPS:
        return w
    if i > 0 and core.lower() in PARTICLES:
        return core.lower()
    return w[:1].upper() + w[1:].lower()


def title_case_es(s: str) -> str:
    return " ".join(title_token(i, w) for i, w in enumerate(s.split()))


def clean_phone(raw: str) -> tuple[str | None, str]:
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


def build_address(street: str, phones: list[str]) -> tuple[str | None, Counter]:
    """Dirección (solo calle) + teléfono(s) JUNTOS. Varios teléfonos → «Tel. A / B»."""
    notes = Counter()
    tels = []
    for p in phones:
        if not p or not p.strip():
            continue
        tel, note = clean_phone(p)
        if note:
            notes[note] += 1
        if tel:
            tels.append(tel)
    parts = []
    st = (street or "").strip()
    if st and not JUNK_STREET.match(st):
        parts.append(title_case_es(st))
    if tels:
        parts.append("Tel. " + " / ".join(tels))
    return (" · ".join(parts) if parts else None), notes


def strip_city(street: str) -> str:
    """El archivo OSM trae «Avenida X #1316, Manzanillo» — solo calle."""
    return re.sub(r",\s*(Manzanillo|Colima|Manzanillo, Colima).*$", "", street,
                  flags=re.IGNORECASE).strip()


def osm_hours_es(raw: str) -> str:
    return DAY_RE.sub(lambda m: DAY_ES[m.group(1)], raw.strip())


def add_row(rows: list, index: list, rec: dict, stats: Counter, cat_count: Counter):
    """Fusión con dedup PRE exacto: mismo nombre normalizado <150 m."""
    key_loc = (round(rec["lat"], 5), round(rec["lng"], 5))
    for i, r in enumerate(index):
        if r["n"] == norm(rec["name"]) and dist_m((rec["lat"], rec["lng"]), r["loc"]) < 150:
            stats["duplicado_fusion"] += 1
            # conservar la fila con más datos (address/tips llenos ganan)
            old = rows[i]
            old_rich = bool(old["address"]) + bool(old["tips"])
            new_rich = bool(rec["address"]) + bool(rec["tips"])
            if new_rich > old_rich:
                rows[i] = rec
                stats["fusion_enriquece"] += 1
            return
    index.append({"n": norm(rec["name"]), "loc": key_loc})
    rows.append(rec)
    cat_count[rec["category"]] += 1


def main():
    base = json.loads(BASE_JSON.read_text(encoding="utf8"))
    n_base = len(base)
    rows = list(base)
    index = [{"n": norm(r["name"]), "loc": (round(r["lat"], 5), round(r["lng"], 5))}
             for r in base]
    stats = Counter()
    phone_anoms = Counter()
    cat_count = Counter()

    # ══ Archivo 1: manzanillo_categorias_2 reparado.xlsx (hoja Todos) ══
    wb = openpyxl.load_workbook(XLSX1, read_only=True, data_only=True)
    ws = wb["Todos"]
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

        # ── Categoría: hospedaje > bares > salud > comida (combos «bar, hostal»)
        if fuente == "OpenStreetMap":
            # la etiqueta puede ser compuesta («amenity=clinic healthcare=clinic»):
            # prueba la cadena completa y luego prefijos token a token
            category = description = None
            tokens = clase.split()
            for cand in [" ".join(tokens[:k]) for k in range(len(tokens), 0, -1)] if tokens else []:
                base_cand = cand.split(" cuisine=")[0].strip()
                if base_cand in OSM_MAP:
                    category, description = OSM_MAP[base_cand]
                    break
            if category is None:
                # fila OSM sin etiqueta de clase usable (p. ej. «*»): cae al
                # mapeo por la columna Categoria(s), igual que las DENUE
                if cats & {"hotel", "bungalows", "hostal", "motel"}:
                    category, description = "hotel", "Hospedaje"
                elif cats & {"bar", "cantina"}:
                    category, description = "bares", "Bar"
                else:
                    category, description = ("otro", clase or "Lugar de interés turístico")
        elif cats & {"hotel", "bungalows", "hostal", "motel"}:
            category, description = "hotel", clase or "Hospedaje"
        elif cats & {"bar", "cantina"}:
            category, description = "bares", clase or "Bar"
        elif "centro de salud" in cats or "farmacia" in cats or "hospitales" in cats:
            category, description = "hospital", clase or "Centro de salud"
        else:
            category, description = "gastronomia", clase or "Lugar para comer"

        address, notes = build_address(street, [p for p in phone.split(";") if p.strip()])
        phone_anoms.update(notes)
        tips_parts = []
        if correo:
            tips_parts.append(f"Correo: {correo}")
        if web:
            tips_parts.append(f"Sitio web: {web}")
        tips = " · ".join(tips_parts) if tips_parts else None

        add_row(rows, index, {
            "name": name,
            "category": category,
            "description": description.strip(),
            "lat": lat,
            "lng": lng,
            "address": address,
            "tips": tips,
            "fuente": fuente,
        }, stats, cat_count)

    n_after_1 = len(rows)

    # ══ Archivo 2: manzanillo_lugares_2.xlsx (hoja Lugares, OSM comida) ══
    wb2 = openpyxl.load_workbook(XLSX2, read_only=True, data_only=True)
    ws2 = wb2["Lugares"]
    hdr2 = [h for h in next(ws2.iter_rows(min_row=1, max_row=1, values_only=True))]
    I2 = {h: i for i, h in enumerate(hdr2)}
    for i, row in enumerate(ws2.iter_rows(min_row=2, values_only=True)):
        if not row or row[I2["Nombre completo"]] is None or not str(row[I2["Nombre completo"]]).strip():
            stats["sin_nombre"] += 1
            continue
        name = title_case_es(str(row[I2["Nombre completo"]]).strip())
        try:
            lat, lng = float(row[I2["Latitud"]]), float(row[I2["Longitud"]])
        except (TypeError, ValueError):
            stats["sin_coords"] += 1
            continue
        if not (-90 <= lat <= 90 and -180 <= lng <= 180) or (lat == 0 and lng == 0):
            stats["coords_invalidas"] += 1
            continue
        cats_osm = str(row[I2["Categoria OSM"]] or "").strip()  # «restaurant / fish;mexican;seafood»
        base_tag, _, cuisine = cats_osm.partition("/")
        base_tag = base_tag.strip()
        cusines = [c.strip() for c in cuisine.split(";") if c.strip()] if cuisine else []
        category = "gastronomia"  # todas las palabras clave del archivo son comida
        desc_base = FOOD_BASE_ES.get(base_tag, "Lugar para comer")
        if cusines:
            cus_es = [CUISINE_ES.get(c, c) for c in cusines]
            description = f"{desc_base} ({', '.join(cus_es)})"
        else:
            description = desc_base
        street = strip_city(str(row[I2["Direccion"]] or "").strip())
        phones = [p for p in str(row[I2["Telefono"]] or "").split(";") if p.strip()]
        horario = str(row[I2["Horario"]] or "").strip()
        web = str(row[I2["Sitio web"]] or "").strip()

        address, notes = build_address(street, phones)
        phone_anoms.update(notes)
        tips_parts = []
        if horario:
            tips_parts.append(f"Horario: {osm_hours_es(horario)}")
        if web:
            tips_parts.append(f"Sitio web: {web}")
        tips = " · ".join(tips_parts) if tips_parts else None

        add_row(rows, index, {
            "name": name,
            "category": category,
            "description": description.strip(),
            "lat": lat,
            "lng": lng,
            "address": address,
            "tips": tips,
            "fuente": "OpenStreetMap",
        }, stats, cat_count)

    rows.sort(key=lambda r: (r["name"], r["lat"], r["lng"]))
    BASE_JSON.write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf8")

    nuevos = len(rows) - n_base
    print(f"Base: {n_base} · tras archivo 1: {n_after_1} (+{n_after_1-n_base}) · "
          f"tras archivo 2: {len(rows)} (+{len(rows)-n_after_1}) · NUEVOS TOTAL: {nuevos}")
    print(f"Stats: {dict(stats)}")
    print(f"Categorías agregadas: {dict(cat_count.most_common())}")
    print(f"Teléfonos con anomalía: {dict(phone_anoms) or 'ninguno'}")
    print(f"JSON final: {len(rows)} filas")


if __name__ == "__main__":
    main()
