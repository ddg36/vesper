from pathlib import Path

import labs_studio


def test_lab_catalog_is_discovered_from_launchers(monkeypatch, tmp_path: Path):
    app_dir = tmp_path / "future-lab"
    app_dir.mkdir()
    (app_dir / "index.html").write_text(
        """<!doctype html><html><head>
        <title>Future Lab — Aurora Lab</title>
        <meta name="aurora-lab:icon" content="sparkles" />
        <meta name="aurora-lab:description" content="Descubierta sin editar el catálogo." />
        </head><body><script data-aurora-lab-entry="/ui/labs/apps/future-lab/app.js"></script></body></html>""",
        encoding="utf-8",
    )
    (app_dir / "studio-fixtures.js").write_text("export default {};", encoding="utf-8")
    ignored = tmp_path / "internal-harness"
    ignored.mkdir()
    (ignored / "index.html").write_text("<title>Internal</title>", encoding="utf-8")

    monkeypatch.setattr(labs_studio, "LAB_APPS_DIR", tmp_path)
    assert labs_studio.discover_lab_apps() == [{
        "id": "future-lab",
        "title": "Future Lab",
        "description": "Descubierta sin editar el catálogo.",
        "src": "/ui/labs/apps/future-lab/index.html",
        "icon": "sparkles",
        "studioPreview": True,
        "hasFixtures": True,
    }]


def test_studio_view_manifest_builds_source_graph_and_editable_wrapper():
    views = labs_studio.discover_studio_views()
    notifications = next(item for item in views if item["id"] == "notifications")
    assert notifications["entry"] == "/ui/modules/navbar/view/notif-center.js"
    assert notifications["fixtureModes"] == ["content", "empty"]

    graph = labs_studio.build_studio_source_graph(notifications["entry"])
    components = {item["name"]: item["file"] for item in graph["components"]}
    assert graph["entry"] == "modules/navbar/view/notif-center.js"
    assert components["NotifCenter"] == "modules/navbar/view/notif-center.js"
    assert components["Button"] == "components/Button.js"
    assert components["Widget"] == "components/Widget.js"
    assert "Panel" in {item["name"] for item in graph["availableComponents"]}

    manifest = labs_studio._load_studio_manifest(labs_studio._studio_manifest_path("notifications"))
    js, css = labs_studio._studio_template(manifest, graph)
    assert "core-view-preview/index.html" in js
    # El <aside> lateral duplicaba el panel "Componentes" del UI Studio
    # (frontend). Ya no debe aparecer. "Reemplazar visual" sigue, ahora en la
    # barra superior como control del wrapper, porque reescribe imports al
    # vuelo desde el proxy de Labs.
    assert "Componentes usados" not in js
    assert "studio-surface-inventory" not in css
    assert "Reemplazar visual" in js
    assert "studio-surface-replace" in css
    assert "studio-surface-frame" in css


def test_all_aurora_tabs_are_discovered_from_the_real_router():
    tabs = labs_studio.discover_aurora_tabs()
    by_tab = {item["tabId"]: item for item in tabs}
    assert by_tab["aiChat"]["entry"] == "/ui/modules/ai-chat/view/ai-chat.js"
    assert by_tab["scratchpad"]["title"] == "Scratchpad"
    assert by_tab["library"]["title"] == "Biblioteca"
    assert by_tab["labs"]["previewModes"] == ["real"]
    assert len(tabs) >= 20

    catalog = {item["id"]: item for item in labs_studio.discover_studio_views()}
    assert catalog["aurora-aichat"]["discoveredFrom"] == "ui/app.js#MODULE_LOADERS"
    assert catalog["aurora-library"]["kind"] == "tab"


def test_studio_module_replacement_is_virtual_and_keeps_import_graph_proxied():
    source = labs_studio.rewrite_studio_module(
        "notifications",
        "modules/navbar/view/notif-center.js",
        {"Button": "Chip"},
    )
    assert "import { Chip as Button } from '/ui/components/index.js?studio-original=1';" in source
    assert "/labs/studio/modules/notifications/components/shared/api.js?replacements=" in source
    assert "from '/ui/components/index.js?studio-original=1';" in source
    assert "Button, Chip" not in source
    assert "export function NotifCenter" in source


def test_studio_source_can_only_read_files_from_the_selected_graph():
    payload = labs_studio.read_studio_source("aurora-library", "modules/library/view/library.js")
    assert payload["path"] == "modules/library/view/library.js"
    assert payload["source"].startswith("const html") or "import " in payload["source"][:300]
    assert len(payload["revision"]) == 64

    try:
        labs_studio.read_studio_source("aurora-library", "app.js")
    except Exception as exc:
        assert getattr(exc, "status_code", None) == 404
    else:
        raise AssertionError("un archivo ajeno al grafo no debe poder leerse")


# ---------------------------------------------------------------------------
# Auto-descubridor: fetch(...) del frontend -> ruta @get/@post real
# ---------------------------------------------------------------------------


def _fake_backend_tree(tmp_path: Path) -> Path:
    src_dir = tmp_path / "src"
    src_dir.mkdir()
    (src_dir / "cosas.py").write_text(
        "from litestar import get, post, delete\n\n"
        "@get(\"/cosas\")\n"
        "async def listar(): ...\n\n"
        "@get(\"/cosas/{slug:str}\")\n"
        "async def leer(slug): ...\n\n"
        "@post(\"/cosas/{slug:str}\")\n"
        "async def guardar(slug): ...\n\n"
        "@delete(\"/cosas/{slug:str}\")\n"
        "async def borrar(slug): ...\n",
        encoding="utf-8",
    )
    return tmp_path


def test_discover_backend_routes_finds_decorated_paths_with_method_and_line(monkeypatch, tmp_path: Path):
    monkeypatch.setattr(labs_studio, "ROOT_DIR", _fake_backend_tree(tmp_path))
    labs_studio._BACKEND_ROUTES_CACHE["routes"] = None
    routes = labs_studio.discover_backend_routes()
    by_path = {(r["method"], r["path"]) for r in routes}
    assert ("GET", "/cosas") in by_path
    assert ("GET", "/cosas/{slug:str}") in by_path
    assert ("POST", "/cosas/{slug:str}") in by_path
    assert ("DELETE", "/cosas/{slug:str}") in by_path
    leer = next(r for r in routes if r["method"] == "GET" and r["path"] == "/cosas/{slug:str}")
    assert leer["file"] == "src/cosas.py"
    assert leer["line"] == 6


def test_discover_backend_calls_matches_literal_prefix_and_filters_by_verb(monkeypatch, tmp_path: Path):
    monkeypatch.setattr(labs_studio, "ROOT_DIR", _fake_backend_tree(tmp_path))
    labs_studio._BACKEND_ROUTES_CACHE["routes"] = None
    source = (
        "async function load(slug) {\n"
        "  const a = await fetch('/cosas');\n"
        "  const b = await getJSON(`/cosas/${slug}`);\n"
        "  const c = await fetch(`/cosas/${slug}`, { method: 'POST', body: '{}' });\n"
        "}\n"
    )
    calls = labs_studio.discover_backend_calls(source)
    resolved = {(c["call"], c["method"]) for c in calls}
    assert ("/cosas", "GET") in resolved
    assert ("/cosas/", "GET") in resolved
    assert ("/cosas/", "POST") in resolved
    # Nunca debe colar la ruta DELETE para un llamador GET/POST.
    assert not any(c["method"] == "DELETE" for c in calls)


def test_discover_backend_calls_ignores_dynamic_only_routes_and_non_path_literals():
    assert labs_studio.discover_backend_calls("fetch(someUrl)") == []
    assert labs_studio.discover_backend_calls("fetch('not-a-path')") == []


def test_build_studio_source_graph_reports_component_definition_line_and_css_sibling():
    views = labs_studio.discover_studio_views()
    notifications = next(item for item in views if item["id"] == "notifications")
    graph = labs_studio.build_studio_source_graph(notifications["entry"])
    entry_component = next(c for c in graph["components"] if c["file"] == graph["entry"])
    assert entry_component.get("line", 0) > 0
