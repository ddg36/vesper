"""
ui_studio — Lógica de guardado de componentes en ui/components/ordenado/.

Flexibilidad:
- Acepta cualquier nombre de componente (snake_case o kebab-case)
- Crea la carpeta si no existe
- Guarda .js y .css lado a lado
- No rompe nada existente: si ya hay archivos, los sobrescribe solo los que se pasan
"""

import re
from pathlib import Path

# Raíz de los componentes ordenados — todo plano, sin distinguir basic/complex
COMPONENTS_ROOT = Path(__file__).resolve().parent.parent.parent / "ui" / "components" / "ordenado"


def sanitize_name(name: str) -> str:
    """
    Limpia el nombre del componente para usar como carpeta.
    - Minúsculas
    - Solo letras, números, guiones
    - Sin espacios (se convierten a guiones)
    
    Ejemplos:
      "Button" → "button"
      "My Component" → "my-component"
      "Icon Tabs" → "icon-tabs"
      "charts" → "charts"
    """
    name = name.strip().lower()
    name = re.sub(r"[^\w\s-]", "", name)  # quitar símbolos
    name = re.sub(r"[\s_]+", "-", name)   # espacios/underscores → guion
    name = re.sub(r"-+", "-", name).strip("-")
    return name


def resolve_path(name: str) -> Path:
    """
    Resuelve la ruta del componente según nombre.

    "button" → ui/components/ordenado/button/
    "charts" → ui/components/ordenado/charts/
    """
    name = sanitize_name(name)
    if not name:
        raise ValueError("Nombre vacío después de sanitizar")

    return COMPONENTS_ROOT / name


def save_component(name: str, js: str = "", css: str = "", html: str = "") -> dict:
    """
    Guarda un componente en su carpeta correspondiente.

    Args:
        name: nombre del componente (se sanitiza)
        js: contenido JavaScript (opcional)
        css: contenido CSS (opcional)
        html: contenido HTML (opcional, para páginas standalone)
    
    Returns:
        dict con el resultado:
        {
            "ok": true,
            "name": "button",
            "path": "/home/deml/.../ui/components/ordenado/button/",
            "files": ["Button.js", "button.css"],
            "created": true/false  (si la carpeta era nueva)
        }
    """
    path = resolve_path(name)
    name_clean = sanitize_name(name)
    
    # ¿La carpeta ya existía?
    created = not path.exists()
    path.mkdir(parents=True, exist_ok=True)
    
    files_written = []
    
    # JS — se guarda como {Name}.js (PascalCase del nombre)
    if js:
        js_name = _to_pascal(name_clean) + ".js"
        (path / js_name).write_text(js, encoding="utf-8")
        files_written.append(js_name)
    
    # CSS — se guarda como {name}.css (kebab-case)
    if css:
        css_name = name_clean + ".css"
        (path / css_name).write_text(css, encoding="utf-8")
        files_written.append(css_name)
    
    # HTML — solo para páginas standalone
    if html:
        (path / "index.html").write_text(html, encoding="utf-8")
        files_written.append("index.html")
    
    if not files_written:
        return {
            "ok": False,
            "error": "Nada que guardar: js, css y html vacíos",
            "name": name_clean,
        }

    return {
        "ok": True,
        "name": name_clean,
        "path": str(path),
        "files": files_written,
        "created": created,
    }


def list_components() -> list[dict]:
    """
    Lista los componentes existentes en ordenado/.
    Devuelve [{name, files, path}] ordenado alfabéticamente.
    """
    if not COMPONENTS_ROOT.exists():
        return []

    results = []
    for sub in sorted(COMPONENTS_ROOT.iterdir()):
        if not sub.is_dir():
            continue
        files = [f.name for f in sub.iterdir() if f.is_file()]
        results.append({
            "name": sub.name,
            "files": files,
            "path": str(sub),
        })

    return results


def read_component(name: str) -> dict:
    """
    Lee un componente existente. Devuelve {js, css, html, name, path}.
    """
    path = resolve_path(name)
    name_clean = sanitize_name(name)

    if not path.exists():
        return {"ok": False, "error": f"Componente no existe: {name_clean}"}
    
    js = ""
    css = ""
    html = ""
    
    # Buscar JS (PascalCase.js)
    js_file = path / (_to_pascal(name_clean) + ".js")
    if js_file.exists():
        js = js_file.read_text(encoding="utf-8")
    else:
        # Fallback: cualquier .js en la carpeta
        for f in path.glob("*.js"):
            js = f.read_text(encoding="utf-8")
            break
    
    # CSS
    css_file = path / (name_clean + ".css")
    if css_file.exists():
        css = css_file.read_text(encoding="utf-8")
    else:
        for f in path.glob("*.css"):
            css = f.read_text(encoding="utf-8")
            break
    
    # HTML
    html_file = path / "index.html"
    if html_file.exists():
        html = html_file.read_text(encoding="utf-8")

    return {
        "ok": True,
        "name": name_clean,
        "path": str(path),
        "js": js,
        "css": css,
        "html": html,
    }


def _to_pascal(kebab: str) -> str:
    """kebab-case → PascalCase. 'icon-tabs' → 'IconTabs'"""
    return "".join(part.capitalize() for part in kebab.split("-"))


# --- API pública ---

def save(name: str, js: str = "", css: str = "", html: str = "") -> dict:
    """API principal: guardar componente."""
    return save_component(name, js, css, html)


def list() -> list[dict]:
    """API principal: listar componentes."""
    return list_components()


def read(name: str, type_: str) -> dict:
    """API principal: leer componente."""
    return read_component(name, type_)
