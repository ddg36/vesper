from __future__ import annotations

__all__ = [
    "UML_ROUTES",
    "uml_service",
    "UMLError",
    "UMLRepository",
    "UML_METACLASSES",
    "DIAGRAM_TYPES",
]


def __getattr__(name: str):
    """Carga cada superficie UML sólo cuando su consumidor la necesita.

    Labs importa ``uml.service`` dentro de su venv mínimo y no debe arrastrar
    routes -> db.auth -> aiosqlite. Aurora principal, en cambio, pide
    ``UML_ROUTES`` explícitamente desde main.py y conserva el mismo contrato.
    """
    if name == "UML_ROUTES":
        from .routes import UML_ROUTES
        globals()[name] = UML_ROUTES
        return UML_ROUTES

    if name in {"uml_service", "UMLError"}:
        from .service import UMLError, uml_service
        values = {"uml_service": uml_service, "UMLError": UMLError}
        globals().update(values)
        return values[name]

    if name in {"UMLRepository", "UML_METACLASSES", "DIAGRAM_TYPES"}:
        from .service import _engine
        engine = _engine()
        values = {
            "UMLRepository": engine["repo"],
            "UML_METACLASSES": engine["metaclasses"],
            "DIAGRAM_TYPES": engine["diagram_types"],
        }
        globals().update(values)
        return values[name]

    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
