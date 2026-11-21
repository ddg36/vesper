import re

import httpx

from db.auth import SERVICE_TOKEN
from eventos_ws import emitir

from .builtin import _uid
from .contract import ToolContract, schema
from .registry import register
from .svg_simplifier import normalize as _svg_normalize, polylines_to_js as _svg_polylines_js, simplify_svg as _svg_simplify
from .view_actions import view_invoke

# Aurora Labs vive en este mismo proceso (fusionado a 127.0.0.1:7779), pero
# esta tool le sigue hablando por HTTP en vez de importar sus funciones
# directo: mismo motivo por el que aurora.browser.* llama a la extensión por
# ext_cmd con su propio try/except, en vez de compartir estado con ella.
LABS_ORIGIN = "http://127.0.0.1:7779"
# /labs/{components,views,prototypes,studio}/* quedaron detrás del auth
# global al fusionar Labs al proceso principal -- esta tool corre server-side
# ya autenticada por su propio caller, así que se identifica ante sí misma
# con el token de servicio (resuelve a la cuenta __sistema__).
_LABS_AUTH_HEADERS = {"Authorization": f"Bearer {SERVICE_TOKEN}"}


def _labs_client(**kwargs) -> httpx.AsyncClient:
    return httpx.AsyncClient(headers=_LABS_AUTH_HEADERS, **kwargs)

def _preview_url(kind: str, slug: str) -> str:
    if kind == "page":
        return f"{LABS_ORIGIN}/labs/prototypes/{slug}"
    return f"{LABS_ORIGIN}/ui/labs/apps/style-builder/index.html?preview=component&kind={kind}&slug={slug}"


def _source_context(source: str, old_text: str = "", line: int | None = None) -> str:
    """Bounded diagnostic context; anchors only suggest, never choose an edit."""
    lines = source.replace("\r\n", "\n").split("\n")
    if line is None:
        anchors = [item.strip() for item in old_text.replace("\r\n", "\n").split("\n") if item.strip()][:4]
        def score(index):
            text = lines[index].strip()
            return sum(100 if text == anchor else 30 if text and (anchor in text or text in anchor)
                       else sum(word in text for word in re.findall(r"\w{3,}", anchor)) for anchor in anchors)
        line = max(range(len(lines)), key=score) + 1
    start, end = max(0, line - 6), min(len(lines), line + 5)
    return "\n".join(f"{i + 1}: {lines[i][:500]}" + ("… [línea truncada]" if len(lines[i]) > 500 else "")
                     for i in range(start, end))[:6500]


async def _fuente_sesion_activa(client: httpx.AsyncClient, sesion: dict) -> str | None:
    """Trae el código real (js/css/html) del artefacto que una sesión live
    tiene abierto, para que el modelo vea el componente en sí, no solo su
    nombre. None si la sesión no tiene un slug activo o el fetch falla."""
    kind = str(sesion.get("kind") or "")
    if kind == "page":
        slug, collection = sesion.get("pageSlug"), "prototypes"
    elif kind == "view":
        slug, collection = sesion.get("viewSlug"), "views"
    else:
        slug, collection = sesion.get("componentSlug"), "components"
    if not slug:
        return None
    try:
        response = await client.get(f"{LABS_ORIGIN}/labs/{collection}/{slug}", timeout=10.0)
        if response.status_code >= 400:
            return None
        data = response.json()
    except Exception:
        return None
    if collection == "prototypes":
        return f"```html\n{data.get('html') or ''}\n```"
    bloques = []
    if data.get("js"):
        bloques.append(f"```js\n{data['js']}\n```")
    if data.get("css"):
        bloques.append(f"```css\n{data['css']}\n```")
    return "\n".join(bloques) if bloques else None


async def _resumen_estudio(client: httpx.AsyncClient, state: dict) -> str:
    """Convierte el state crudo de UI Studio en un resumen legible para el
    modelo: metadata de layout/sesiones + el código real de lo que está
    activo (no un volcado del JSON interno)."""
    if not isinstance(state, dict) or not state:
        return "UI Studio no devolvió estado."
    lineas = ["Estado de UI Studio"]
    ws = state.get("workspace") if isinstance(state.get("workspace"), dict) else {}
    if ws:
        split = "dividida" if ws.get("split") else "única"
        pane = {"left": "izquierda", "right": "derecha"}.get(str(ws.get("activePane") or ""), ws.get("activePane") or "?")
        modos = {
            "left": ws.get("leftMode") or "?",
            "right": ws.get("rightMode") or "?",
        } if ws.get("split") else {"left": ws.get("leftMode") or "?"}
        linea = f"• Layout: {split} · panel activo: {pane}"
        if modos:
            linea += " · " + ", ".join(f"{k}={v}" for k, v in modos.items())
        lineas.append(linea)
    live = state.get("live") if isinstance(state.get("live"), dict) else {}
    fuente_activa = None
    if live:
        lineas.append("• Código en vivo:")
        for sid, sesion in live.items():
            if not isinstance(sesion, dict):
                continue
            flags = []
            for key in ("kind", "view", "editorTab", "viewport", "previewMode"):
                if sesion.get(key):
                    flags.append(f"{key}={sesion[key]}")
            if sesion.get("splitRatio") is not None:
                flags.append(f"ratio={sesion['splitRatio']}")
            for key in ("componentSlug", "viewSlug", "pageSlug"):
                if sesion.get(key):
                    flags.append(f"{key}={sesion[key]}")
            act = sesion.get("active") is True
            lineas.append(f"  – {sid}{' ●' if act else ''}: " + (", ".join(flags) if flags else "(sin config)"))
            if act and fuente_activa is None and client is not None:
                fuente_activa = await _fuente_sesion_activa(client, sesion)
    constructor = state.get("constructor") if isinstance(state.get("constructor"), dict) else None
    if constructor:
        flags = []
        for key in ("frame", "zoom", "sidebar", "selectedKey"):
            if constructor.get(key):
                flags.append(f"{key}={constructor[key]}")
        lineas.append("• Constructor: " + (", ".join(flags) if flags else "(vacío)"))
    pizarron = state.get("pizarron") if isinstance(state.get("pizarron"), dict) else None
    if pizarron:
        flags = []
        for key in ("tool", "color", "frame", "page"):
            if pizarron.get(key) is not None:
                flags.append(f"{key}={pizarron[key]}")
        lineas.append("• Pizarrón: " + (", ".join(flags) if flags else "(vacío)"))
    previews = state.get("previews")
    if isinstance(previews, list) and previews:
        lineas.append(f"• Previews visibles: {len(previews)}")
    if fuente_activa:
        lineas.append("• Código del componente activo:")
        lineas.append(fuente_activa)
    return "\n".join(lineas)


async def _studio_control(args: dict, caller: dict, *, status_only: bool = False) -> dict:
    command = {"op": "status" if status_only else "control"}
    if not status_only:
        mapping = {
            "layout": "layout", "pane": "pane", "tool": "tool",
            "left_tool": "leftTool", "right_tool": "rightTool",
            "session": "session", "left_session": "leftSession", "right_session": "rightSession",
            "new_session": "newSession",
        }
        for source, target in mapping.items():
            if args.get(source) is not None:
                command[target] = args.get(source)
        live = args.get("live") if isinstance(args.get("live"), dict) else None
        if live:
            live_command = {}
            live_mapping = {
                "kind": "kind", "view": "view", "toggle_pane": "togglePane",
                "editor_tab": "editorTab", "viewport": "viewport", "slug": "slug",
                "template": "template",
                "preview_mode": "previewMode", "secondary_viewport": "secondaryViewport",
                "split_ratio": "splitRatio", "action": "action",
            }
            for source, target in live_mapping.items():
                if live.get(source) is not None:
                    live_command[target] = live.get(source)
            command["live"] = live_command

        constructor = args.get("constructor") if isinstance(args.get("constructor"), dict) else None
        if constructor:
            constructor_command = {}
            constructor_mapping = {
                "action": "action", "query": "query", "code_open": "codeOpen",
                "selected_key": "selectedKey", "zoom": "zoom", "frame": "frame",
                "insert": "insert", "nudge": "nudge", "patch_selected": "patchSelected",
                "sidebar": "sidebar", "layer_order": "layerOrder", "snap": "snap",
            }
            for source, target in constructor_mapping.items():
                if source in constructor:
                    constructor_command[target] = constructor.get(source)
            command["constructor"] = constructor_command

        pizarron = args.get("pizarron") if isinstance(args.get("pizarron"), dict) else None
        if pizarron:
            pizarron_command = {}
            pizarron_mapping = {
                "tool": "tool", "color": "color", "width": "width", "opacity": "opacity",
                "grid": "grid", "snap": "snap", "pages_open": "pagesOpen",
                "help_open": "helpOpen", "action": "action", "zoom": "zoom",
                "frame": "frame", "page": "page", "page_action": "pageAction",
                "nudge": "nudge", "import_json": "importJson",
            }
            for source, target in pizarron_mapping.items():
                if source in pizarron:
                    pizarron_command[target] = pizarron.get(source)
            command["pizarron"] = pizarron_command

    action = "status" if status_only else "control"
    invoke_args = {"image": bool(args.get("image"))}
    if not status_only:
        invoke_args["command"] = command
    invoked = await view_invoke({
        "view": "ui-studio",
        "action": action,
        "args": invoke_args,
        # UI Studio vive en el shell dedicado de Labs. Este request se difunde
        # a todas las superficies Aurora del usuario; permitir mount haría que
        # el sidepanel normal intentara navegar a una vista que no existe allí,
        # desmontando AI Chat y cayendo a Inicio. Status y control operan sólo
        # sobre el Studio que ya está abierto.
        "mount": False,
        # UI Studio vive en el shell de Labs (su propia window/surface). Si el
        # target hereda la window del caller, matchesSemanticTarget descarta el
        # request y el roundtrip muere por timeout. no_target=true evita ese
        # filtro: solo responde la superficie que ya tiene la vista activa.
        "no_target": True,
    }, caller)
    if not invoked.get("ok"):
        return {"ok": False, "error": invoked.get("error") or "UI Studio no respondió"}
    state = invoked.get("result") if isinstance(invoked.get("result"), dict) else {}
    if state.get("ok") is False:
        return {"ok": False, "error": state.get("error") or "UI Studio rechazó la operación", "state": state}
    state = dict(state)
    capture = state.pop("capture", None) if isinstance(state.get("capture"), dict) else None
    image_error = state.pop("imageError", None)
    if args.get("include_source"):
        async with _labs_client() as client:
            resumen = await _resumen_estudio(client, state)
    else:
        resumen = await _resumen_estudio(None, state)
    if status_only:
        texto = resumen
    else:
        comando = args.get("command") if isinstance(args.get("command"), dict) else {}
        aplicado = ", ".join(k for k in comando.keys() if comando.get(k) is not None) or "control"
        texto = f"UI Studio actualizado ({aplicado}).\n{resumen}"
    # No se devuelve el `state` crudo: es el JSON interno del frontend (todas
    # las sesiones, coordenadas del constructor, etc.) -- ruido para el
    # modelo. El resumen legible + el código real ya cubren lo que necesita.
    result = {
        "ok": True,
        "action": action,
        "text": texto,
    }
    if not bool(args.get("image")):
        return result
    data_url = capture.get("dataUrl") if capture else None
    if data_url:
        result["is_image"] = True
        result["image"] = data_url
        result["capture"] = {"rect": capture.get("rect"), "viewport": capture.get("viewport")}
        result["text"] += " Captura visible incluida."
    else:
        result["image_error"] = image_error or "UI Studio no devolvió una captura visible"
    return result


# ---------------------------------------------------------------------------
# Pizarrón → componente
# ---------------------------------------------------------------------------

_RE_SLUG_OK = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")



_CURSOR_COMPONENT_TEMPLATE = '''function Component() {
  const polylines = [
{polylines}
  ];
  return html`
    <div class="svg-wrap">
      <svg class="svg-art" viewBox="0 0 100 100" aria-hidden="true">
        <defs>
          <linearGradient id="artGalaxy" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#4ade80"/>
            <stop offset="0.35" stop-color="#22d3ee"/>
            <stop offset="0.7" stop-color="#a855f7"/>
            <stop offset="1" stop-color="#ec4899"/>
          </linearGradient>
          <filter id="artGlow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="1.8" result="b"/>
            <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
          </filter>
        </defs>
        <g filter="url(#artGlow)">
          ${polylines.map((pts, i) => html`
            <polyline key=${i} points=${pts} fill="none" stroke="url(#artGalaxy)" stroke-width=${i === 0 ? 2.5 : 2} stroke-linecap="round" stroke-linejoin="round"/>
          `)}
        </g>
      </svg>
    </div>
  `;
}
'''

_CURSOR_COMPONENT_CSS = '''.svg-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: #0b0f19;
}
.svg-art {
  width: 180px;
  height: 180px;
  filter: drop-shadow(0 0 12px rgba(124,58,237,.55)) drop-shadow(0 0 25px rgba(236,72,153,.3));
}
'''


async def _pizarron_to_component(args: dict, caller: dict) -> dict:
    """Exporta el Pizarrón visible a un componente Preact/HTM simplificado.

    Flujo: view_invoke(pizarron.export_svg) → parseo → RDP → normalización →
    POST /labs/components/{slug}. El componente queda listo para editar en
    Live Code; preview=true saca una captura del Preview vivo del nuevo
    componente (requiere que el Studio lo tenga montado).
    """
    slug = str(args.get("slug") or "").strip()
    if not slug:
        return {"ok": False, "error": "slug requerido para pizarron_to_component"}
    if not _RE_SLUG_OK.match(slug):
        return {"ok": False, "error": f"slug inválido: {slug!r} (usa minúsculas, números y guiones)"}

    try:
        epsilon = float(args.get("epsilon") if args.get("epsilon") is not None else 1.5)
    except (TypeError, ValueError):
        return {"ok": False, "error": "epsilon debe ser numérico"}
    try:
        view_box = float(args.get("view_box") if args.get("view_box") is not None else 100)
    except (TypeError, ValueError):
        return {"ok": False, "error": "view_box debe ser numérico"}

    try:
        invoked = await view_invoke({
            "view": "ui-studio",
            "action": "control",
            "args": {"command": {"pizarron": {"action": "export_svg"}}},
            "mount": False,
            "no_target": True,
        }, caller)
    except Exception as exc:
        return {"ok": False, "error": f"UI Studio no respondió: {exc}"}

    if not invoked.get("ok"):
        return {"ok": False, "error": invoked.get("error") or "UI Studio no respondió"}
    result = invoked.get("result") if isinstance(invoked.get("result"), dict) else {}
    pizarron = result.get("pizarron") if isinstance(result.get("pizarron"), dict) else None
    action_result = pizarron.get("action") if isinstance(pizarron, dict) and isinstance(pizarron.get("action"), dict) else None
    svg = action_result.get("svg") if action_result else None
    if not isinstance(svg, str) or not svg.strip():
        return {"ok": False, "error": "El Pizarrón no devolvió SVG (¿está visible y con trazos?)"}

    parsed = _svg_simplify(svg, epsilon=epsilon)
    if not parsed["paths"]:
        return {"ok": False, "error": "No se encontraron trazos en el SVG del Pizarrón"}

    normalized, view_box_tuple = _svg_normalize(parsed["paths"], parsed["bbox"], view_box=view_box)
    polylines_js = _svg_polylines_js(normalized)
    js = _CURSOR_COMPONENT_TEMPLATE.replace("{polylines}", polylines_js)

    # Escribimos el componente en Labs.
    path = f"/labs/components/{slug}"
    try:
        async with _labs_client(timeout=15.0) as client:
            current = None
            try:
                resp = await client.get(f"{LABS_ORIGIN}{path}")
                if resp.status_code < 400 and resp.headers.get("content-type", "").startswith("application/json"):
                    current = resp.json()
            except Exception:
                current = None
            body = {
                "js": js,
                "css": _CURSOR_COMPONENT_CSS,
                **{key: (current or {}).get(key) for key in ("componentMap", "layoutOverrides", "layoutMode", "layerOrder") if key in (current or {})},
            }
            save = await client.post(f"{LABS_ORIGIN}{path}", json=body)
            if save.status_code >= 400:
                detail = ""
                try:
                    detail = save.json().get("detail") or ""
                except Exception:
                    detail = save.text[:200]
                return {"ok": False, "error": f"Labs rechazó el componente ({save.status_code}): {detail}"}
    except Exception as exc:
        return {"ok": False, "error": f"Aurora Labs no disponible: {exc}"}

    total_pts = sum(len(s) for s in normalized)
    result_payload = {
        "ok": True,
        "action": "pizarron_to_component",
        "kind": "component",
        "slug": slug,
        "url": _preview_url("component", slug),
        "stats": {
            "paths": len(normalized),
            "points": total_pts,
            "epsilon": epsilon,
            "view_box": view_box,
            "source_svg_chars": len(svg),
            "component_js_chars": len(js),
        },
        "text": (
            f'Componente "{slug}" creado desde el Pizarrón '
            f'({len(normalized)} trazos, {total_pts} puntos, SVG {len(svg)} → JS {len(js)} chars).'
        ),
    }

    if bool(args.get("preview")):
        try:
            captured = await view_invoke({
                "view": "ui-studio",
                "action": "capture_preview",
                "args": {"kind": "component", "slug": slug},
                "mount": False,
                "no_target": True,
            }, caller)
            payload = captured.get("result") if isinstance(captured, dict) else None
            data_url = payload.get("dataUrl") if isinstance(payload, dict) else None
            if isinstance(captured, dict) and captured.get("ok") and data_url:
                result_payload["is_image"] = True
                result_payload["image"] = data_url
                result_payload["text"] += " Preview incluido."
            else:
                result_payload["preview_error"] = (captured or {}).get("error") if isinstance(captured, dict) else "UI Studio no respondió"
        except Exception as exc:
            result_payload["preview_error"] = str(exc)

    return result_payload


async def ui_studio(args: dict, caller: dict) -> dict:
    action = str(args.get("action") or "").strip().lower()
    js, css, html = args.get("js"), args.get("css"), args.get("html")
    if not action:
        action = "write" if any(value is not None for value in (js, css, html)) else "read"
    if action == "status":
        return await _studio_control(args, caller, status_only=True)
    if action == "control":
        return await _studio_control(args, caller)
    if action == "pizarron_to_component":
        return await _pizarron_to_component(args, caller)

    kind = str(args.get("kind") or "").strip()
    slug = str(args.get("slug") or "").strip()
    if kind not in ("component", "view", "page"):
        return {"ok": False, "error": "kind debe ser 'component', 'view' o 'page'"}

    # Validación de sintaxis sin guardar. No requiere slug: se puede validar
    # un fragmento de código antes de tener un artefacto guardado. Devuelve
    # línea/columna exacta para corregir el fragmento roto sin adivinar.
    if action == "validate":
        backend_kind = "page" if kind == "page" else kind
        body = {}
        if kind in ("component", "view"):
            if js is not None: body["js"] = str(js)
            if css is not None: body["css"] = str(css)
        else:
            if html is not None: body["html"] = str(html)

        # validate sin fuente explícita debe validar el artefacto guardado,
        # no un body vacío. Antes, ui_studio.validate(kind, slug) podía
        # devolver "válido" aunque el JS almacenado fuera inejecutable.
        if not body and slug:
            collection = "views" if kind == "view" else "components" if kind == "component" else "prototypes"
            try:
                async with _labs_client(timeout=10.0) as client:
                    stored = await client.get(f"{LABS_ORIGIN}/labs/{collection}/{slug}")
                    if stored.status_code >= 400:
                        return {"ok": False, "action": "validate", "kind": kind, "slug": slug, "error": f"Labs respondió {stored.status_code}"}
                    stored_data = stored.json() if stored.headers.get("content-type", "").startswith("application/json") else {}
                    if kind in ("component", "view"):
                        body = {"js": str(stored_data.get("js") or ""), "css": str(stored_data.get("css") or "")}
                    else:
                        body = {"html": str(stored_data.get("html") or "")}
            except Exception as exc:
                return {"ok": False, "action": "validate", "kind": kind, "slug": slug, "error": str(exc)}
        try:
            async with _labs_client(timeout=10.0) as client:
                response = await client.post(f"{LABS_ORIGIN}/labs/studio/validate/{backend_kind}", json=body)
                data = response.json() if response.headers.get("content-type", "").startswith("application/json") else {}
                if response.status_code >= 400:
                    return {"ok": False, "action": "validate", "kind": kind, "error": data.get("detail") or f"HTTP {response.status_code}"}
                if data.get("ok"):
                    return {"ok": True, "action": "validate", "kind": kind, "valid": True,
                            "text": f"Sintaxis válida ({kind})."}
                loc = f"línea {data.get('line')}" + (f", columna {data.get('column')}" if data.get('column') else "") if data.get('line') else ""
                field = data.get("field") or "fuente"
                err = data.get("error") or "error de sintaxis"
                # OJO: sin `error` en la raíz. El wrapper de tools prioriza el
                # campo `error` sobre `text` cuando ambos existen, así que si
                # dejábamos error="Unexpected token" el mensaje legible
                # (que incluye la línea) se perdía. `detail` es informativo.
                return {"ok": True, "action": "validate", "kind": kind, "valid": False,
                        "detail": err, "errorKind": data.get("kind"), "line": data.get("line"),
                        "column": data.get("column"), "field": field,
                        "text": f"Sintaxis INVÁLIDA en {field}" + (f" · {loc}" if loc else "") + f" · {err}"}
        except Exception as exc:
            return {"ok": False, "action": "validate", "kind": kind, "error": str(exc)}

    if not slug:
        return {"ok": False, "error": "slug requerido"}

    # Versionado: history y revert. El backend usa 'prototype' para páginas;
    # traducimos el kind de la tool (page) al del API (prototype).
    if action in ("history", "revert"):
        backend_kind = "prototype" if kind == "page" else kind
        base = f"{LABS_ORIGIN}/labs/studio/artifacts/{backend_kind}/{slug}"
        try:
            async with _labs_client(timeout=10.0) as client:
                if action == "history":
                    response = await client.get(f"{base}/history")
                    if response.status_code >= 400:
                        return {"ok": False, "action": "history", "kind": kind, "slug": slug, "error": f"Labs respondió {response.status_code}"}
                    payload = response.json()
                    history = payload.get("history") or []
                    if not history:
                        return {"ok": True, "action": "history", "kind": kind, "slug": slug,
                                "history": [], "text": f'Componente "{slug}": sin versiones guardadas todavía.'}
                    lines = [f'Historial de {kind} "{slug}" · {len(history)} versiones:']
                    for item in history:
                        ts = int(item.get("ts") or 0)
                        from datetime import datetime, timezone
                        when = datetime.fromtimestamp(ts / 1000, tz=timezone.utc).strftime('%Y-%m-%d %H:%M:%S UTC') if ts else '?'
                        lines.append(f"  · {ts}  ({item.get('bytes', 0)} bytes · {when})")
                    return {"ok": True, "action": "history", "kind": kind, "slug": slug,
                            "history": history, "text": "\n".join(lines)}
                # revert
                ts = str(args.get("ts") or "").strip()
                if not ts:
                    return {"ok": False, "error": "revert requiere args.ts (timestamp de la versión a restaurar)"}
                response = await client.post(f"{base}/revert", json={"ts": ts})
                if response.status_code >= 400:
                    detail = ""
                    try: detail = (response.json() or {}).get("detail") or ""
                    except Exception: detail = response.text[:200]
                    return {"ok": False, "action": "revert", "kind": kind, "slug": slug, "error": f"Labs rechazó ({response.status_code}): {detail}"}
                data = response.json()
                # Difundir el cambio para que el Preview vivo y las demás
                # superficies reaccionen. Mismo canal que write/edit/delete.
                try:
                    await emitir(_uid(args, caller), "ui_studio_artifact_changed", {
                        "kind": kind,
                        "slug": slug,
                        "updatedAt": data.get("updatedAt"),
                        "deleted": False,
                        "source": "ui_studio_revert",
                    })
                except Exception:
                    pass
                return {"ok": True, "action": "revert", "kind": kind, "slug": slug, "result": data,
                        "text": f'Revertido {kind} "{slug}" a la versión {ts} · snapshot previo: {data.get("newSnapshot", {}).get("ts") if data.get("newSnapshot") else "n/d"}.'}
        except Exception as exc:
            return {"ok": False, "action": action, "kind": kind, "slug": slug, "error": str(exc)}

    # Promover: primera vez que un componente creado desde cero en el Studio
    # pasa a tener archivo real en ui/lab-components/deml/<slug>/. Sin esto,
    # 'write' sólo tocaba el JSON de Labs (user/labs/components/) y el único
    # camino al archivo real era el puente manual de "Abrir en VS Code".
    if action == "promote":
        if kind != "component":
            return {"ok": False, "error": "promote sólo aplica a kind='component'"}
        try:
            async with _labs_client(timeout=10.0) as client:
                response = await client.post(f"{LABS_ORIGIN}/labs/components/{slug}/promote")
                data = response.json() if response.headers.get("content-type", "").startswith("application/json") else {}
                if response.status_code >= 400:
                    detail = data.get("detail")
                    return {"ok": False, "action": "promote", "kind": kind, "slug": slug,
                            "error": detail if isinstance(detail, str) else str(detail or f"HTTP {response.status_code}")}
        except Exception as exc:
            return {"ok": False, "action": "promote", "kind": kind, "slug": slug, "error": str(exc)}
        if data.get("already"):
            return {"ok": True, "action": "promote", "kind": kind, "slug": slug, "already": True,
                    "dir": data.get("dir"), "text": f'"{slug}" ya estaba promovido en {data.get("dir")} · cada Guardar ya sincroniza ese archivo real.'}
        return {"ok": True, "action": "promote", "kind": kind, "slug": slug, "already": False,
                "dir": data.get("dir"), "text": f'"{slug}" promovido a {data.get("dir")} · de ahora en más, Guardar también escribe ese archivo real.'}

    field = str(args.get("field") or "").strip().lower()
    old_text = args.get("old_text")
    new_text = args.get("new_text")
    replace_all = bool(args.get("replace_all", False))

    if action == "preview":
        try:
            capture_args = {"kind": kind, "slug": slug}
            if args.get("preview_slot") in ("primary", "secondary"):
                capture_args["slot"] = args.get("preview_slot")
            captured = await view_invoke({
                "view": "ui-studio",
                "action": "capture_preview",
                "args": capture_args,
                "mount": False,
                "no_target": True,
            }, caller)
        except Exception as exc:
            return {
                "ok": False, "action": "preview", "kind": kind, "slug": slug,
                "error": str(exc), "reason": "preview_capture_failed",
            }

        payload = captured.get("result") if isinstance(captured, dict) else None
        data_url = payload.get("dataUrl") if isinstance(payload, dict) else None
        if not isinstance(captured, dict) or not captured.get("ok") or not data_url:
            return {
                "ok": False, "action": "preview", "kind": kind, "slug": slug,
                "error": (captured or {}).get("error") if isinstance(captured, dict) else "UI Studio no respondió",
                "reason": (captured or {}).get("reason") if isinstance(captured, dict) else "preview_capture_failed",
            }
        return {
            "ok": True, "action": "preview", "kind": kind, "slug": slug,
            "preview_live": True,
            "preview": payload.get("preview"),
            "is_image": True,
            "image": data_url,
            "text": f'Preview vivo capturado: {kind} "{slug}"',
        }

    if action not in ("read", "write", "edit", "delete"):
        return {"ok": False, "error": "action debe ser read, write, edit, delete, preview, control, status, history, revert, validate, promote o pizarron_to_component"}

    if kind in ("component", "view") and html is not None:
        return {"ok": False, "error": f"kind={kind} no acepta html; usa js/css"}
    if kind == "page" and (js is not None or css is not None):
        return {"ok": False, "error": "kind=page no acepta js/css; usa html"}

    path = f"/labs/{'views' if kind == 'view' else 'components'}/{slug}" if kind in ("component", "view") else f"/labs/prototypes/{slug}"

    async def request_json(client: httpx.AsyncClient, method: str, body: dict | None = None):
        response = await client.request(method, f"{LABS_ORIGIN}{path}", json=body)
        is_json = response.headers.get("content-type", "").startswith("application/json")
        data = response.json() if is_json else {"html": response.text}
        if response.status_code >= 400:
            detail = data.get("detail")
            # Los errores estructurados del backend (validación de sintaxis,
            # conflictos de revision) son dicts. Los formateamos para que el
            # mensaje incluya línea/columna exactas — sin esto, el modelo
            # recibe un `{'message': 'sintaxis inválida', 'line': 3, ...}`
            # como repr y tiene que parsearlo a mano.
            if isinstance(detail, dict):
                parts = [str(detail.get("message") or "error del backend")]
                if detail.get("field"):
                    parts.append(f"campo {detail['field']}")
                if detail.get("line"):
                    loc = f"línea {detail['line']}"
                    if detail.get("column"):
                        loc += f", columna {detail['column']}"
                    parts.append(loc)
                if detail.get("error"):
                    parts.append(f"detalle: {detail['error']}")
                raise RuntimeError(" · ".join(parts))
            raise RuntimeError(detail or f"Labs respondió {response.status_code}")
        return data

    try:
        async with _labs_client(timeout=15.0) as client:
            if action == "read":
                data = await request_json(client, "GET")

            elif action == "write":
                # Escritura parcial segura: los campos omitidos conservan su valor
                # actual. El contrato viejo enviaba css='' cuando sólo llegaba js
                # (y viceversa), destruyendo media definición del componente.
                current = None
                if kind in ("component", "view"):
                    try:
                        current = await request_json(client, "GET")
                    except RuntimeError as exc:
                        if "404" not in str(exc) and "no encontrado" not in str(exc):
                            raise
                        current = {}
                elif kind == "page" and html is None:
                    current = await request_json(client, "GET")

                if kind in ("component", "view"):
                    body = {
                        "js": str(js if js is not None else (current or {}).get("js") or ""),
                        "css": str(css if css is not None else (current or {}).get("css") or ""),
                        **{key: (current or {}).get(key) for key in ("componentMap", "layoutOverrides", "layoutMode", "layerOrder") if key in (current or {})},
                    }
                else:
                    body = {"html": str(html if html is not None else (current or {}).get("html") or "")}
                saved = await request_json(client, "POST", body)
                data = {**body, **saved}

            elif action == "delete":
                data = await request_json(client, "DELETE")

            else:  # edit
                allowed = {"component": {"js", "css"}, "view": {"js", "css"}, "page": {"html"}}[kind]
                if field not in allowed:
                    return {"ok": False, "error": f"field inválido para {kind}: usa {', '.join(sorted(allowed))}"}
                if old_text is None or new_text is None:
                    return {"ok": False, "error": "edit requiere old_text y new_text"}
                old_text = str(old_text)
                new_text = str(new_text)
                if not old_text:
                    return {"ok": False, "error": "old_text no puede estar vacío"}

                current = await request_json(client, "GET")
                source = str(current.get(field) or "")
                normalized = source.replace("\r\n", "\n")
                old_text = old_text.replace("\r\n", "\n")
                new_text = new_text.replace("\r\n", "\n")
                count = normalized.count(old_text)
                if count == 0:
                    return {"ok": False, "error": f"old_text no encontrado en {path} · {field}. Fuente actual (no aplicada automáticamente):\n{_source_context(source, old_text)}"}
                if count > 1 and not replace_all:
                    return {"ok": False, "error": f"old_text aparece {count} veces en {path} · {field}; usa un fragmento más específico o replace_all=true.\n{_source_context(source, old_text)}"}
                changed_line = normalized[:normalized.index(old_text)].count("\n") + 1
                updated = normalized.replace(old_text, new_text) if replace_all else normalized.replace(old_text, new_text, 1)
                if "\r\n" in source:
                    updated = updated.replace("\n", "\r\n")

                if kind in ("component", "view"):
                    body = {
                        "js": str(current.get("js") or ""), "css": str(current.get("css") or ""),
                        **{key: current.get(key) for key in ("componentMap", "layoutOverrides", "layoutMode", "layerOrder") if key in current},
                    }
                    body[field] = updated
                else:
                    body = {"html": updated}
                saved = await request_json(client, "POST", body)
                data = {**body, **saved, "replacements": count if replace_all else 1}
    except Exception as exc:
        # El RuntimeError ya trae el detalle útil (validación de sintaxis con
        # línea/columna, 404, conflicto de revisión). No le encimamos el
        # prefijo "Aurora Labs no disponible" que confunde con errores de red.
        return {"ok": False, "error": str(exc)}

    url = _preview_url(kind, slug)
    action_label = {"read": "Leído", "write": "Guardado", "edit": "Editado", "delete": "Eliminado"}[action]
    result = {
        "ok": True, "slug": slug, "kind": kind, "action": action, "url": url,
        "text": f'{action_label}: {kind} "{slug}" en {url}',
    }
    if action == "edit":
        result["text"] += f"\n{field} · resultado:\n{_source_context(str(data.get(field) or ''), line=changed_line)}"
    if action in ("write", "edit"):
        # Labs validates syntax before persisting; do not issue another HTTP call.
        result["validated"] = True
    if action in ("write", "edit") and kind == "component" and isinstance(data.get("realSync"), dict):
        real = data["realSync"]
        result["realSync"] = real
        result["text"] += f' · también sincronizado al archivo real en {real.get("dir")}'
    if action == "read":
        # Contenido COMPLETO por defecto: el modelo necesita ver todo el
        # archivo para poder editarlo con precisión (los `edit` exigen el
        # fragmento exacto). Truncar código es un bug de diseño, no una
        # optimización — si el modelo no ve una línea, no puede tocarla.
        # Para archivos gigantes (raro: suelen ser <50KB) se ofrece paginación
        # con `offset`/`limit` en args, y el text avisa que hay más.
        js_text = str(data.get("js") or "")
        css_text = str(data.get("css") or "")
        html_text = str(data.get("html") or "")
        # offset/limit opcionales para hojear archivos grandes sin traerlos
        # enteros. Con offset presente, sólo se devuelve el rango pedido.
        try:
            offset = max(0, int(args.get("offset") or 0))
        except (TypeError, ValueError):
            offset = 0
        try:
            limit = int(args.get("limit")) if args.get("limit") is not None else None
        except (TypeError, ValueError):
            limit = None
        paged = offset > 0 or limit is not None

        def _slice(text: str) -> str:
            if not paged:
                return text
            end = offset + limit if limit is not None else None
            return text[offset:end]

        sections = []
        for field, text in (("JS", js_text), ("CSS", css_text), ("HTML", html_text)):
            if not text:
                continue
            piece = _slice(text)
            header = f"--- {field} ({len(text)} chars"
            if paged:
                header += f" · rango {offset}..{offset + len(piece)}"
            header += ") ---"
            sections.append(f"{header}\n{piece}")
            if paged and limit is not None and offset + len(piece) < len(text):
                sections.append(f"… [{len(text) - (offset + len(piece))} chars más · usá offset={offset + len(piece)}]")
        if sections:
            result["text"] = f'{action_label}: {kind} "{slug}" en {url}\n\n' + "\n\n".join(sections)
    if "updatedAt" in data:
        result["updatedAt"] = data.get("updatedAt")
    if "replacements" in data:
        result["replacements"] = data.get("replacements")
    if action == "delete":
        result["deleted"] = bool(data.get("deleted", True))
    elif args.get("include_source"):
        for source_field in (("js", "css") if kind in ("component", "view") else ("html",)):
            source_value = str(data.get(source_field) or "")
            result[source_field] = _slice(source_value) if action == "read" else source_value

    if action in ("write", "edit", "delete"):
        result["triggered_tabs"] = await emitir(_uid(args, caller), "ui_studio_artifact_changed", {
            "kind": kind,
            "slug": slug,
            "updatedAt": data.get("updatedAt"),
            "deleted": action == "delete",
            "source": "ui_studio",
        })

    if action == "delete" or not args.get("preview"):
        return result

    try:
        if action in ("write", "edit"):
            synced = await view_invoke({
                "view": "ui-studio",
                "action": "sync_preview",
                "args": {"kind": kind, "slug": slug, "updatedAt": data.get("updatedAt")},
                "mount": False,
                "no_target": True,
            }, caller)
            if not isinstance(synced, dict) or not synced.get("ok"):
                result["preview_error"] = (synced or {}).get("error") if isinstance(synced, dict) else "UI Studio no pudo sincronizar el Preview vivo"
                return result

        capture_args = {"kind": kind, "slug": slug}
        if args.get("preview_slot") in ("primary", "secondary"):
            capture_args["slot"] = args.get("preview_slot")
        captured = await view_invoke({
            "view": "ui-studio",
            "action": "capture_preview",
            "args": capture_args,
            # preview=true es estrictamente una captura de la vista YA visible:
            # nunca debe montar Labs ni cambiar la navegación del usuario.
            "mount": False,
            "no_target": True,
        }, caller)
        payload = captured.get("result") if isinstance(captured, dict) else None
        data_url = payload.get("dataUrl") if isinstance(payload, dict) else None
        if not captured.get("ok") or not data_url:
            result["preview_error"] = captured.get("error") or "UI Studio no devolvió un Preview vivo capturable"
            return result
        result["preview_live"] = True
        result["preview"] = payload.get("preview")
        result["is_image"] = True
        result["image"] = data_url
    except Exception as exc:
        result["preview_error"] = str(exc)
    return result


register(ToolContract(
    name="ui_studio",
    description=(
        "Reads, writes, deletes or surgically edits Aurora UI Studio artifacts, captures "
        "the visible Live Preview directly with action=preview, and can control "
        "the open Studio itself. For UI Studio/Constructor/Live Code/Pizarrón operations this semantic tool is the primary path; browser/debug automation is only a diagnostic fallback when repairing the tool itself. action=control changes layout, active "
        "pane and semantically controls Live Code, Constructor and Pizarrón without browser clicks; action=status "
        "returns the mounted Studio state. For control/status, image=true waits for the visible Studio to render and returns the same result plus a capture of the whole UI Studio surface. action=edit works like Pi edit with "
        "field + old_text/new_text. Partial writes preserve omitted fields. "
        "action=preview captures only the matching visible Live Preview and fails "
        "explicitly when it is not visible. action=delete removes the artifact from Labs and reports deleted=true. For read/write/edit, preview=true "
        "captures only the matching visible "
        "Live Preview from the UI Studio tab that is already open; it never opens "
        "or navigates another tab. If that artifact is not visible in UI Studio, "
        "the tool returns preview_error instead of creating a separate renderer."
    ),
    input_schema=schema({
        "kind": {"type": "string", "enum": ["component", "view", "page"], "description": "Para artefactos: component = bloque Preact/HTM; view = vista Aurora completa Preact/HTM; page = HTML autosuficiente."},
        "slug": {"type": "string", "description": "Para artefactos: identificador estable en minúsculas y guiones."},
        "action": {"type": "string", "enum": ["read", "write", "edit", "delete", "preview", "control", "status", "history", "revert", "validate", "promote", "pizarron_to_component"], "description": "preview captura el Preview vivo; control maneja la UI abierta; status lee su estado; read/write/edit/delete operan artefactos; history lista versiones guardadas; revert restaura una versión anterior (y crea un snapshot del estado actual antes de pisarlo, así el revert es reversible); validate chequea sintaxis sin guardar y devuelve línea/columna del error; promote (sólo kind=component) crea el archivo real en ui/lab-components/deml/<slug>/ la primera vez -- de ahí en más, todo write/edit también escribe ese archivo real, no sólo el JSON de Labs; pizarron_to_component convierte el dibujo del Pizarrón en un componente."},
        "ts": {"type": ["string", "integer"], "description": "action=revert: timestamp (ms) de la versión a restaurar, como lo devuelve action=history."},
        "epsilon": {"type": "number", "default": 1.5, "description": "pizarron_to_component: tolerancia RDP para simplificar los trazos. Valores más altos = menos puntos, formas más rectas."},
        "view_box": {"type": "number", "default": 100, "description": "pizarron_to_component: lado del viewBox cuadrado de salida (default 100)."},
        "layout": {"type": "string", "enum": ["single", "split"], "description": "action=control: Vista única o dividida."},
        "pane": {"type": "string", "enum": ["left", "right"], "description": "action=control: panel objetivo/activo."},
        "tool": {"type": "string", "enum": ["constructor", "live-code", "pizarron"], "description": "action=control: herramienta del panel objetivo."},
        "left_tool": {"type": "string", "enum": ["constructor", "live-code", "pizarron"], "description": "action=control: herramienta del panel A."},
        "right_tool": {"type": "string", "enum": ["constructor", "live-code", "pizarron"], "description": "action=control: herramienta del panel B."},
        "session": {"type": "string", "description": "action=control: sesión del panel objetivo."},
        "left_session": {"type": "string", "description": "action=control: sesión del panel A."},
        "right_session": {"type": "string", "description": "action=control: sesión del panel B."},
        "new_session": {"type": "boolean", "default": False, "description": "action=control: equivalente semántico a Nueva sesión en el panel objetivo."},
        "live": {"type": "object", "properties": {
            "kind": {"type": "string", "enum": ["component", "view", "page"]},
            "view": {"type": "string", "enum": ["editor", "code", "split", "toggle"]},
            "toggle_pane": {"type": "string", "enum": ["code", "preview"]},
            "editor_tab": {"type": "string", "enum": ["js", "css"]},
            "viewport": {"type": "string", "enum": ["responsive", "mobile", "tablet", "laptop", "desktop", "fullhd", "100%", "375px", "768px", "1366px", "1440px", "1920px"]},
            "preview_mode": {"type": "string", "enum": ["single", "dual"], "description": "Una vista de Preview o comparación simultánea de dos viewports."},
            "secondary_viewport": {"type": "string", "enum": ["responsive", "mobile", "tablet", "laptop", "desktop", "fullhd", "100%", "375px", "768px", "1366px", "1440px", "1920px"], "description": "Viewport secundario cuando preview_mode=dual."},
            "slug": {"type": "string"},
            "template": {"type": "string", "description": "ID descubierto de una vista o superficie Aurora (por ejemplo notifications o aurora-labs); se importa con action=import_template."},
            "split_ratio": {"type": "number", "minimum": 20, "maximum": 80, "description": "Porcentaje del espacio Split asignado al editor. La UI usa el resto para Preview."},
            "action": {"type": "string", "enum": ["save", "copy_link", "open_page", "import_template"], "description": "Acción semántica equivalente a los controles visibles de Código en vivo. import_template monta entrypoints reales con fixtures aislados, sin leer datos reales."}
        }, "additionalProperties": False, "description": "action=control: controla Código en vivo sin clicks: artefacto, vista, viewport, pestaña de editor y acciones visibles."},
        "constructor": {"type": "object", "properties": {
            "action": {"type": "string", "enum": ["scan", "undo", "redo", "clear", "copy_code", "copy_selected", "paste", "duplicate_selected", "remove_selected", "deselect", "reset_view"]},
            "query": {"type": "string", "description": "Filtro del catálogo escaneado."},
            "code_open": {"type": "boolean"},
            "sidebar": {"type": "string", "enum": ["components", "layers"], "description": "Vista de la columna izquierda: catálogo de Componentes o Capas del lienzo."},
            "layer_order": {"type": "string", "enum": ["front", "forward", "backward", "back"], "description": "Mueve la capa seleccionada al frente, un paso adelante, un paso atrás o al fondo."},
            "snap": {"type": "boolean", "description": "Activa/desactiva el Snap del Constructor: alineación con otros objetos/marcos y, si no hay guía cercana, con el grid."},
            "selected_key": {"type": ["string", "null"], "description": "Key de bloque; null deselecciona."},
            "zoom": {"type": "string", "enum": ["in", "out", "reset"]},
            "frame": {"type": "string", "description": "Preset: mobile/tablet/laptop/desktop/fullhd o label visible."},
            "insert": {"type": "object", "properties": {
                "kind": {"type": "string", "enum": ["component", "scanned"]},
                "id": {"type": "string"}, "name": {"type": "string"}, "file": {"type": "string"},
                "x": {"type": "number"}, "y": {"type": "number"}
            }, "additionalProperties": False},
            "nudge": {"type": "object", "properties": {"dx": {"type": "number"}, "dy": {"type": "number"}}, "additionalProperties": False},
            "patch_selected": {"type": "object", "properties": {
                "x": {"type": "number"}, "y": {"type": "number"},
                "w": {"type": ["number", "null"], "minimum": 60}, "h": {"type": ["number", "null"], "minimum": 60},
                "props": {"type": "object", "description": "Props visuales del bloque curado, por ejemplo text, variant, size, active, disabled, title, body, placeholder, role, etc."}
            }, "additionalProperties": False, "description": "Equivalente semántico del Inspector: actualiza posición, tamaño del bloque/marco o props. w/h=null devuelve componentes a tamaño automático."}
        }, "additionalProperties": False, "description": "action=control: controla Constructor semánticamente: catálogo/Capas, selección, historial undo/redo, orden de capas, Inspector/props, bloques, marcos, snap, zoom y código."},
        "pizarron": {"type": "object", "properties": {
            "tool": {"type": "string", "enum": ["select", "pencil", "marker", "eraser", "line", "arrow", "rect", "ellipse", "text"]},
            "color": {"type": "string"},
            "width": {"type": "number", "minimum": 1, "maximum": 48},
            "opacity": {"type": "number", "minimum": 8, "maximum": 100},
            "grid": {"type": "boolean"}, "snap": {"type": "boolean"},
            "pages_open": {"type": "boolean"}, "help_open": {"type": "boolean"},
            "action": {"type": "string", "enum": ["undo", "redo", "delete_selected", "duplicate_selected", "deselect", "add_page", "reset_view", "export_json", "export_png", "export_svg"]},
            "zoom": {"type": "string", "enum": ["in", "out", "reset"]},
            "frame": {"type": "string", "description": "Preset: mobile/tablet/laptop/desktop/fullhd o label visible."},
            "page": {"type": "integer", "minimum": 0},
            "page_action": {"type": "string", "enum": ["goto", "duplicate", "delete", "up", "down"]},
            "nudge": {"type": "object", "properties": {"dx": {"type": "number"}, "dy": {"type": "number"}}, "additionalProperties": False},
            "import_json": {"type": "string", "description": "Contenido JSON de Pizarrón para importar sin diálogo de archivo."}
        }, "additionalProperties": False, "description": "action=control: controla Pizarrón y devuelve exportaciones como contenido estructurado, sin clicks ni descargas obligatorias."},
        "field": {"type": "string", "enum": ["js", "css", "html"], "description": "action=edit: campo a editar."},
        "old_text": {"type": "string", "description": "action=edit: texto exacto que debe existir."},
        "new_text": {"type": "string", "description": "action=edit: reemplazo exacto."},
        "replace_all": {"type": "boolean", "default": False, "description": "Permite reemplazar todas las coincidencias de old_text."},
        "js": {"type": "string", "description": "kind=component o view/action=write: JS/HTM. Si se omite, conserva el JS existente."},
        "css": {"type": "string", "description": "kind=component o view/action=write: CSS. Si se omite, conserva el CSS existente."},
        "html": {"type": "string", "description": "kind=page/action=write: documento HTML completo."},
        "preview": {"type": "boolean", "default": False, "description": "Para read/write/edit: captura únicamente el Preview vivo visible del artefacto en la pestaña de UI Studio que ya está abierta. Nunca abre ni navega otra pestaña. Si ese kind/slug no está visible, devuelve preview_error."},
        "include_source": {"type": "boolean", "default": False, "description": "Incluye campos js/css/html además del texto (respeta offset/limit al leer). En status/control agrega código del artefacto activo; por defecto sólo devuelve estado compacto."},
        "preview_slot": {"type": "string", "enum": ["primary", "secondary"], "description": "action=preview o preview=true: elige qué vista capturar cuando Código en vivo está en modo dual. Por defecto usa primary."},
        "image": {"type": "boolean", "default": False, "description": "Para control/status: false/omitido devuelve sólo estado post-render; true devuelve ese mismo estado y además captura la superficie completa visible de UI Studio en la misma llamada."},
    }, []),
    handler=ui_studio,
    scopes=["web:read"],
    tags=["ui", "labs", "styles", "mcp"],
    timeout=60,
))
