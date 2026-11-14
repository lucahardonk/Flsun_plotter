"""
DXF → SVG converter per PlotterCAM.

Usa ezdxf per leggere il DXF (R12–R2018, ASCII o binario), esplode i blocchi (INSERT),
approssima curve (ARC, CIRCLE, ELLIPSE, SPLINE, bulge delle polilinee) con segmenti e
converte i testi in tracciati. L'SVG prodotto ha Y verso il basso (come richiesto da
parseSvg nel frontend), width/height in mm e un <g> per colore.
"""
import io
import logging
from html import escape
from typing import Optional

import ezdxf
from ezdxf import colors as ezcolors, recover
from ezdxf.disassemble import recursive_decompose
from ezdxf.path import make_path

log = logging.getLogger("plottercam.dxf")

# fattore → mm per $INSUNITS (0 = non specificato → si assume mm)
UNIT_TO_MM = {0: 1.0, 1: 25.4, 2: 304.8, 4: 1.0, 5: 10.0, 6: 1000.0, 8: 0.0000254, 9: 0.0254, 10: 914.4, 14: 100.0}
CURVE_TYPES = {"LINE", "ARC", "CIRCLE", "ELLIPSE", "SPLINE", "LWPOLYLINE", "POLYLINE", "HELIX"}
TEXT_TYPES = {"TEXT", "MTEXT", "ATTRIB"}
MAX_POINTS = 2_000_000


def _read(data: bytes):
    if not data:
        raise ValueError("File DXF vuoto")
    try:
        doc, auditor = recover.read(io.BytesIO(data))
    except ezdxf.DXFStructureError as e:
        raise ValueError(f"File DXF non valido: {e}") from e
    if auditor.has_errors:
        log.warning("DXF con %d errori corretti dall'auditor", len(auditor.errors))
    return doc


def _entity_color(entity, doc) -> str:
    """Colore effettivo (true color / ACI / BYLAYER) → hex CSS. Il nero (ACI 7/250) diventa bianco su sfondo scuro."""
    try:
        if entity.dxf.hasattr("true_color"):
            r, g, b = ezcolors.int2rgb(entity.dxf.true_color)
            return f"#{r:02x}{g:02x}{b:02x}"
        aci = entity.dxf.get("color", 256)
        if aci == 256:  # BYLAYER
            layer = doc.layers.get(entity.dxf.get("layer", "0"))
            if layer is not None:
                if layer.dxf.hasattr("true_color"):
                    r, g, b = ezcolors.int2rgb(layer.dxf.true_color)
                    return f"#{r:02x}{g:02x}{b:02x}"
                aci = abs(layer.color)
            else:
                aci = 7
        if aci in (0, 7, 256):  # BYBLOCK/bianco-nero
            return "#ffffff"
        r, g, b = ezcolors.aci2rgb(aci)
        return f"#{r:02x}{g:02x}{b:02x}"
    except Exception:
        return "#ffffff"


def _text_paths(entity):
    """Testo → lista di ezdxf Path (contorni del font). Vuoto se nessun font disponibile."""
    try:
        from ezdxf.addons import text2path
        return list(text2path.make_paths_from_entity(entity))
    except Exception as e:
        log.debug("testo non convertito: %s", e)
        return []


def dxf_to_svg(data: bytes, target_width_mm: Optional[float] = None,
               target_height_mm: Optional[float] = None, tol: float = 0.05) -> dict:
    """
    Converte bytes DXF in SVG.
    Ritorna: {"svg", "width_mm", "height_mm", "entity_count", "layer_colors", "skipped", "units_mm"}
    """
    doc = _read(data)
    unit = UNIT_TO_MM.get(doc.header.get("$INSUNITS", 0), 1.0)
    msp = doc.modelspace()

    polylines_by_color: dict[str, list[list[tuple[float, float]]]] = {}
    entity_count = skipped = npts = 0
    min_x = min_y = float("inf")
    max_x = max_y = float("-inf")
    # tolleranza di approssimazione in unità DXF
    dist = max(tol / unit, 1e-6)

    for entity in recursive_decompose(msp):
        dxftype = entity.dxftype()
        try:
            if dxftype in CURVE_TYPES:
                paths = [make_path(entity)]
            elif dxftype in TEXT_TYPES:
                paths = _text_paths(entity)
            else:
                skipped += 1
                continue
        except Exception as e:
            log.debug("entità %s ignorata: %s", dxftype, e)
            skipped += 1
            continue
        if not paths:
            skipped += 1
            continue

        color = _entity_color(entity, doc)
        added = False
        for path in paths:
            for sub in path.sub_paths():
                try:
                    pts = [(v.x, v.y) for v in sub.flattening(dist, segments=8)]
                except Exception:
                    continue
                if len(pts) < 2:
                    continue
                npts += len(pts)
                if npts > MAX_POINTS:
                    raise ValueError("DXF troppo complesso (oltre 2 milioni di punti)")
                for x, y in pts:
                    if x < min_x: min_x = x
                    if x > max_x: max_x = x
                    if y < min_y: min_y = y
                    if y > max_y: max_y = y
                polylines_by_color.setdefault(color, []).append(pts)
                added = True
        if added:
            entity_count += 1
        else:
            skipped += 1

    if not entity_count:
        raise ValueError("DXF vuoto o senza entità supportate")

    w_dxf, h_dxf = max_x - min_x, max_y - min_y
    nat_w, nat_h = w_dxf * unit, h_dxf * unit
    if nat_w <= 0 and nat_h <= 0:
        raise ValueError("Geometria DXF degenere (dimensione nulla)")

    tw = float(target_width_mm) if target_width_mm else None
    th = float(target_height_mm) if target_height_mm else None
    if (tw is not None and tw <= 0) or (th is not None and th <= 0):
        raise ValueError("Le dimensioni target devono essere > 0")
    if tw and th:
        out_w, out_h = tw, th
    elif tw:
        out_w, out_h = tw, (nat_h * tw / nat_w if nat_w else 0)
    elif th:
        out_w, out_h = (nat_w * th / nat_h if nat_h else 0), th
    else:
        out_w, out_h = nat_w, nat_h

    # SVG con Y verso il basso: y_svg = max_y - y
    def fmt(v: float) -> str:
        return f"{v:.4f}".rstrip("0").rstrip(".")

    groups = []
    for color, pls in polylines_by_color.items():
        ds = []
        for pts in pls:
            closed = len(pts) > 2 and pts[0] == pts[-1]
            body = " ".join(f"{fmt(x - min_x)},{fmt(max_y - y)}" for x, y in (pts[:-1] if closed else pts))
            ds.append(f"M{body}{' Z' if closed else ''}")
        groups.append(
            f'<g id="color-{color[1:]}" stroke="{color}" fill="none">\n'
            + "\n".join(f'<path d="{d}"/>' for d in ds)
            + "\n</g>"
        )

    vb_w, vb_h = max(w_dxf, 1e-6), max(h_dxf, 1e-6)
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{fmt(max(out_w, 1e-3))}mm" height="{fmt(max(out_h, 1e-3))}mm" '
        f'viewBox="0 0 {fmt(vb_w)} {fmt(vb_h)}" stroke-width="{fmt(max(vb_w, vb_h) / 500)}" '
        f'stroke-linecap="round" stroke-linejoin="round">\n'
        f"<title>{escape('DXF import')}</title>\n" + "\n".join(groups) + "\n</svg>"
    )
    return {
        "svg": svg,
        "width_mm": round(out_w, 2),
        "height_mm": round(out_h, 2),
        "entity_count": entity_count,
        "layer_colors": list(polylines_by_color.keys()),
        "skipped": skipped,
        "units_mm": unit,
    }
