from __future__ import annotations

import asyncio
import hashlib
import html
import json
import pathlib
import re
import time
from urllib.parse import quote

import httpx
from litestar import Request, delete, get, post
from litestar.exceptions import HTTPException
from litestar.response import Response

ROOT_DIR = pathlib.Path(__file__).resolve().parent.parent
UI_DIR = ROOT_DIR / "ui"
PROTOTYPES_DIR = ROOT_DIR / "user" / "labs" / "prototypes"
PROTOTYPE_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
MAX_PROTOTYPE_BYTES = 2 * 1024 * 1024
COMPONENTS_DIR = ROOT_DIR / "user" / "labs" / "components"
LAB_COMPONENTS_DIR = UI_DIR / "lab-components" / "deml"
VIEWS_DIR = ROOT_DIR / "user" / "labs" / "views"
MAX_COMPONENT_SOURCE_BYTES = 512 * 1024
STUDIO_LAYOUT_SCOPES = ("base", "mobile", "tablet", "laptop", "desktop")

LAB_APPS_DIR = UI_DIR / "labs" / "apps"
STUDIO_VIEWS_DIR = UI_DIR / "studio-views"
_LAB_META_RE = re.compile(
    r'<meta\s+name=["\']aurora-lab:(?P<name>[^"\']+)["\']\s+content=["\'](?P<value>[^"\']*)["\']\s*/?>',
    re.IGNORECASE,
)
_LAB_TITLE_RE = re.compile(r"<title>(?P<title>.*?)</title>", re.IGNORECASE | re.DOTALL)

from studio_validation import validate_artifact


def discover_lab_apps() -> list[dict]:
    """Descubre labs reales: cada uno vive en ui/modules/<id>/ con un
    aurora.lab.json ({title, description, icon}) -- ya no hay iframe propio
    por lab, se montan directo como cualquier tab (ver ui/app.js MODULE_LOADERS).
    El marker sólo declara identidad/metadata para el navbar, no un launcher."""
    apps = []
    if not UI_DIR.is_dir():
        return apps
    for marker_path in sorted(UI_DIR.glob("modules/*/aurora.lab.json")):
        try:
            metadata = json.loads(marker_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        app_id = marker_path.parent.name
        apps.append({
            "id": app_id,
            "title": metadata.get("title") or app_id,
            "description": metadata.get("description", ""),
            "src": f"/ui/?tab={app_id}",
            "icon": metadata.get("icon", "grid"),
            "studioPreview": False,
            "hasFixtures": (marker_path.parent / "studio-fixtures.js").is_file(),
        })
    return apps


_MODULE_SPEC_RE = re.compile(
    r'import\s+(?:[\s\S]*?\s+from\s+)?["\'](?P<spec>[^"\']+)["\']|import\(\s*["\'](?P<dynamic>[^"\']+)["\']\s*\)',
    re.MULTILINE,
)
_NAMED_IMPORT_RE = re.compile(r'import\s*\{(?P<names>[^}]+)\}\s*from\s*["\'](?P<spec>[^"\']+)["\']', re.MULTILINE)
_NAMED_EXPORT_RE = re.compile(r'export\s*\{(?P<names>[^}]+)\}\s*from\s*["\'](?P<spec>[^"\']+)["\']', re.MULTILINE)
_COMPONENT_USE_RE = re.compile(r'<\$\{(?P<html>[A-Z][A-Za-z0-9_]*)\}|\bh\(\s*(?P<h>[A-Z][A-Za-z0-9_]*)\b')
_LOCAL_COMPONENT_RE = re.compile(r'(?:export\s+)?(?:default\s+)?function\s+(?P<name>[A-Z][A-Za-z0-9_]*)\s*\(')
_STATIC_SPECIFIER_RE = re.compile(r'(?P<prefix>\bfrom\s*)(?P<quote>["\'])(?P<spec>[^"\']+)(?P=quote)')
_SIDE_EFFECT_IMPORT_RE = re.compile(r'(?P<prefix>\bimport\s*)(?P<quote>["\'])(?P<spec>[^"\']+)(?P=quote)')
_DYNAMIC_SPECIFIER_RE = re.compile(r'(?P<prefix>\bimport\s*\(\s*)(?P<quote>["\'])(?P<spec>[^"\']+)(?P=quote)(?P<suffix>\s*\))')
_APP_MODULE_LOADER_RE = re.compile(
    r"(?P<key>['\"]?[A-Za-z0-9_-]+['\"]?)\s*:\s*\(\)\s*=>\s*import\(\s*['\"](?P<entry>\./modules/[^'\"]+)['\"]\s*\)"
)
_NAV_TAB_RE = re.compile(
    r"\{\s*id:\s*['\"](?P<id>[^'\"]+)['\"]\s*,\s*label:\s*['\"](?P<label>[^'\"]+)['\"]\s*,\s*icon:\s*['\"](?P<icon>[^'\"]+)['\"]"
)
_STUDIO_GRAPH_CACHE: dict[str, dict] = {}


def _studio_manifest_path(view_id: str) -> pathlib.Path:
    normalized = str(view_id or "").strip().lower()
    if not PROTOTYPE_SLUG_RE.fullmatch(normalized):
        raise HTTPException(status_code=400, detail="id de vista inválido")
    path = STUDIO_VIEWS_DIR / f"{normalized}.studio-view.json"
    if not path.is_file():
        raise HTTPException(status_code=404, detail="vista importable no encontrada")
    return path


def _load_studio_manifest(path: pathlib.Path) -> dict:
    data = json.loads(path.read_text(encoding="utf-8"))
    if data.get("type") != "aurora.studio.view":
        raise HTTPException(status_code=500, detail=f"manifiesto Studio inválido: {path.name}")
    return data


def discover_aurora_tabs() -> list[dict]:
    """Deriva las superficies del router real de Aurora; no mantiene otro catálogo."""
    app_path = UI_DIR / "app.js"
    nav_path = UI_DIR / "modules" / "navbar" / "scripts" / "nav-tabs.js"
    if not app_path.is_file():
        return []
    app_source = app_path.read_text(encoding="utf-8", errors="replace")
    nav_source = nav_path.read_text(encoding="utf-8", errors="replace") if nav_path.is_file() else ""
    nav = {
        match.group("id"): {"label": match.group("label"), "icon": match.group("icon")}
        for match in _NAV_TAB_RE.finditer(nav_source)
    }
    tabs = []
    seen = set()
    for match in _APP_MODULE_LOADER_RE.finditer(app_source):
        tab_id = match.group("key").strip("'\"")
        entry = "/ui/" + match.group("entry").removeprefix("./").split("?", 1)[0]
        view_id = f"aurora-{tab_id.lower()}"
        if view_id in seen:
            continue
        seen.add(view_id)
        metadata = nav.get(tab_id, {})
        title = metadata.get("label") or tab_id.replace("-", " ").replace("_", " ").title()
        tabs.append({
            "schemaVersion": 1,
            "type": "aurora.studio.view",
            "id": view_id,
            "tabId": tab_id,
            "title": title,
            "description": f"Tab real de Aurora · {tab_id}",
            "kind": "tab",
            "icon": metadata.get("icon", "grid"),
            "entry": entry,
            "export": "auto",
            "props": {"active": True},
            "fixtures": {},
            "previewModes": ["real"],
            "discoveredFrom": "ui/app.js#MODULE_LOADERS",
        })
    return tabs


def _get_studio_manifest(view_id: str) -> dict:
    normalized = str(view_id or "").strip().lower()
    if not PROTOTYPE_SLUG_RE.fullmatch(normalized):
        raise HTTPException(status_code=400, detail="id de vista inválido")
    path = STUDIO_VIEWS_DIR / f"{normalized}.studio-view.json"
    if path.is_file():
        manifest = _load_studio_manifest(path)
        manifest["previewModes"] = [*(manifest.get("fixtures") or {}).keys(), "real"]
        return manifest
    manifest = next((item for item in discover_aurora_tabs() if item["id"] == normalized), None)
    if manifest:
        return manifest
    raise HTTPException(status_code=404, detail="vista importable no encontrada")


def _studio_view_summary(data: dict) -> dict:
    return {
        "id": str(data.get("id") or ""),
        "title": str(data.get("title") or data.get("id") or ""),
        "description": str(data.get("description") or ""),
        "kind": str(data.get("kind") or "surface"),
        "icon": str(data.get("icon") or "grid"),
        "entry": str(data.get("entry") or ""),
        "export": str(data.get("export") or "default"),
        "fixtureModes": sorted((data.get("fixtures") or {}).keys()),
        "previewModes": list(data.get("previewModes") or [*(data.get("fixtures") or {}).keys(), "real"]),
        "tabId": data.get("tabId"),
        "discoveredFrom": data.get("discoveredFrom"),
    }


def discover_studio_views() -> list[dict]:
    views = []
    for path in sorted(STUDIO_VIEWS_DIR.glob("*.studio-view.json")) if STUDIO_VIEWS_DIR.is_dir() else []:
        try:
            data = _load_studio_manifest(path)
        except (OSError, ValueError, HTTPException):
            continue
        data["id"] = str(data.get("id") or path.name.removesuffix(".studio-view.json"))
        views.append(_studio_view_summary(data))
    known = {item["id"] for item in views}
    views.extend(_studio_view_summary(item) for item in discover_aurora_tabs() if item["id"] not in known)
    return views


def _resolve_ui_module(owner: pathlib.Path, specifier: str) -> pathlib.Path | None:
    clean = str(specifier or "").split("?", 1)[0].split("#", 1)[0]
    if clean.startswith("/ui/"):
        candidate = UI_DIR / clean.removeprefix("/ui/")
    elif clean.startswith("."):
        candidate = owner.parent / clean
    else:
        return None
    candidate = candidate.resolve()
    try:
        candidate.relative_to(UI_DIR.resolve())
    except ValueError:
        return None
    if candidate.suffix == "":
        candidate = candidate.with_suffix(".js")
    return candidate if candidate.is_file() else None


# ---------------------------------------------------------------------------
# Auto-descubridor: mapea fetch(...) del frontend a rutas @get/@post reales
# ---------------------------------------------------------------------------
# Heurística por convención, no un parser real: sirve para el caso común
# (ruta literal, sin variables) y deja pasar en silencio los fetch a rutas
# dinámicas (`/labs/components/${slug}`) -- eso queda para más adelante.
_ROUTE_DECORATOR_RE = re.compile(
    r'^@(get|post|delete|put|patch|route|websocket)\(\s*["\']([^"\']+)["\']', re.MULTILINE
)
_FETCH_CALL_RE = re.compile(
    r'\b(fetch|getJSON|postJSON|putJSON|patchJSON|deleteJSON)\(\s*[`\'"]([^`\'"]*?)(?:\$\{|[`\'"])'
)
_FETCH_METHOD_INIT_RE = re.compile(r'method:\s*[\'"](GET|POST|PUT|PATCH|DELETE)[\'"]')
_JSON_HELPER_VERB = {
    "getJSON": "GET", "postJSON": "POST", "putJSON": "PUT",
    "patchJSON": "PATCH", "deleteJSON": "DELETE",
}
_BACKEND_ROUTES_CACHE: dict = {"routes": None, "at": 0.0}
_BACKEND_ROUTES_TTL_S = 5.0


def discover_backend_routes() -> list[dict]:
    """Escanea src/*.py por decoradores de ruta reales -- sin importar los
    módulos (evita efectos secundarios), solo lee texto. Cachea 5s: el grafo
    se reconstruye en cada click de capa y no vale la pena re-grepear src/
    entero cada vez."""
    now = time.time()
    if _BACKEND_ROUTES_CACHE["routes"] is not None and now - _BACKEND_ROUTES_CACHE["at"] < _BACKEND_ROUTES_TTL_S:
        return _BACKEND_ROUTES_CACHE["routes"]
    routes = []
    src_dir = ROOT_DIR / "src"
    for path in src_dir.rglob("*.py"):
        if "__pycache__" in path.parts:
            continue
        try:
            source = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        for match in _ROUTE_DECORATOR_RE.finditer(source):
            line = source.count("\n", 0, match.start()) + 1
            decorator = match.group(1)
            routes.append({
                "method": "any" if decorator in ("route", "websocket") else decorator.upper(),
                "path": match.group(2),
                "file": path.relative_to(ROOT_DIR).as_posix(),
                "line": line,
            })
    _BACKEND_ROUTES_CACHE["routes"] = routes
    _BACKEND_ROUTES_CACHE["at"] = now
    return routes


def _route_static_prefix(path: str) -> str:
    idx = path.find("{")
    return path if idx == -1 else path[:idx]


def _match_backend_routes(fetch_literal: str, verb: str | None, routes: list[dict]) -> list[dict]:
    if len(fetch_literal) < 2:
        return []
    matches = []
    for route in routes:
        prefix = _route_static_prefix(route["path"])
        if len(prefix) < 2:
            continue
        if route["path"] != fetch_literal and (prefix == route["path"] or not fetch_literal.startswith(prefix)):
            continue
        # Si conocemos el verbo real del fetch, descartamos rutas de OTRO
        # método explícito (una ruta "any" -- @route/@websocket -- siempre
        # puede ser el destino, así que esa nunca se filtra).
        if verb and route["method"] != "any" and route["method"] != verb:
            continue
        matches.append({
            "method": route["method"],
            "method_path": f'{route["method"]} {route["path"]}' if route["method"] != "any" else route["path"],
            "route_path": route["path"],
            "file": route["file"],
            "line": route["line"],
        })
    return matches


def _call_argument_span(source: str, open_paren_index: int) -> str:
    """Texto de los argumentos de UNA llamada, desde su '(' hasta el ')' que
    la cierra (contando paréntesis anidados). Sin esto, buscar `method:` en
    una ventana de caracteres fija se mete en la llamada SIGUIENTE si está a
    menos de esa distancia -- un fetch GET seguido de cerca por un POST se
    leía como POST también."""
    depth = 0
    for i in range(open_paren_index, len(source)):
        ch = source[i]
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                return source[open_paren_index:i + 1]
    return source[open_paren_index:open_paren_index + 400]


def discover_backend_calls(source: str) -> list[dict]:
    """Extrae los fetch(...)/getJSON(...)/etc literales de un archivo JS y
    los resuelve contra las rutas backend reales, filtrando por verbo cuando
    se puede inferir (nombre del helper, o `method:` del init de fetch)."""
    routes = discover_backend_routes()
    calls = {}
    for match in _FETCH_CALL_RE.finditer(source):
        fn_name, literal = match.group(1), match.group(2)
        if not literal.startswith("/"):
            continue
        verb = _JSON_HELPER_VERB.get(fn_name)
        if verb is None and fn_name == "fetch":
            open_idx = source.find("(", match.start())
            call_span = _call_argument_span(source, open_idx) if open_idx != -1 else ""
            verb_match = _FETCH_METHOD_INIT_RE.search(call_span)
            verb = verb_match.group(1) if verb_match else "GET"
        for hit in _match_backend_routes(literal, verb, routes):
            key = (literal, hit["file"], hit["line"])
            calls[key] = {"call": literal, **hit}
    return sorted(calls.values(), key=lambda item: (item["call"], item["file"]))


def _resolve_barrel_symbol(module_path: pathlib.Path, exported_name: str) -> pathlib.Path:
    source = module_path.read_text(encoding="utf-8", errors="replace")
    for match in _NAMED_EXPORT_RE.finditer(source):
        for raw_name in match.group("names").split(","):
            pair = [part.strip() for part in raw_name.strip().split(" as ")]
            public_name = pair[-1]
            if public_name != exported_name:
                continue
            resolved = _resolve_ui_module(module_path, match.group("spec"))
            if resolved:
                return resolved
    return module_path


def discover_public_components() -> list[dict]:
    """Catálogo reemplazable derivado del barrel oficial, sin IDs hardcodeados."""
    barrel = UI_DIR / "components" / "index.js"
    if not barrel.is_file():
        return []
    source = barrel.read_text(encoding="utf-8", errors="replace")
    components = {}
    for match in _NAMED_EXPORT_RE.finditer(source):
        resolved = _resolve_ui_module(barrel, match.group("spec"))
        if not resolved:
            continue
        for raw_name in match.group("names").split(","):
            pair = [part.strip() for part in raw_name.strip().split(" as ")]
            name = pair[-1]
            if not re.fullmatch(r"[A-Z][A-Za-z0-9]*", name):
                continue
            components[name] = {
                "name": name,
                "file": resolved.relative_to(UI_DIR).as_posix(),
            }
    return sorted(components.values(), key=lambda item: item["name"])


def build_studio_source_graph(entry: str) -> dict:
    entry_path = _resolve_ui_module(UI_DIR / "_entry.js", entry)
    if not entry_path:
        raise HTTPException(status_code=400, detail="entrypoint fuera de ui/ o inexistente")
    pending = [entry_path]
    visited = set()
    files = []
    components = {}
    sources: dict[str, str] = {}
    while pending and len(visited) < 240:
        path = pending.pop()
        if path in visited:
            continue
        visited.add(path)
        source = path.read_text(encoding="utf-8", errors="replace")
        rel = path.relative_to(UI_DIR).as_posix()
        sources[rel] = source
        dependencies = []
        for match in _MODULE_SPEC_RE.finditer(source):
            resolved = _resolve_ui_module(path, match.group("spec") or match.group("dynamic") or "")
            if resolved:
                dependencies.append(resolved.relative_to(UI_DIR).as_posix())
                pending.append(resolved)
        imported = {}
        for match in _NAMED_IMPORT_RE.finditer(source):
            resolved = _resolve_ui_module(path, match.group("spec"))
            if not resolved:
                continue
            for raw_name in match.group("names").split(","):
                pair = raw_name.strip().split(" as ")
                local_name = pair[-1].strip()
                if local_name[:1].isupper():
                    source_name = pair[0].strip()
                    component_path = _resolve_barrel_symbol(resolved, source_name)
                    imported[local_name] = component_path.relative_to(UI_DIR).as_posix()
        used = {match.group("html") or match.group("h") for match in _COMPONENT_USE_RE.finditer(source)}
        for name in sorted(used):
            if name in imported:
                components.setdefault(name, {"name": name, "file": imported[name], "usedBy": []})["usedBy"].append(rel)
                pending.append(UI_DIR / imported[name])
        for match in _LOCAL_COMPONENT_RE.finditer(source):
            name = match.group("name")
            if name in used or path == entry_path:
                components.setdefault(name, {"name": name, "file": rel, "usedBy": [rel], "local": True})
        backend = discover_backend_calls(source)
        css_sibling = rel[:-3] + ".css" if rel.endswith(".js") else None
        files.append({
            "path": rel, "bytes": len(source.encode("utf-8")), "imports": sorted(set(dependencies)),
            **({"backend": backend} if backend else {}),
            **({"cssSibling": css_sibling} if css_sibling and (UI_DIR / css_sibling).is_file() else {}),
        })
    # Línea exacta de definición: el "buscar a mano" que la sesión de hoy
    # identificó como el verdadero costo. Segunda pasada porque un componente
    # importado del barrel puede resolverse antes de que su archivo dueño
    # termine de visitarse en el while de arriba.
    for component in components.values():
        source = sources.get(component["file"])
        if not source:
            continue
        for candidate in _LOCAL_COMPONENT_RE.finditer(source):
            if candidate.group("name") == component["name"]:
                component["line"] = source.count("\n", 0, candidate.start()) + 1
                break
    entry_rel = entry_path.relative_to(UI_DIR).as_posix()
    return {
        "entry": entry_rel,
        "files": sorted(files, key=lambda item: (item["path"] != entry_rel, item["path"])),
        "components": sorted(components.values(), key=lambda item: item["name"]),
        "availableComponents": discover_public_components(),
    }


def _studio_graph(view_id: str, manifest: dict) -> dict:
    """Reutiliza el grafo mientras ninguno de sus archivos haya cambiado."""
    cache_key = str(view_id or manifest.get("id") or "").lower()
    cached = _STUDIO_GRAPH_CACHE.get(cache_key)
    if cached and cached.get("entry") == manifest.get("entry"):
        signature = []
        valid = True
        for item in cached["graph"]["files"]:
            path = UI_DIR / item["path"]
            try:
                stat = path.stat()
            except OSError:
                valid = False
                break
            signature.append((item["path"], stat.st_mtime_ns, stat.st_size))
        if valid and tuple(signature) == cached.get("signature"):
            return cached["graph"]

    graph = build_studio_source_graph(str(manifest.get("entry") or ""))
    signature = []
    for item in graph["files"]:
        path = UI_DIR / item["path"]
        stat = path.stat()
        signature.append((item["path"], stat.st_mtime_ns, stat.st_size))
    _STUDIO_GRAPH_CACHE[cache_key] = {
        "entry": manifest.get("entry"),
        "graph": graph,
        "signature": tuple(signature),
    }
    return graph


def _resolve_studio_allowed_path(graph: dict, module_path: str) -> str:
    """Whitelist de lectura/escritura: el grafo (seguido por imports de JS)
    más el .css HERMANO de cualquier .js ya presente en él."""
    allowed = {item["path"] for item in graph.get("files") or []}
    normalized = pathlib.PurePosixPath(str(module_path or "").lstrip("/")).as_posix()
    if normalized in allowed:
        return normalized
    if normalized.lower().endswith(".css"):
        js_sibling = re.sub(r"\.css$", ".js", normalized, flags=re.IGNORECASE)
        if js_sibling in allowed and (UI_DIR / normalized).is_file():
            return normalized
    raise HTTPException(status_code=404, detail="archivo fuera del grafo de la vista")


def read_studio_source(view_id: str, module_path: str) -> dict:
    manifest = _get_studio_manifest(view_id)
    graph = _studio_graph(view_id, manifest)
    normalized_path = _resolve_studio_allowed_path(graph, module_path)
    path = (UI_DIR / normalized_path).resolve()
    source = path.read_text(encoding="utf-8", errors="replace")
    return {
        "ok": True,
        "viewId": manifest["id"],
        "path": normalized_path,
        "source": source,
        "revision": hashlib.sha256(source.encode("utf-8")).hexdigest(),
        "bytes": len(source.encode("utf-8")),
    }


def _normalize_studio_replacements(graph: dict, replacements: object) -> dict[str, str]:
    used = {item["name"] for item in graph["components"] if not item.get("local")}
    available = {item["name"] for item in graph["availableComponents"]}
    if not isinstance(replacements, dict):
        return {}
    return {
        str(original): str(replacement)
        for original, replacement in replacements.items()
        if original in used and replacement in available and original != replacement
    }


def _studio_module_url(view_id: str, relative_path: str, replacements: dict[str, str]) -> str:
    encoded = quote(json.dumps(replacements, separators=(",", ":"), ensure_ascii=True), safe="")
    return f"/labs/studio/modules/{quote(view_id, safe='')}/{quote(relative_path, safe='/')}?replacements={encoded}"


def rewrite_studio_module(view_id: str, module_path: str, replacements: object) -> str:
    """Reescribe el grafo dentro del sandbox; nunca altera módulos en disco."""
    manifest = _get_studio_manifest(view_id)
    graph = _studio_graph(view_id, manifest)
    allowed_files = {item["path"] for item in graph["files"]}
    normalized_path = pathlib.PurePosixPath(str(module_path or "").lstrip("/")).as_posix()
    if normalized_path not in allowed_files:
        raise HTTPException(status_code=404, detail="módulo fuera del grafo de la vista")
    owner = (UI_DIR / normalized_path).resolve()
    normalized = _normalize_studio_replacements(graph, replacements)
    source = owner.read_text(encoding="utf-8", errors="replace")
    replacement_imports = []

    def replace_named_import(match: re.Match) -> str:
        kept = []
        for raw_name in match.group("names").split(","):
            pair = [part.strip() for part in raw_name.strip().split(" as ")]
            exported = pair[0]
            local = pair[-1]
            replacement = normalized.get(local)
            if replacement:
                replacement_imports.append(
                    f"import {{ {replacement} as {local} }} from '/ui/components/index.js?studio-original=1';"
                )
            else:
                kept.append(raw_name.strip())
        if not kept:
            return ""
        return f"import {{ {', '.join(kept)} }} from '{match.group('spec')}'"

    source = _NAMED_IMPORT_RE.sub(replace_named_import, source)

    def proxy_specifier(match: re.Match) -> str:
        resolved = _resolve_ui_module(owner, match.group("spec"))
        if not resolved:
            return match.group(0)
        relative = resolved.relative_to(UI_DIR).as_posix()
        if relative == "components/index.js":
            suffix = match.groupdict().get("suffix") or ""
            return f"{match.group('prefix')}{match.group('quote')}/ui/components/index.js?studio-original=1{match.group('quote')}{suffix}"
        if relative not in allowed_files:
            return match.group(0)
        proxied = _studio_module_url(view_id, relative, normalized)
        suffix = match.groupdict().get("suffix") or ""
        return f"{match.group('prefix')}{match.group('quote')}{proxied}{match.group('quote')}{suffix}"

    source = _STATIC_SPECIFIER_RE.sub(proxy_specifier, source)
    source = _SIDE_EFFECT_IMPORT_RE.sub(proxy_specifier, source)
    source = _DYNAMIC_SPECIFIER_RE.sub(proxy_specifier, source)
    if replacement_imports:
        source = "\n".join(dict.fromkeys(replacement_imports)) + "\n" + source
    return source


def _studio_template(manifest: dict, graph: dict) -> tuple[str, str]:
    preview_modes = list(manifest.get("previewModes") or [*(manifest.get("fixtures") or {}).keys(), "real"])
    tab_id = str(manifest.get("tabId") or "")
    # Sólo las vistas derivadas del router real (discover_aurora_tabs) traen
    # tabId -- ahí SÍ podemos apuntar a la app real, con su sesión, router y
    # providers de verdad.
    #
    # Fusionado con el core (mismo proceso, mismo puerto 7779): ya no hace
    # falta proxy ni chequeo de origen -- /ui/ y la API son literalmente el
    # mismo servidor que sirve esta vista.
    real_app_url = f"/ui/?tab={quote(tab_id, safe='')}" if tab_id else ""
    surface = {
        "id": manifest["id"], "title": manifest.get("title") or manifest["id"],
        "components": graph["components"], "files": graph["files"], "availableComponents": graph["availableComponents"],
        "previewModes": preview_modes, "realAppUrl": real_app_url,
    }
    encoded = json.dumps(surface, ensure_ascii=False)
    js = f"""function View() {{
  const {{ useMemo, useState }} = preactHooks;
  const surface = {encoded};
  const [scenario, setScenario] = useState(surface.previewModes[0] || 'real');
  const [selected, setSelected] = useState(surface.components[0]?.name || '');
  const [replacements, setReplacements] = useState({{}});
  const scenarioLabels = {{ empty: 'Vacío', content: 'Ficticios', real: 'Real · en vivo' }};
  const scenarioTitles = {{ real: 'Sin aislar: pega al backend real (GET/POST/websocket) -- crear una sesión acá crea una sesión de verdad.' }};
  const isolatedUrl = useMemo(() => {{ const url = new URL('/ui/labs/apps/core-view-preview/index.html', location.origin); url.searchParams.set('view', surface.id); url.searchParams.set('scenario', scenario); url.searchParams.set('replacements', JSON.stringify(replacements)); return url.href; }}, [scenario, replacements]);
  const previewUrl = scenario === 'real' && surface.realAppUrl ? surface.realAppUrl : isolatedUrl;
  const isRealApp = scenario === 'real' && Boolean(surface.realAppUrl);
  const selectedComponent = surface.components.find(item => item.name === selected);
  const replaceable = selectedComponent && !selectedComponent.local;
  const setReplacement = value => setReplacements(current => {{ const next = {{ ...current }}; if (!value || value === selected) delete next[selected]; else next[selected] = value; return next; }});
  return html`<section class=${{`studio-imported-surface${{isRealApp ? ' is-real-app' : ''}}`}}>
    ${{!isRealApp && html`
      <${{Toolbar}} title=${{surface.title}} compact=${{true}}><${{Status}} tone=${{scenario === 'real' ? 'warn' : 'ok'}}>${{scenario === 'real' ? 'Vista real -- sin aislar' : 'Vista original aislada'}}</${{Status}}></${{Toolbar}}>
      <div class="studio-surface-controls">
        <span>Datos</span>
        ${{surface.previewModes.map(mode => html`<${{Button}} size="sm" active=${{scenario === mode}} title=${{scenarioTitles[mode] || ''}} onClick=${{() => setScenario(mode)}}>${{scenarioLabels[mode] || mode}}</${{Button}}>` )}}
        ${{replaceable && html`<label class="studio-surface-replace">Reemplazar visual<select value=${{replacements[selected] || ''}} onChange=${{event => setReplacement(event.currentTarget.value)}}><option value="">Original · ${{selectedComponent?.name}}</option>${{surface.availableComponents.filter(item => item.name !== selected).map(item => html`<option value=${{item.name}}>${{item.name}}</option>`)}}</select></label>`}}
        <span class="studio-surface-count">${{surface.components.length}} componentes · ${{surface.files.length}} archivos</span>
      </div>
    `}}
    ${{isRealApp && surface.previewModes.length > 1 && html`
      <button type="button" class="studio-surface-back-to-fixtures" title="Volver a datos ficticios/vacíos" onClick=${{() => setScenario(surface.previewModes.find(mode => mode !== 'real') || 'empty')}}>← Fixtures</button>
    `}}
    <iframe key=${{previewUrl}} class="studio-surface-frame" src=${{previewUrl}} title=${{`Preview de ${{surface.title}}`}}></iframe>
  </section>`;
}}"""
    css = ".studio-imported-surface{min-height:100vh;display:flex;flex-direction:column;background:var(--aurora-bg);color:var(--aurora-text)}.studio-surface-controls{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:7px 10px;border-bottom:1px solid var(--aurora-border);font-size:11px;color:var(--aurora-text-dim)}.studio-surface-count{margin-left:auto}.studio-surface-replace{display:inline-flex;align-items:center;gap:5px;font-size:10px;color:var(--aurora-text-dim)}.studio-surface-replace select{min-width:0;max-width:200px;padding:5px 7px;border:1px solid var(--aurora-border);border-radius:6px;background:var(--aurora-bg);color:var(--aurora-text);font-size:10px}.studio-surface-frame{display:block;width:100%;flex:1;min-height:380px;border:0;background:var(--aurora-bg)}.studio-imported-surface.is-real-app{position:relative}.studio-surface-back-to-fixtures{position:absolute;top:8px;left:8px;z-index:5;padding:5px 9px;border:1px solid var(--aurora-border);border-radius:7px;background:color-mix(in srgb, var(--aurora-bg) 88%, transparent);color:var(--aurora-text-dim);font-size:10px;cursor:pointer;backdrop-filter:blur(6px)}.studio-surface-back-to-fixtures:hover{color:var(--aurora-text);border-color:var(--aurora-accent)}"
    return js, css


@get("/labs/studio/views")
async def list_studio_views() -> dict:
    return {"ok": True, "views": discover_studio_views()}


@get("/labs/studio/views/{view_id:str}")
async def get_studio_view(view_id: str) -> dict:
    manifest = _get_studio_manifest(view_id)
    graph = _studio_graph(view_id, manifest)
    js, css = _studio_template(manifest, graph)
    return {"ok": True, **manifest, "graph": graph, "js": js, "css": css}


@get("/labs/studio/source/{view_id:str}/{module_path:path}")
async def get_studio_source(view_id: str, module_path: str) -> dict:
    return read_studio_source(view_id, module_path)


# ---------------------------------------------------------------------------
# Código fuente editable: leer + escribir archivos REALES de ui/
# ---------------------------------------------------------------------------
_BACKUP_DIR = ROOT_DIR / "user" / "labs" / "backups"
_MAX_SOURCE_BYTES = 2 * 1024 * 1024


def _source_write_allowed(view_id: str, module_path: str) -> pathlib.Path:
    manifest = _get_studio_manifest(view_id)
    graph = _studio_graph(view_id, manifest)
    normalized = _resolve_studio_allowed_path(graph, module_path)
    path = (UI_DIR / normalized).resolve()
    try:
        path.relative_to(UI_DIR.resolve())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="path fuera de ui/") from exc
    return path


def _backup_source(path: pathlib.Path) -> pathlib.Path | None:
    try:
        rel = path.relative_to(UI_DIR).as_posix()
    except ValueError:
        return None
    target = (_BACKUP_DIR / rel).with_suffix(path.suffix + f".{int(time.time())}.bak")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(path.read_bytes())
    return target


@post("/labs/studio/source/{view_id:str}/{module_path:path}")
async def save_studio_source(view_id: str, module_path: str, data: dict) -> dict:
    path = _source_write_allowed(view_id, module_path)
    source = str(data.get("source") or "")
    encoded = source.encode("utf-8")
    if len(encoded) > _MAX_SOURCE_BYTES:
        raise HTTPException(status_code=413, detail="fuente excede 2 MiB")
    suffix = path.suffix.lower()
    if suffix in (".js", ".mjs", ".jsx"):
        check = validate_artifact("component", js=source)
    elif suffix == ".css":
        check = validate_artifact("component", css=source)
    else:
        check = {"ok": True}
    if not check.get("ok"):
        raise HTTPException(status_code=422, detail={
            "message": f"sintaxis inválida en {module_path}",
            "kind": check.get("kind"),
            "error": check.get("error"),
            "line": check.get("line"),
            "column": check.get("column"),
            "field": "js" if suffix in (".js", ".mjs", ".jsx") else "css",
        })
    current = path.read_text(encoding="utf-8", errors="replace")
    current_rev = hashlib.sha256(current.encode("utf-8")).hexdigest()
    expected = str(data.get("revision") or "").strip()
    if expected and expected != current_rev:
        raise HTTPException(status_code=409, detail={
            "message": "el archivo cambió desde que lo abriste",
            "currentRevision": current_rev,
        })
    backup = _backup_source(path)
    tmp = path.with_suffix(path.suffix + ".studio.tmp")
    tmp.write_text(source, encoding="utf-8")
    tmp.replace(path)
    new_rev = hashlib.sha256(source.encode("utf-8")).hexdigest()
    return {
        "ok": True,
        "viewId": view_id,
        "path": path.relative_to(UI_DIR).as_posix(),
        "revision": new_rev,
        "bytes": len(encoded),
        "backup": backup.relative_to(ROOT_DIR).as_posix() if backup else None,
    }


@get("/labs/studio/modules/{view_id:str}/{module_path:path}")
async def get_studio_module(view_id: str, module_path: str, request: Request) -> Response:
    raw_replacements = request.query_params.get("replacements", "{}")
    if len(raw_replacements) > 16_384:
        raise HTTPException(status_code=400, detail="mapa de reemplazos demasiado grande")
    try:
        replacements = json.loads(raw_replacements)
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="mapa de reemplazos inválido") from exc
    source = rewrite_studio_module(view_id, module_path, replacements)
    return Response(
        source,
        media_type="application/javascript",
        headers={"Cache-Control": "no-store"},
    )


MAX_VSCODE_OPEN_FILES = 20


@post("/labs/vscode/abrir")
async def labs_vscode_abrir(data: dict, request: Request) -> dict:
    """Reenvía a /vscode/comando con las rutas REALES ya resueltas.
    Fusionado con el core: ya es una llamada directa, no un reenvío entre
    procesos -- se mantiene como POST HTTP interno por simplicidad, misma
    firma que antes."""
    kind = str(data.get("kind") or "").strip()
    slug = str(data.get("slug") or "").strip()
    watch = []
    if kind == "page":
        path = PROTOTYPES_DIR / f"{slug}.html"
        if not path.is_file():
            return {"ok": False, "error": f"archivo no encontrado: {path}"}
        paths = [str(path)]
    elif kind == "view":
        manifest = _get_studio_manifest(slug)
        graph = _studio_graph(slug, manifest)
        entry = str(graph.get("entry") or "").lstrip("/")
        archivos = [item["path"] for item in graph.get("files") or []]
        if entry in archivos:
            archivos.remove(entry)
            archivos.insert(0, entry)
        resueltos = [(UI_DIR / rel).resolve() for rel in archivos[:MAX_VSCODE_OPEN_FILES]]
        resueltos = [p for p in resueltos if p.is_file()]
        if not resueltos:
            return {"ok": False, "error": "ningún archivo del grafo existe en disco"}
        paths = [str(p) for p in resueltos]
    elif kind == "component":
        comp_path = _component_path(slug)
        if not comp_path.is_file():
            return {"ok": False, "error": "componente no encontrado"}
        payload = json.loads(comp_path.read_text(encoding="utf-8"))
        jsx_path = comp_path.with_suffix(".jsx")
        css_path = comp_path.with_suffix(".css")
        jsx_path.write_text(str(payload.get("js") or ""), encoding="utf-8")
        css_path.write_text(str(payload.get("css") or ""), encoding="utf-8")
        paths = [str(jsx_path), str(css_path)]
        watch = [
            {"path": str(jsx_path), "slug": slug, "file": "js"},
            {"path": str(css_path), "slug": slug, "file": "css"},
        ]
    elif kind == "file":
        # Abre un archivo real arbitrario del repo por path relativo -- lo usa
        # el auto-descubridor (tab Backend) para abrir el .py detrás de un
        # fetch(). Whitelist a src/ y ui/: son los únicos árboles que el
        # graph/discover_backend_routes puede haber apuntado.
        rel = str(data.get("path") or "").strip().lstrip("/")
        if not rel:
            return {"ok": False, "error": "path requerido"}
        resolved = (ROOT_DIR / rel).resolve()
        try:
            resolved.relative_to(ROOT_DIR.resolve())
        except ValueError:
            return {"ok": False, "error": "path fuera del repo"}
        if not (rel.startswith("src/") or rel.startswith("ui/")):
            return {"ok": False, "error": "solo se puede abrir src/ o ui/"}
        if not resolved.is_file():
            return {"ok": False, "error": f"archivo no encontrado: {rel}"}
        paths = [str(resolved)]
    else:
        return {"ok": False, "error": f"kind no soportado para VS Code: {kind}"}

    auth = request.headers.get("authorization", "")
    action = "open_file" if len(paths) == 1 else "open_files"
    datos = {"path": paths[0]} if len(paths) == 1 else {"paths": paths}
    async with httpx.AsyncClient(timeout=15.0) as client:
        upstream = await client.post(
            "http://127.0.0.1:7779/vscode/comando",
            json={"action": action, "datos": datos},
            headers={"Authorization": auth} if auth else {},
        )
        result = upstream.json()
        if watch and result.get("ok"):
            await client.post(
                "http://127.0.0.1:7779/vscode/comando",
                json={"action": "watch_files", "datos": {"files": watch}},
                headers={"Authorization": auth} if auth else {},
            )
    return result


@get("/labs/health")
async def health() -> dict:
    apps = discover_lab_apps()
    return {
        "ok": True,
        "service": "aurora-labs",
        "runtime": "aurora",
        "apps": [app["id"] for app in apps],
    }


@get("/labs/apps")
async def list_apps() -> dict:
    return {"runtime": "aurora", "apps": discover_lab_apps()}


def _prototype_path(slug: str) -> pathlib.Path:
    slug = str(slug or "").strip().lower()
    if not PROTOTYPE_SLUG_RE.fullmatch(slug):
        raise HTTPException(status_code=400, detail="slug inválido")
    PROTOTYPES_DIR.mkdir(parents=True, exist_ok=True)
    return PROTOTYPES_DIR / f"{slug}.html"


@get("/labs/prototypes")
async def list_prototypes() -> dict:
    PROTOTYPES_DIR.mkdir(parents=True, exist_ok=True)
    items = []
    for path in sorted(PROTOTYPES_DIR.glob("*.html"), key=lambda item: item.stat().st_mtime, reverse=True):
        stat = path.stat()
        items.append({
            "slug": path.stem,
            "url": f"/labs/prototypes/{path.stem}",
            "bytes": stat.st_size,
            "updatedAt": int(stat.st_mtime * 1000),
        })
    return {"ok": True, "prototypes": items[:100]}


@get("/labs/prototypes/{slug:str}")
async def get_prototype(slug: str) -> Response:
    path = _prototype_path(slug)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="prototipo no encontrado")
    return Response(
        content=path.read_text(encoding="utf-8"),
        media_type="text/html",
        headers={"Cache-Control": "no-store, max-age=0"},
    )


@delete("/labs/prototypes/{slug:str}", status_code=200)
async def delete_prototype(slug: str) -> dict:
    path = _prototype_path(slug)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="prototipo no encontrado")
    path.unlink()
    return {"ok": True, "slug": path.stem, "deleted": True}


@post("/labs/prototypes/{slug:str}")
async def publish_prototype(slug: str, data: dict) -> dict:
    path = _prototype_path(slug)
    html_content = data.get("html")
    if not isinstance(html_content, str) or not html_content.strip():
        raise HTTPException(status_code=400, detail="html requerido")
    size = len(html_content.encode("utf-8"))
    if size > MAX_PROTOTYPE_BYTES:
        raise HTTPException(status_code=413, detail="HTML excede 2 MiB")
    validation = validate_artifact("page", html=html_content)
    if not validation.get("ok"):
        raise HTTPException(status_code=422, detail={
            "message": "HTML con tags desbalanceados",
            "kind": validation.get("kind"),
            "error": validation.get("error"),
            "line": validation.get("line"),
            "column": validation.get("column"),
            "field": "html",
        })
    snapshot = None
    if path.is_file():
        try:
            snapshot = _snapshot_artifact("prototype", path.stem, content=path.read_text(encoding="utf-8"), extension=".html", reason="save")
        except OSError:
            snapshot = None
    tmp = path.with_suffix(".html.tmp")
    tmp.write_text(html_content, encoding="utf-8")
    tmp.replace(path)
    return {
        "ok": True,
        "slug": path.stem,
        "url": f"/labs/prototypes/{path.stem}",
        "bytes": size,
        "updatedAt": int(path.stat().st_mtime * 1000),
        "snapshot": snapshot,
    }


# ---------------------------------------------------------------------------
# Versionado de artefactos (componentes, vistas, prototipos)
# ---------------------------------------------------------------------------
HISTORY_DIR = ROOT_DIR / "user" / "labs" / ".history"
HISTORY_MAX_PER_ARTIFACT = 50
HISTORY_KINDS = {"component", "view", "prototype"}


def _history_root(kind: str, slug: str) -> pathlib.Path:
    aliases = {"components": "component", "views": "view", "prototypes": "prototype"}
    kind = aliases.get(str(kind or "").strip().lower(), str(kind or "").strip().lower())
    if kind not in HISTORY_KINDS:
        raise HTTPException(status_code=400, detail=f"kind inválido: {kind}")
    clean = str(slug or "").strip().lower()
    if not PROTOTYPE_SLUG_RE.fullmatch(clean):
        raise HTTPException(status_code=400, detail="slug inválido")
    return HISTORY_DIR / kind / clean


def _snapshot_artifact(kind: str, slug: str, *, content: str, extension: str, reason: str) -> dict | None:
    if not content:
        return None
    try:
        root = _history_root(kind, slug)
        root.mkdir(parents=True, exist_ok=True)
        ts = int(time.time() * 1000)
        target = root / f"{ts}{extension}"
        target.write_text(content, encoding="utf-8")
        entries = sorted(root.glob(f"*{extension}"), key=lambda p: p.stat().st_mtime)
        while len(entries) > HISTORY_MAX_PER_ARTIFACT:
            try:
                entries.pop(0).unlink()
            except OSError:
                break
        return {"ts": ts, "bytes": len(content.encode('utf-8')), "reason": reason}
    except Exception:
        return None


def _list_history(kind: str, slug: str) -> list[dict]:
    root = _history_root(kind, slug)
    if not root.is_dir():
        return []
    out = []
    for path in root.iterdir():
        if not path.is_file():
            continue
        try:
            stat = path.stat()
        except OSError:
            continue
        out.append({
            "ts": int(path.stem) if path.stem.isdigit() else 0,
            "bytes": stat.st_size,
            "name": path.name,
        })
    out.sort(key=lambda item: item["ts"], reverse=True)
    return out


def _read_history_version(kind: str, slug: str, ts: str):
    root = _history_root(kind, slug)
    clean = str(ts or "").strip()
    if not clean.isdigit():
        raise HTTPException(status_code=400, detail="ts inválido")
    for ext in ('.json', '.html'):
        path = root / f"{clean}{ext}"
        if path.is_file():
            return path, path.read_text(encoding='utf-8')
    raise HTTPException(status_code=404, detail=f"versión {clean} no encontrada")


def _component_path(slug: str) -> pathlib.Path:
    slug = str(slug or "").strip().lower()
    if not PROTOTYPE_SLUG_RE.fullmatch(slug):
        raise HTTPException(status_code=400, detail="slug inválido")
    COMPONENTS_DIR.mkdir(parents=True, exist_ok=True)
    return COMPONENTS_DIR / f"{slug}.json"


def _studio_artifact_metadata(data: dict) -> dict:
    raw_layout = data.get("layoutOverrides")
    layout: dict[str, dict] = {}
    if isinstance(raw_layout, dict):
        for raw_id, raw_scopes in list(raw_layout.items())[:600]:
            layer_id = str(raw_id or "")[:160]
            if not layer_id or not isinstance(raw_scopes, dict):
                continue
            source_scopes = raw_scopes if any(scope in raw_scopes for scope in STUDIO_LAYOUT_SCOPES) else {"base": raw_scopes}
            scopes = {}
            for scope in STUDIO_LAYOUT_SCOPES:
                raw_offset = source_scopes.get(scope)
                if not isinstance(raw_offset, dict):
                    continue
                offset = {}
                for key, limit in (("x", 5000), ("y", 5000), ("xPct", 100), ("yPct", 100)):
                    try:
                        number = float(raw_offset.get(key, 0))
                    except (TypeError, ValueError):
                        number = 0
                    number = max(-limit, min(limit, number))
                    offset[key] = round(number, 4) if key.endswith("Pct") else round(number)
                if any(offset.values()):
                    scopes[scope] = offset
            if scopes:
                layout[layer_id] = scopes

    raw_order = data.get("layerOrder")
    order = []
    if isinstance(raw_order, list):
        for value in raw_order[:600]:
            layer_id = str(value or "")[:160]
            if layer_id and layer_id not in order:
                order.append(layer_id)

    raw_map = data.get("componentMap")
    component_map = []
    if isinstance(raw_map, list):
        for item in raw_map[:200]:
            if not isinstance(item, dict):
                continue
            name = str(item.get("name") or "")[:120]
            if not name:
                continue
            component_map.append({
                "name": name,
                "file": str(item.get("file") or "")[:500],
                "usedBy": [str(value or "")[:500] for value in item.get("usedBy", [])[:100]] if isinstance(item.get("usedBy"), list) else [],
                "local": item.get("local") is True,
                "derived": item.get("derived") is True,
            })
    return {
        "layoutOverrides": layout,
        "layoutMode": "free" if data.get("layoutMode") == "free" else "snap",
        "layerOrder": order,
        "componentMap": component_map,
    }


def _studio_artifact_payload(data: dict) -> dict:
    return {
        "js": str(data.get("js") or ""),
        "css": str(data.get("css") or ""),
        **_studio_artifact_metadata(data),
    }


@get("/labs/components")
async def list_components() -> dict:
    COMPONENTS_DIR.mkdir(parents=True, exist_ok=True)
    items = []
    for path in sorted(COMPONENTS_DIR.glob("*.json"), key=lambda item: item.stat().st_mtime, reverse=True):
        stat = path.stat()
        items.append({"slug": path.stem, "updatedAt": int(stat.st_mtime * 1000), "bytes": stat.st_size})
    return {"ok": True, "components": items[:100]}


@get("/labs/components/{slug:str}/meta")
async def get_component_meta(slug: str) -> dict:
    path = _component_path(slug)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="componente no encontrado")
    stat = path.stat()
    return {"ok": True, "slug": path.stem, "updatedAt": int(stat.st_mtime * 1000), "bytes": stat.st_size}


@get("/labs/components/{slug:str}")
async def get_component(slug: str) -> dict:
    path = _component_path(slug)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="componente no encontrado")
    data = json.loads(path.read_text(encoding="utf-8"))
    return {"ok": True, "slug": path.stem, **_studio_artifact_payload(data), "updatedAt": int(path.stat().st_mtime * 1000)}


@delete("/labs/components/{slug:str}", status_code=200)
async def delete_component(slug: str) -> dict:
    path = _component_path(slug)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="componente no encontrado")
    path.unlink()
    return {"ok": True, "slug": path.stem, "deleted": True}


def _promoted_component_dir(slug: str) -> pathlib.Path | None:
    """Directorio real ui/lab-components/deml/<slug> si el componente ya fue
    promovido (tiene su aurora.component) -- None si sigue siendo sólo el
    JSON de Labs, sin archivo real detrás todavía."""
    target = LAB_COMPONENTS_DIR / slug
    return target if (target / "aurora.component").is_file() else None


def _sync_promoted_component(slug: str, js: str, css: str) -> dict | None:
    """Cada Guardar de un componente ya promovido también escribe el archivo
    real -- antes 'Guardar' sólo tocaba el JSON de user/labs/components/, y
    la única forma de llegar al archivo real era el puente manual de VS Code."""
    target = _promoted_component_dir(slug)
    if target is None:
        return None
    js_path = target / "index.js"
    css_path = target / f"{slug}.css"
    backups = []
    for path, content in ((js_path, js), (css_path, css)):
        if path.is_file():
            backup = _backup_source(path)
            if backup:
                backups.append(backup.relative_to(ROOT_DIR).as_posix())
        tmp = path.with_suffix(path.suffix + ".tmp")
        tmp.write_text(content, encoding="utf-8")
        tmp.replace(path)
    return {
        "dir": target.relative_to(ROOT_DIR).as_posix(),
        "files": [js_path.relative_to(ROOT_DIR).as_posix(), css_path.relative_to(ROOT_DIR).as_posix()],
        "backups": backups,
    }


@post("/labs/components/{slug:str}/promote")
async def promote_component(slug: str) -> dict:
    """Primera vez que un componente creado desde cero en el Studio pasa a
    tener archivo real en ui/lab-components/deml/<slug>/. De ahí en más,
    save_component también sincroniza ese archivo en cada Guardar (ver
    _sync_promoted_component). No pisa un aurora.component existente --
    promover de nuevo un componente ya promovido es un no-op informativo."""
    comp_path = _component_path(slug)
    if not comp_path.is_file():
        raise HTTPException(status_code=404, detail="componente no encontrado")
    payload = json.loads(comp_path.read_text(encoding="utf-8"))
    js = str(payload.get("js") or "")
    css = str(payload.get("css") or "")
    validation = validate_artifact("component", js=js, css=css)
    if not validation.get("ok"):
        raise HTTPException(status_code=422, detail={
            "message": f"sintaxis inválida en {validation.get('field', 'fuente')}",
            "kind": validation.get("kind"), "error": validation.get("error"),
            "line": validation.get("line"), "column": validation.get("column"),
            "field": validation.get("field"),
        })
    target = LAB_COMPONENTS_DIR / slug
    if (target / "aurora.component").is_file():
        return {"ok": True, "slug": slug, "already": True, "dir": target.relative_to(ROOT_DIR).as_posix()}
    target.mkdir(parents=True, exist_ok=True)
    (target / "index.js").write_text(js, encoding="utf-8")
    (target / f"{slug}.css").write_text(css, encoding="utf-8")
    (target / "aurora.component").write_text(json.dumps({
        "name": slug, "version": "0.1.0", "type": "aurora.component",
        "entry": "index.js", "styles": [f"{slug}.css"], "capabilities": ["ui"],
        "description": f"Promovido desde UI Studio ({slug}).",
    }, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"ok": True, "slug": slug, "already": False, "dir": target.relative_to(ROOT_DIR).as_posix()}


@post("/labs/components/{slug:str}")
async def save_component(slug: str, data: dict) -> dict:
    path = _component_path(slug)
    payload = _studio_artifact_payload(data)
    validation = validate_artifact("component", js=payload.get("js"), css=payload.get("css"))
    if not validation.get("ok"):
        raise HTTPException(status_code=422, detail={
            "message": f"sintaxis inválida en {validation.get('field', 'fuente')}",
            "kind": validation.get("kind"),
            "error": validation.get("error"),
            "line": validation.get("line"),
            "column": validation.get("column"),
            "field": validation.get("field"),
        })
    encoded = json.dumps(payload, ensure_ascii=False, indent=2)
    if len(encoded.encode("utf-8")) > MAX_COMPONENT_SOURCE_BYTES:
        raise HTTPException(status_code=413, detail="componente excede 512 KiB")
    snapshot = None
    if path.is_file():
        try:
            snapshot = _snapshot_artifact("component", path.stem, content=path.read_text(encoding="utf-8"), extension=".json", reason="save")
        except OSError:
            snapshot = None
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(encoded, encoding="utf-8")
    tmp.replace(path)
    real_sync = _sync_promoted_component(path.stem, str(payload.get("js") or ""), str(payload.get("css") or ""))
    return {
        "ok": True, "slug": path.stem, "updatedAt": int(path.stat().st_mtime * 1000),
        "path": f"user/labs/components/{path.name}", "snapshot": snapshot, "realSync": real_sync,
    }


def _view_path(slug: str) -> pathlib.Path:
    slug = str(slug or "").strip().lower()
    if not PROTOTYPE_SLUG_RE.fullmatch(slug):
        raise HTTPException(status_code=400, detail="slug inválido")
    VIEWS_DIR.mkdir(parents=True, exist_ok=True)
    return VIEWS_DIR / f"{slug}.json"


@get("/labs/views")
async def list_views() -> dict:
    VIEWS_DIR.mkdir(parents=True, exist_ok=True)
    items = []
    for path in sorted(VIEWS_DIR.glob("*.json"), key=lambda item: item.stat().st_mtime, reverse=True):
        stat = path.stat()
        items.append({"slug": path.stem, "updatedAt": int(stat.st_mtime * 1000), "bytes": stat.st_size})
    return {"ok": True, "views": items[:100]}


@get("/labs/views/{slug:str}")
async def get_view(slug: str) -> dict:
    path = _view_path(slug)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="vista no encontrada")
    data = json.loads(path.read_text(encoding="utf-8"))
    return {"ok": True, "slug": path.stem, **_studio_artifact_payload(data), "updatedAt": int(path.stat().st_mtime * 1000)}


@delete("/labs/views/{slug:str}", status_code=200)
async def delete_view(slug: str) -> dict:
    path = _view_path(slug)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="vista no encontrada")
    path.unlink()
    return {"ok": True, "slug": path.stem, "deleted": True}


@post("/labs/views/{slug:str}")
async def save_view(slug: str, data: dict) -> dict:
    path = _view_path(slug)
    payload = _studio_artifact_payload(data)
    validation = validate_artifact("view", js=payload.get("js"), css=payload.get("css"))
    if not validation.get("ok"):
        raise HTTPException(status_code=422, detail={
            "message": f"sintaxis inválida en {validation.get('field', 'fuente')}",
            "kind": validation.get("kind"),
            "error": validation.get("error"),
            "line": validation.get("line"),
            "column": validation.get("column"),
            "field": validation.get("field"),
        })
    encoded = json.dumps(payload, ensure_ascii=False, indent=2)
    if len(encoded.encode("utf-8")) > MAX_COMPONENT_SOURCE_BYTES:
        raise HTTPException(status_code=413, detail="vista excede 512 KiB")
    snapshot = None
    if path.is_file():
        try:
            snapshot = _snapshot_artifact("view", path.stem, content=path.read_text(encoding="utf-8"), extension=".json", reason="save")
        except OSError:
            snapshot = None
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(encoded, encoding="utf-8")
    tmp.replace(path)
    return {"ok": True, "slug": path.stem, "updatedAt": int(path.stat().st_mtime * 1000), "path": f"user/labs/views/{path.name}", "snapshot": snapshot}


@get("/labs/studio/artifacts/{kind:str}/{slug:str}/history")
async def get_artifact_history(kind: str, slug: str) -> dict:
    history = _list_history(kind, slug)
    return {"ok": True, "kind": kind, "slug": slug.lower(), "history": history}


@get("/labs/studio/artifacts/{kind:str}/{slug:str}/history/{ts:str}")
async def get_artifact_version(kind: str, slug: str, ts: str) -> dict:
    path, content = _read_history_version(kind, slug, ts)
    return {
        "ok": True,
        "kind": kind,
        "slug": slug.lower(),
        "ts": int(ts),
        "bytes": path.stat().st_size,
        "content": content,
    }


@post("/labs/studio/artifacts/{kind:str}/{slug:str}/revert")
async def revert_artifact(kind: str, slug: str, data: dict) -> dict:
    ts = str(data.get("ts") or "").strip()
    if not ts:
        raise HTTPException(status_code=400, detail="ts requerido")
    clean_slug = str(slug or "").strip().lower()
    if not PROTOTYPE_SLUG_RE.fullmatch(clean_slug):
        raise HTTPException(status_code=400, detail="slug inválido")
    version_path, content = _read_history_version(kind, clean_slug, ts)

    if kind == "component":
        current_path = _component_path(clean_slug)
        ext = ".json"
    elif kind == "view":
        current_path = _view_path(clean_slug)
        ext = ".json"
    elif kind == "prototype":
        current_path = _prototype_path(clean_slug)
        ext = ".html"
    else:
        raise HTTPException(status_code=400, detail=f"kind inválido: {kind}")

    snapshot = None
    if current_path.is_file():
        try:
            snapshot = _snapshot_artifact(kind, clean_slug, content=current_path.read_text(encoding="utf-8"), extension=ext, reason=f"revert-to-{ts}")
        except OSError:
            snapshot = None

    tmp = current_path.with_suffix(current_path.suffix + ".revert.tmp")
    tmp.write_text(content, encoding="utf-8")
    tmp.replace(current_path)

    return {
        "ok": True,
        "kind": kind,
        "slug": clean_slug,
        "restoredFrom": int(ts),
        "newSnapshot": snapshot,
        "bytes": len(content.encode("utf-8")),
        "updatedAt": int(current_path.stat().st_mtime * 1000),
        "path": str(current_path.relative_to(ROOT_DIR).as_posix()),
    }


@post("/labs/studio/validate/{kind:str}")
async def validate_studio_artifact(kind: str, data: dict) -> dict:
    aliases = {"components": "component", "views": "view", "prototypes": "page", "pages": "page"}
    normalized = aliases.get(str(kind or "").strip().lower(), str(kind or "").strip().lower())
    if normalized not in ("component", "view", "page"):
        raise HTTPException(status_code=400, detail=f"kind inválido: {kind}")
    return validate_artifact(
        normalized,
        js=data.get("js"),
        css=data.get("css"),
        html=data.get("html"),
    )


# Suno Integration mantiene sólo estado efímero del último origen observado.
# La extensión publica telemetría; Aurora es quien reproduce/procesa el audio.
_SUNO_RTC_STATE = {
    "producer": "",
    "sessionId": "",
    "offer": None,
    "answer": None,
    "updatedAt": None,
}


_SUNO_SOURCE_STATE = {
    "producer": "suno-fix",
    "connected": False,
    "updatedAt": None,
    "pageUrl": "",
    "audioUrl": "",
    "clipId": "",
    "catalog": [],
    "projectId": "",
    "projectName": "",
    "catalogPage": 1,
    "catalogPageCount": 1,
    "projectClipCount": 0,
    "streamAvailable": False,
    "transport": "webrtc",
    "captureBackend": "",
    "title": "",
    "artist": "",
    "duration": None,
    "currentTime": None,
    "paused": True,
}


_SUNO_CONTROL_STATE = {
    "takeover": False,
    "catalogPage": 1,
    "mastering": False,
    "masteringPreset": "balanced",
    "updatedAt": None,
}


_SUNO_RECEIVER_LEASE_MS = 180000
_SUNO_RECEIVER_STATE = {
    "receiverId": "",
    "updatedAt": None,
}


def _suno_receiver_fresh(now_ms: int) -> bool:
    receiver_id = str(_SUNO_RECEIVER_STATE.get("receiverId") or "")
    updated_at = int(_SUNO_RECEIVER_STATE.get("updatedAt") or 0)
    return bool(receiver_id and updated_at > 0 and now_ms - updated_at < _SUNO_RECEIVER_LEASE_MS)


@get("/labs/suno/receiver")
async def suno_receiver_get() -> dict:
    now_ms = int(time.time() * 1000)
    if _SUNO_RECEIVER_STATE.get("receiverId") and not _suno_receiver_fresh(now_ms):
        _SUNO_RECEIVER_STATE["receiverId"] = ""
        _SUNO_RECEIVER_STATE["updatedAt"] = now_ms
    return {"ok": True, "leaseMs": _SUNO_RECEIVER_LEASE_MS, "receiver": dict(_SUNO_RECEIVER_STATE)}


@post("/labs/suno/receiver")
async def suno_receiver_set(data: dict) -> dict:
    receiver_id = str(data.get("receiverId") or "").strip()
    active = bool(data.get("active", True))
    now_ms = int(time.time() * 1000)
    current_id = str(_SUNO_RECEIVER_STATE.get("receiverId") or "")
    current_fresh = _suno_receiver_fresh(now_ms)
    accepted = False

    if active:
        if not receiver_id:
            raise HTTPException(status_code=400, detail="receiverId requerido")
        if len(receiver_id) > 160:
            raise HTTPException(status_code=400, detail="receiverId inválido")
        if not current_id or current_id == receiver_id or not current_fresh:
            _SUNO_RECEIVER_STATE["receiverId"] = receiver_id
            _SUNO_RECEIVER_STATE["updatedAt"] = now_ms
            accepted = True
    elif not receiver_id or receiver_id == current_id:
        _SUNO_RECEIVER_STATE["receiverId"] = ""
        _SUNO_RECEIVER_STATE["updatedAt"] = now_ms
        accepted = True

    return {
        "ok": True,
        "accepted": accepted,
        "leaseMs": _SUNO_RECEIVER_LEASE_MS,
        "receiver": dict(_SUNO_RECEIVER_STATE),
    }


@get("/labs/suno/control")
async def suno_control_get() -> dict:
    return {"ok": True, "control": dict(_SUNO_CONTROL_STATE)}


@post("/labs/suno/control")
async def suno_control_set(data: dict) -> dict:
    if "takeover" in data:
        _SUNO_CONTROL_STATE["takeover"] = bool(data.get("takeover"))
    if "catalogPage" in data:
        _SUNO_CONTROL_STATE["catalogPage"] = max(1, int(data.get("catalogPage") or 1))
    if "mastering" in data:
        _SUNO_CONTROL_STATE["mastering"] = bool(data.get("mastering"))
    if "masteringPreset" in data:
        preset = str(data.get("masteringPreset") or "balanced").strip().lower()
        if preset not in {"balanced", "punch", "loud", "warm"}:
            raise HTTPException(status_code=400, detail="masteringPreset inválido")
        _SUNO_CONTROL_STATE["masteringPreset"] = preset
    _SUNO_CONTROL_STATE["updatedAt"] = int(time.time() * 1000)
    return {"ok": True, "control": dict(_SUNO_CONTROL_STATE)}


@get("/labs/suno/status")
async def suno_source_status() -> dict:
    return {"ok": True, "source": dict(_SUNO_SOURCE_STATE)}


@get("/labs/suno/rtc/offer")
async def suno_rtc_offer_get() -> dict:
    return {"ok": True, **dict(_SUNO_RTC_STATE)}


@post("/labs/suno/rtc/offer")
async def suno_rtc_offer_set(data: dict) -> dict:
    producer = str(data.get("producer") or "").strip()
    if producer != "suno-fix":
        raise HTTPException(status_code=403, detail="productor Suno no autorizado")
    session_id = str(data.get("sessionId") or "").strip()
    description = data.get("description")
    if not session_id or not isinstance(description, dict) or description.get("type") != "offer" or not description.get("sdp"):
        raise HTTPException(status_code=400, detail="oferta WebRTC inválida")
    _SUNO_RTC_STATE.update({
        "producer": producer,
        "sessionId": session_id,
        "offer": description,
        "answer": None,
        "updatedAt": int(time.time() * 1000),
    })
    return {"ok": True, "sessionId": session_id}


@get("/labs/suno/rtc/answer/{session_id:str}")
async def suno_rtc_answer_get(session_id: str) -> dict:
    if str(session_id) != str(_SUNO_RTC_STATE.get("sessionId") or ""):
        return {"ok": True, "sessionId": session_id, "answer": None}
    return {"ok": True, "sessionId": session_id, "answer": _SUNO_RTC_STATE.get("answer")}


@post("/labs/suno/rtc/answer")
async def suno_rtc_answer_set(data: dict) -> dict:
    session_id = str(data.get("sessionId") or "").strip()
    description = data.get("description")
    if session_id != str(_SUNO_RTC_STATE.get("sessionId") or ""):
        raise HTTPException(status_code=409, detail="sesión WebRTC ya no está activa")
    if not isinstance(description, dict) or description.get("type") != "answer" or not description.get("sdp"):
        raise HTTPException(status_code=400, detail="respuesta WebRTC inválida")
    _SUNO_RTC_STATE["answer"] = description
    _SUNO_RTC_STATE["updatedAt"] = int(time.time() * 1000)
    return {"ok": True, "sessionId": session_id}


@post("/labs/suno/analyze")
async def suno_analyze_audio(data: dict) -> dict:
    import sys
    from array import array
    from urllib.parse import urlparse

    audio_url = str(data.get("audioUrl") or "").strip()
    clip_id = str(data.get("clipId") or "").strip()
    points = max(400, min(5000, int(data.get("points") or 2400)))
    if not audio_url:
        raise HTTPException(status_code=400, detail="audioUrl requerido")
    parsed = urlparse(audio_url)
    if parsed.scheme != "https" or not parsed.hostname or not parsed.hostname.endswith("cloudfront.net"):
        raise HTTPException(status_code=400, detail="audioUrl de Suno inválido")

    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(60.0, connect=10.0), follow_redirects=True) as client:
            response = await client.get(audio_url)
            response.raise_for_status()
            source_bytes = response.content
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"No se pudo descargar audio: {exc}") from exc

    process = await asyncio.create_subprocess_exec(
        "ffmpeg", "-v", "error", "-i", "pipe:0",
        "-f", "f32le", "-ac", "2", "-ar", "4000", "pipe:1",
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    pcm_bytes, stderr = await process.communicate(source_bytes)
    if process.returncode != 0 or not pcm_bytes:
        detail = stderr.decode("utf-8", "replace")[-1200:] if stderr else "ffmpeg no devolvió audio"
        raise HTTPException(status_code=422, detail=f"No se pudo decodificar audio: {detail}")

    def build_envelope(raw: bytes) -> tuple[list[float], list[float], float]:
        samples = array("f")
        samples.frombytes(raw)
        if sys.byteorder != "little":
            samples.byteswap()
        frames = len(samples) // 2
        if frames <= 0:
            return [0.0] * points, [0.0] * points, 0.0
        left = [0.0] * points
        right = [0.0] * points
        stride = frames / points
        for bucket in range(points):
            start = int(bucket * stride)
            end = max(start + 1, min(frames, int((bucket + 1) * stride)))
            lp = 0.0
            rp = 0.0
            for pos in range(start * 2, end * 2, 2):
                lv = abs(samples[pos])
                rv = abs(samples[pos + 1])
                if lv > lp:
                    lp = lv
                if rv > rp:
                    rp = rv
            left[bucket] = min(1.0, lp)
            right[bucket] = min(1.0, rp)
        return left, right, frames / 4000.0

    left, right, duration = await asyncio.to_thread(build_envelope, pcm_bytes)
    return {
        "ok": True,
        "clipId": clip_id,
        "duration": duration,
        "sampleRate": 4000,
        "channels": 2,
        "points": points,
        "sourceBytes": len(source_bytes),
        "left": left,
        "right": right,
    }


@post("/labs/suno/source")
async def suno_source_update(data: dict) -> dict:
    from urllib.parse import urlparse

    producer = str(data.get("producer") or "").strip()
    if producer != "suno-fix":
        raise HTTPException(status_code=403, detail="productor Suno no autorizado")

    page_url = str(data.get("pageUrl") or "").strip()
    if page_url:
        parsed_page = urlparse(page_url)
        if parsed_page.scheme != "https" or parsed_page.hostname not in {"suno.com", "www.suno.com"}:
            raise HTTPException(status_code=400, detail="pageUrl debe pertenecer a suno.com")

    audio_url = str(data.get("audioUrl") or "").strip()
    if audio_url:
        parsed_audio = urlparse(audio_url)
        if parsed_audio.scheme != "https" or not parsed_audio.hostname:
            raise HTTPException(status_code=400, detail="audioUrl debe ser HTTPS")

    _SUNO_SOURCE_STATE["producer"] = producer
    for key in ("pageUrl", "audioUrl", "clipId", "catalog", "projectId", "projectName", "catalogPage", "catalogPageCount", "projectClipCount", "streamAvailable", "transport", "captureBackend", "bridgeVersion", "mastering", "masteringPreset", "masteringActive", "title", "artist", "duration", "currentTime", "paused"):
        if key in data:
            _SUNO_SOURCE_STATE[key] = data[key]
    _SUNO_SOURCE_STATE["connected"] = bool(data.get("connected") and data.get("streamAvailable"))
    _SUNO_SOURCE_STATE["updatedAt"] = int(time.time() * 1000)
    return {"ok": True, "source": dict(_SUNO_SOURCE_STATE)}


@post("/labs/ui-studio/save-component")
async def ui_studio_save_component(data: dict) -> dict:
    """Guarda un componente en ui/components/ordenado/<name>/.

    Body: { name, js, css }
    - name: nombre del componente (se sanitiza)
    - js: código JavaScript
    - css: estilos CSS
    """
    from ui_studio.save_component import save_component as _save

    name = str(data.get("name") or "").strip()
    js = str(data.get("js") or "")
    css = str(data.get("css") or "")

    if not name:
        raise HTTPException(status_code=400, detail="name requerido")
    if not js and not css:
        raise HTTPException(status_code=400, detail="js y css vacíos: nada que guardar")

    result = _save(name, js=js, css=css)
    if not result.get("ok"):
        raise HTTPException(status_code=400, detail=result.get("error", "error desconocido"))

    return {
        "ok": True,
        "name": result["name"],
        "path": result["path"],
        "files": result["files"],
        "created": result["created"],
        "updatedAt": int(time.time() * 1000),
    }


@get("/labs/ui-studio/components")
async def ui_studio_list_components() -> dict:
    """Lista los componentes guardados en ui/components/ordenado/."""
    from ui_studio.save_component import list_components as _list

    items = _list()
    return {"ok": True, "count": len(items), "items": items}


@get("/labs/ui-studio/components/{name:str}")
async def ui_studio_read_component(name: str) -> dict:
    """Lee js/css de un componente guardado en ui/components/ordenado/<name>/."""
    from ui_studio.save_component import read_component as _read

    result = _read(name)
    if not result.get("ok"):
        raise HTTPException(status_code=404, detail=result.get("error", "no encontrado"))
    return result


LABS_STUDIO_ROUTES = [
    health, list_apps, list_studio_views, get_studio_view, get_studio_source, get_studio_module,
    save_studio_source, labs_vscode_abrir, get_artifact_history, get_artifact_version, revert_artifact,
    validate_studio_artifact, list_prototypes, get_prototype, delete_prototype, publish_prototype,
    list_components, get_component_meta, get_component, delete_component, save_component, promote_component,
    list_views, get_view, delete_view, save_view,
    ui_studio_save_component, ui_studio_list_components, ui_studio_read_component,
    suno_receiver_get, suno_receiver_set, suno_control_get, suno_control_set, suno_source_status,
    suno_rtc_offer_get, suno_rtc_offer_set, suno_rtc_answer_get, suno_rtc_answer_set,
    suno_analyze_audio, suno_source_update,
]
