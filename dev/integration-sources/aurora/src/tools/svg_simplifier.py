"""Convierte el SVG del Pizarrón en un componente Preact/HTM simplificado.

El Pizarrón exporta cada trazo como un `<path>` con comandos Bézier (`Q`/`C`),
muestreados por el motor de dibujo a decenas de puntos por trazo. Enviarlo tal
cual a un componente es pesado (23 KB para un cursor de 4 trazos) y difícil de
editar a mano. Este módulo:

1. Parsea los `<path>` con M/L/Q/C/Z a listas de puntos (Bézier → 8 samples).
2. Aplica Ramer-Douglas-Peucker (ε configurable) para reducir puntos sin
   perder forma: 23 KB → ~1.4 KB con ε=1.5 en el cursor de prueba.
3. Normaliza el bounding box al viewBox pedido (default 0 0 100 100).
4. Emite el JS/HTM del componente con los trazos como `<polyline>`.

El resultado es un componente Preact normal, editable en Live Code, escalable
y con el gradiente galaxy de Aurora opcional.
"""
from __future__ import annotations

import re

# ---------------------------------------------------------------------------
# Parser de `d` de SVG
# ---------------------------------------------------------------------------

_TOK = re.compile(r'[MLQCZmlqcz]|-?\d*\.?\d+(?:e-?\d+)?')
_SAMPLES_PER_CURVE = 8


def _bezier_q(p0, p1, p2, samples=_SAMPLES_PER_CURVE):
    x0, y0 = p0; x1, y1 = p1; x2, y2 = p2
    out = []
    for i in range(1, samples + 1):
        t = i / samples
        mt = 1 - t
        out.append((mt * mt * x0 + 2 * mt * t * x1 + t * t * x2,
                    mt * mt * y0 + 2 * mt * t * y1 + t * t * y2))
    return out


def _bezier_c(p0, p1, p2, p3, samples=_SAMPLES_PER_CURVE):
    x0, y0 = p0; x1, y1 = p1; x2, y2 = p2; x3, y3 = p3
    out = []
    for i in range(1, samples + 1):
        t = i / samples
        mt = 1 - t
        a = mt ** 3; b = 3 * mt * mt * t; c = 3 * mt * t * t; d = t ** 3
        out.append((a * x0 + b * x1 + c * x2 + d * x3,
                    a * y0 + b * y1 + c * y2 + d * y3))
    return out


def parse_path(d: str) -> list[list[tuple[float, float]]]:
    """Devuelve una lista de subpaths (cada uno = lista de puntos (x, y))."""
    tokens = _TOK.findall(d)
    subpaths: list[list[tuple[float, float]]] = []
    current: list[tuple[float, float]] = []
    x = y = 0.0
    cmd = None
    i = 0
    while i < len(tokens):
        t = tokens[i]
        if t.isalpha():
            cmd = t
            if t in 'Zz':
                if current:
                    subpaths.append(current)
                    current = []
            i += 1
            continue
        try:
            if cmd in ('M', 'L', 'm', 'l'):
                nx, ny = float(tokens[i]), float(tokens[i + 1])
                if cmd in ('m', 'l'):
                    nx, ny = x + nx, y + ny
                x, y = nx, ny
                if cmd == 'M' and current:
                    subpaths.append(current)
                    current = []
                current.append((x, y))
                i += 2
            elif cmd in ('Q', 'q'):
                cx, cy, nx, ny = (float(tokens[i]), float(tokens[i + 1]),
                                  float(tokens[i + 2]), float(tokens[i + 3]))
                if cmd == 'q':
                    cx, cy = x + cx, y + cy
                    nx, ny = x + nx, y + ny
                current.extend(_bezier_q((x, y), (cx, cy), (nx, ny)))
                x, y = nx, ny
                i += 4
            elif cmd in ('C', 'c'):
                c1x, c1y, c2x, c2y, nx, ny = (float(tokens[i]), float(tokens[i + 1]),
                                              float(tokens[i + 2]), float(tokens[i + 3]),
                                              float(tokens[i + 4]), float(tokens[i + 5]))
                if cmd == 'c':
                    c1x, c1y = x + c1x, y + c1y
                    c2x, c2y = x + c2x, y + c2y
                    nx, ny = x + nx, y + ny
                current.extend(_bezier_c((x, y), (c1x, c1y), (c2x, c2y), (nx, ny)))
                x, y = nx, ny
                i += 6
            else:
                i += 1
        except (IndexError, ValueError):
            break
    if current:
        subpaths.append(current)
    return subpaths


# ---------------------------------------------------------------------------
# RDP (sin numpy: puro Python; el SVG del Pizarrón no es tan grande)
# ---------------------------------------------------------------------------

def _perp_dist(pt, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    l2 = dx * dx + dy * dy
    if l2 < 1e-12:
        return ((pt[0] - a[0]) ** 2 + (pt[1] - a[1]) ** 2) ** 0.5
    t = ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / l2
    if t < 0: t = 0
    elif t > 1: t = 1
    px, py = a[0] + t * dx, a[1] + t * dy
    return ((pt[0] - px) ** 2 + (pt[1] - py) ** 2) ** 0.5


def rdp(points: list[tuple[float, float]], eps: float) -> list[tuple[float, float]]:
    if len(points) < 3:
        return list(points)
    stack = [(0, len(points) - 1)]
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    while stack:
        a, b = stack.pop()
        if b - a < 2:
            continue
        dmax, idx = 0.0, -1
        for k in range(a + 1, b):
            d = _perp_dist(points[k], points[a], points[b])
            if d > dmax:
                dmax, idx = d, k
        if dmax > eps and idx > 0:
            keep[idx] = True
            stack.append((a, idx))
            stack.append((idx, b))
    return [p for p, k in zip(points, keep) if k]


# ---------------------------------------------------------------------------
# SVG → paths simplificados
# ---------------------------------------------------------------------------

_PATH_RE = re.compile(r'<path[^>]*\bd="([^"]+)"', re.IGNORECASE)


def simplify_svg(svg: str, epsilon: float = 1.5) -> dict:
    """Devuelve { paths: [ [ (x,y), ... ], ... ], bbox: {x,y,w,h} }.

    Cada path del SVG original se simplifica con RDP. Los subpaths se
    mantienen separados (polyline por subpath) para preservar huecos.
    """
    raw_ds = _PATH_RE.findall(svg or '')
    simplified: list[list[tuple[float, float]]] = []
    for d in raw_ds:
        for sub in parse_path(d):
            simp = rdp(sub, epsilon)
            if len(simp) >= 2:
                simplified.append(simp)
    if not simplified:
        return {'paths': [], 'bbox': None}
    xs = [p[0] for sub in simplified for p in sub]
    ys = [p[1] for sub in simplified for p in sub]
    return {
        'paths': simplified,
        'bbox': {'x': min(xs), 'y': min(ys), 'w': max(xs) - min(xs), 'h': max(ys) - min(ys)},
    }


def normalize(paths: list[list[tuple[float, float]]], bbox: dict,
              view_box: float = 100.0, pad: float = 2.0) -> tuple[list[list[tuple[float, float]]], tuple[float, float, float, float]]:
    """Reescala paths al viewBox [0,0,view_box,view_box] manteniendo proporción.

    Devuelve (paths_normalizados, view_box_tuple).
    """
    if not paths or not bbox:
        return paths, (0, 0, view_box, view_box)
    w, h = max(bbox['w'], 1e-6), max(bbox['h'], 1e-6)
    inner = view_box - pad * 2
    scale = inner / max(w, h)
    offx = pad + (inner - w * scale) / 2
    offy = pad + (inner - h * scale) / 2
    out = [[( (p[0] - bbox['x']) * scale + offx,
              (p[1] - bbox['y']) * scale + offy ) for p in sub] for sub in paths]
    return out, (0, 0, view_box, view_box)


def polylines_to_js(paths: list[list[tuple[float, float]]], decimales: int = 2) -> str:
    """Convierte los paths a un array JS de strings 'x,y x,y ...'."""
    lineas = []
    for sub in paths:
        pts = ' '.join(f'{p[0]:.{decimales}f},{p[1]:.{decimales}f}' for p in sub)
        lineas.append(f'    "{pts}",')
    return '\n'.join(lineas)
