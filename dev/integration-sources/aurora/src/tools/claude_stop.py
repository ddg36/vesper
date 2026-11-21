"""Tool para detectar y hacer click en el botón Stop de Claude Code."""

import asyncio
import logging
import websockets
import json

from .contract import ToolContract, schema
from .registry import register

log = logging.getLogger("aurora.tools.claude_stop")

# CDP endpoint
CDP_URL = "http://localhost:9222/json/list"


async def _get_cdp_page_id() -> str | None:
    """Obtiene el page ID de la tab activa de Claude Code."""
    try:
        import urllib.request
        with urllib.request.urlopen(CDP_URL, timeout=5) as response:
            tabs = json.loads(response.read().decode())
        
        for tab in tabs:
            if "claude.ai/code/" in tab.get("url", ""):
                return tab.get("id")
    except Exception as exc:
        log.warning("No se pudo obtener CDP page: %s", exc)
    return None


async def _cdp_evaluate(page_id: str, expression: str) -> dict:
    """Ejecuta JavaScript en la página vía CDP."""
    try:
        ws = await websockets.connect(f"ws://localhost:9222/devtools/page/{page_id}")
        await ws.send(json.dumps({"id": 1, "method": "Page.enable"}))
        await ws.recv()
        
        result = await ws.send(json.dumps({
            "id": 2,
            "method": "Runtime.evaluate",
            "params": {"expression": expression}
        }))
        
        response = await ws.recv()
        data = json.loads(response)
        
        # Extraer el valor correctamente
        value = None
        if 'result' in data and data.get('result'):
            result_obj = data['result'].get('result')
            if result_obj and isinstance(result_obj, dict):
                value = result_obj.get('value')
        
        return {"found": True, "value": value, "raw": str(data)[:500]}
    except Exception as exc:
        return {"found": False, "error": str(exc)}


async def find_and_click_stop(args: dict, caller: dict) -> dict:
    """Detecta y hace click en el botón Stop de Claude Code.
    
    Args:
        args: Sin argumentos requeridos
    
    Returns:
        Dict con resultado de la operación
    """
    page_id = await _get_cdp_page_id()
    
    if not page_id:
        return {
            "ok": False,
            "error": "No se encontró tab de Claude Code",
            "cdp_url": CDP_URL
        }
    
    # Buscar botón stop
    result = await _cdp_evaluate(page_id, """
    () => {
        const btn = document.querySelector('button[aria-label="Stop"]');
        if (!btn) return { found: false };
        return {
            found: true,
            text: btn.textContent?.trim() || '',
            visible: btn.offsetParent !== null,
            ariaHidden: btn.getAttribute('aria-hidden')
        };
    }
    """)
    
    if not result.get("found"):
        return {
            "ok": True,
            "stop_found": False,
            "message": "Botón Stop no encontrado (Claude Code no está generando)"
        }
    
    # Hacer click en el botón
    click_result = await _cdp_evaluate(page_id, """
    () => {
        const btn = document.querySelector('button[aria-label="Stop"]');
        if (!btn) return { clicked: false, error: 'button not found' };
        btn.click();
        return { clicked: true, text: btn.textContent?.trim() || '' };
    }
    """)
    
    return {
        "ok": True,
        "stop_found": True,
        "stop_clicked": click_result.get("clicked", False),
        "stop_text": click_result.get("value", {}).get("text", ""),
        "visible": result.get("value", {}).get("visible", False)
    }


# Registrar la tool
register(ToolContract(
    name="aurora.claude.stop",
    description="Detecta y hace click en el botón Stop de Claude Code para detener la generación actual.",
    input_schema=schema({}, []),
    handler=find_and_click_stop,
    scopes=["browser:control"],
    tags=["claude", "stop", "browser"],
    risk="low",
))
