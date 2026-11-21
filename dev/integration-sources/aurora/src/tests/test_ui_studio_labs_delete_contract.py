from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
LABS_STUDIO = ROOT / "src/labs_studio.py"
MAIN = ROOT / "src/main.py"


def _source() -> str:
    return LABS_STUDIO.read_text(encoding="utf-8")


def test_delete_routes_return_json_with_200_status():
    source = _source()
    assert '@delete("/labs/prototypes/{slug:str}", status_code=200)' in source
    assert '@delete("/labs/components/{slug:str}", status_code=200)' in source


def test_delete_routes_are_registered_in_labs_studio_routes():
    # Fusionado a main.py: ya no hay un catch-all proxy que pueda tragarse
    # estas rutas -- alcanza con que estén en la lista que main.py monta.
    source = _source()
    routes_at = source.index("LABS_STUDIO_ROUTES = [")
    routes_end = source.index("]", routes_at)
    routes = source[routes_at:routes_end]
    assert "delete_prototype" in routes
    assert "delete_component" in routes


def test_labs_cors_allows_delete():
    # CORS ahora vive una sola vez en main.py (Labs comparte proceso).
    source = MAIN.read_text(encoding="utf-8")
    assert "DELETE" in source[source.index("allow_methods="):source.index("allow_methods=") + 120]
