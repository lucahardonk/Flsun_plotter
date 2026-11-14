"""Pipeline immagine → bitmap → SVG (potrace) per l'import di PNG/JPG/BMP/TIFF/PDF."""
import base64
import io
import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any, Optional

from fastapi import HTTPException
from PIL import Image, ImageChops, ImageEnhance, ImageFilter, ImageOps, UnidentifiedImageError

IMAGE_EXT = {".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff"}
MAX_UPLOAD = 30 * 1024 * 1024
PREVIEW_MAX_PX = 1000     # lato massimo dell'anteprima (velocità)
VECTOR_MAX_PX = 2500      # lato massimo per la vettorizzazione (dettaglio vs. tempo)
PDF_DPI = 150

DEFAULT_PARAMS: dict[str, Any] = {
    "brightness": 1.0, "contrast": 1.0, "blur": 0, "invert": False,
    "edge_mode": "none", "threshold": 128, "dilation": 0, "turdsize": 2,
}


def parse_params(raw: Optional[str]) -> dict:
    """JSON stringa → parametri validati e limitati ai range ammessi."""
    p = dict(DEFAULT_PARAMS)
    if raw:
        try:
            data = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise HTTPException(400, f"params non è JSON valido: {exc}") from exc
        if not isinstance(data, dict):
            raise HTTPException(400, "params deve essere un oggetto JSON")
        p.update({k: v for k, v in data.items() if k in DEFAULT_PARAMS})
    clamp = lambda v, lo, hi, t: max(lo, min(hi, t(v)))  # noqa: E731
    try:
        p["brightness"] = clamp(p["brightness"], 0.1, 3.0, float)
        p["contrast"] = clamp(p["contrast"], 0.1, 3.0, float)
        p["blur"] = clamp(p["blur"], 0, 10, int)
        p["threshold"] = clamp(p["threshold"], 0, 255, int)
        p["dilation"] = clamp(p["dilation"], 0, 5, int)
        p["turdsize"] = clamp(p["turdsize"], 0, 100, int)
    except (TypeError, ValueError) as exc:
        raise HTTPException(400, f"parametro filtro non valido: {exc}") from exc
    p["invert"] = bool(p["invert"])
    if p["edge_mode"] not in ("none", "edges", "edges_only"):
        raise HTTPException(400, "edge_mode deve essere 'none', 'edges' o 'edges_only'")
    return p


def load_image(data: bytes, filename: str, content_type: str = "") -> Image.Image:
    """Bytes upload → PIL in scala di grigi ('L'). PDF: prima pagina a 150 dpi."""
    if not data:
        raise HTTPException(400, "File vuoto")
    if len(data) > MAX_UPLOAD:
        raise HTTPException(400, f"File troppo grande (max {MAX_UPLOAD // 1024 // 1024} MB)")
    ext = Path(filename or "").suffix.lower()
    is_pdf = ext == ".pdf" or content_type == "application/pdf" or data[:5] == b"%PDF-"
    if is_pdf:
        try:
            from pdf2image import convert_from_bytes
            from pdf2image.exceptions import PDFInfoNotInstalledError, PDFPageCountError, PDFSyntaxError
        except ImportError as exc:
            raise HTTPException(500, "pdf2image non installato sul server") from exc
        try:
            pages = convert_from_bytes(data, first_page=1, last_page=1, dpi=PDF_DPI)
        except PDFInfoNotInstalledError as exc:
            raise HTTPException(500, "poppler-utils non installato: impossibile leggere i PDF") from exc
        except (PDFPageCountError, PDFSyntaxError) as exc:
            raise HTTPException(400, f"PDF non leggibile: {exc}") from exc
        if not pages:
            raise HTTPException(400, "Il PDF non contiene pagine")
        img = pages[0]
    else:
        if ext and ext not in IMAGE_EXT:
            raise HTTPException(400, f"Formato non supportato ({ext}). Usa PNG, JPG, BMP, TIFF o PDF")
        try:
            img = Image.open(io.BytesIO(data))
            img.load()
        except (UnidentifiedImageError, OSError) as exc:
            raise HTTPException(400, "File immagine non riconosciuto o danneggiato") from exc
    # trasparenza → sfondo bianco (altrimenti le aree trasparenti diventano nere)
    if img.mode in ("RGBA", "LA", "P"):
        img = img.convert("RGBA")
        bg = Image.new("RGBA", img.size, (255, 255, 255, 255))
        img = Image.alpha_composite(bg, img)
    return img.convert("L")


def limit_size(img: Image.Image, max_px: int) -> Image.Image:
    if max(img.size) <= max_px:
        return img
    k = max_px / max(img.size)
    return img.resize((max(1, round(img.width * k)), max(1, round(img.height * k))), Image.LANCZOS)


def apply_filters(img: Image.Image, p: dict) -> Image.Image:
    """Ordine: luminosità, contrasto, blur, inversione, bordi, soglia, dilation. Esito: bitmap 'L' 0/255."""
    if p["brightness"] != 1.0:
        img = ImageEnhance.Brightness(img).enhance(p["brightness"])
    if p["contrast"] != 1.0:
        img = ImageEnhance.Contrast(img).enhance(p["contrast"])
    if p["blur"] > 0:
        img = img.filter(ImageFilter.GaussianBlur(p["blur"]))
    if p["invert"]:
        img = ImageOps.invert(img)
    if p["edge_mode"] != "none":
        # FIND_EDGES dà bordi chiari su nero: invertiti diventano linee nere su bianco (ciò che traccia la penna)
        edges = ImageOps.invert(img.filter(ImageFilter.FIND_EDGES))
        img = edges if p["edge_mode"] == "edges_only" else ImageChops.multiply(img, edges)
    t = p["threshold"]
    img = img.point(lambda v: 0 if v < t else 255, "L")
    if p["dilation"] > 0:
        # i tratti sono neri (0): MinFilter espande il nero (MaxFilter espanderebbe il bianco)
        img = img.filter(ImageFilter.MinFilter(2 * p["dilation"] + 1))
    return img


def to_png_b64(img: Image.Image) -> str:
    buf = io.BytesIO()
    img.convert("1").save(buf, format="PNG", optimize=True)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _num(v: Optional[str]) -> Optional[float]:
    if v in (None, "", "null", "auto"):
        return None
    try:
        f = float(v)
    except (TypeError, ValueError) as exc:
        raise HTTPException(400, f"dimensione target non valida: {v}") from exc
    if f <= 0:
        raise HTTPException(400, "Le dimensioni target devono essere > 0")
    return f


def target_size(w_px: int, h_px: int, tw: Optional[str], th: Optional[str]) -> tuple[float, float]:
    """Dimensioni finali in mm: se ne manca una si mantiene l'aspect ratio; se mancano entrambe 100 mm di larghezza."""
    w, h = _num(tw), _num(th)
    ratio = h_px / w_px
    if w is None and h is None:
        w = 100.0
    if w is None:
        w = h / ratio
    if h is None:
        h = w * ratio
    return round(w, 3), round(h, 3)


def vectorize(img: Image.Image, width_mm: float, height_mm: float, turdsize: int = 2) -> dict:
    """Bitmap 0/255 → potrace → SVG con width/height in mm (viewBox originale invariato)."""
    exe = shutil.which("potrace")
    if not exe:
        raise HTTPException(500, "potrace non installato sul server (apt-get install potrace)")
    if img.getextrema() == (255, 255):
        raise HTTPException(400, "Immagine tutta bianca dopo i filtri: abbassa la soglia o disattiva l'inversione")
    with tempfile.TemporaryDirectory(prefix="plottercam_") as tmp:
        src, dst = Path(tmp) / "in.bmp", Path(tmp) / "out.svg"
        img.convert("1").save(src, format="BMP")
        try:
            res = subprocess.run([exe, "--svg", "--turdsize", str(turdsize), "--output", str(dst), str(src)],
                                 capture_output=True, text=True, timeout=120)
        except subprocess.TimeoutExpired as exc:
            raise HTTPException(500, "potrace: timeout (immagine troppo complessa?)") from exc
        if res.returncode != 0 or not dst.exists():
            raise HTTPException(500, f"potrace fallito: {res.stderr.strip() or res.returncode}")
        svg = dst.read_text()
    # sostituisce width/height (in pt) del tag <svg> con mm; il viewBox resta quello di potrace
    m = re.search(r"<svg\b[^>]*>", svg)
    if not m:
        raise HTTPException(500, "potrace ha prodotto un SVG non valido")
    tag = re.sub(r'\s(width|height)="[^"]*"', "", m.group(0))
    tag = tag.replace("<svg", f'<svg width="{width_mm}mm" height="{height_mm}mm"', 1)
    if "viewBox" not in tag:
        tag = tag.replace("<svg", f'<svg viewBox="0 0 {img.width} {img.height}"', 1)
    svg = svg[:m.start()] + tag + svg[m.end():]
    svg = re.sub(r"<\?xml[^>]*\?>\s*|<!DOCTYPE[^>]*>\s*", "", svg)
    return {"svg": svg, "width_mm": width_mm, "height_mm": height_mm, "paths_count": svg.count("<path")}
