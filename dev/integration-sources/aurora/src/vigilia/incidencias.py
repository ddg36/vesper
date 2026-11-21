"""Bitácora en disco de solicitudes de tool que no se pudieron ejecutar.

Existe porque los fallos del parser sólo se veían si el usuario pegaba el error
en el chat: la bitácora del content script muere en localStorage, 400 entradas,
por pestaña, y nadie puede preguntarle nada. Con esto queda un JSONL por día
que responde "¿qué está fallando y con qué proveedor?" sin depender de que
alguien lo note en vivo.

JSONL y no la DB a propósito: es append puro, se lee con cualquier cosa y no
necesita migración. Si algún día hay que graficarlo, se importa.
"""

from __future__ import annotations

import asyncio
import json
import time

from user_paths import USER_LOG_DIR

# El usuario pidió user/logs/aurora/tools. USER_LOG_DIR ya es user/logs y
# ya lo crea logging_config.
DIR_INCIDENCIAS = USER_LOG_DIR / "aurora" / "tools"

# Un turno con un JSON roto puede traer el archivo entero adentro; no queremos
# un log de 800KB por línea. Alcanza con el principio para reconocer el patrón.
CORTE_TEXTO = 2000
MAX_BYTES_ARCHIVO = 5 * 1024 * 1024

_lock = asyncio.Lock()


def _acotar(valor, limite: int = CORTE_TEXTO) -> str:
    texto = "" if valor is None else str(valor)
    if len(texto) <= limite:
        return texto
    return f"{texto[:limite]}…(+{len(texto) - limite})"


def _archivo_de_hoy():
    return DIR_INCIDENCIAS / f"{time.strftime('%Y-%m-%d')}.jsonl"


def normalizar(datos: dict) -> dict:
    """Deja sólo lo que sirve para reconocer un patrón, ya acotado."""
    datos = datos if isinstance(datos, dict) else {}
    entrada = {
        "ts": time.strftime("%Y-%m-%dT%H:%M:%S"),
        # 'clase' agrupa: json_invalido | sin_tool | reparado | ejecucion_fallo
        "clase": _acotar(datos.get("clase") or "desconocida", 40),
        "proveedor": _acotar(datos.get("proveedor"), 40),
        "tool": _acotar(datos.get("tool"), 60),
        # lo que Aurora le contestó al modelo: la mitad que faltaba para
        # entender por qué reintenta mal
        "respuesta": _acotar(datos.get("respuesta")),
        # el fragmento que no se pudo interpretar
        "bruto": _acotar(datos.get("bruto")),
    }
    for opcional in ("conversacion", "turno", "reparado"):
        valor = datos.get(opcional)
        if valor:
            entrada[opcional] = _acotar(valor, 200)
    return entrada


async def registrar(datos: dict) -> dict:
    """Nunca levanta: un fallo al anotar no puede romper el ciclo de tools."""
    try:
        entrada = normalizar(datos)
        async with _lock:
            DIR_INCIDENCIAS.mkdir(parents=True, exist_ok=True)
            archivo = _archivo_de_hoy()
            # Rotación mínima: si el día explotó, se sigue en un sufijo.
            if archivo.exists() and archivo.stat().st_size > MAX_BYTES_ARCHIVO:
                archivo = archivo.with_suffix(f".{int(time.time())}.jsonl")
            with archivo.open("a", encoding="utf-8") as fh:
                fh.write(json.dumps(entrada, ensure_ascii=False) + "\n")
        return {"ok": True}
    except Exception as exc:  # noqa: BLE001 - registrar jamás debe propagar
        return {"ok": False, "error": str(exc)}


def resumen(dias: int = 7, limite: int = 20) -> dict:
    """Cuenta por clase/tool/proveedor. Es la pregunta que uno hace de verdad:
    '¿qué está fallando más?', no 'dame todas las líneas'."""
    from collections import Counter

    por_clase: Counter = Counter()
    por_tool: Counter = Counter()
    por_proveedor: Counter = Counter()
    ultimas: list[dict] = []
    total = 0
    try:
        archivos = sorted(DIR_INCIDENCIAS.glob("*.jsonl"))[-max(1, dias):]
    except Exception:
        return {"ok": True, "total": 0, "clases": {}, "tools": {}, "proveedores": {}, "ultimas": []}

    for archivo in archivos:
        try:
            for linea in archivo.read_text(encoding="utf-8").splitlines():
                if not linea.strip():
                    continue
                try:
                    dato = json.loads(linea)
                except Exception:
                    continue
                total += 1
                por_clase[dato.get("clase") or "?"] += 1
                if dato.get("tool"):
                    por_tool[dato["tool"]] += 1
                if dato.get("proveedor"):
                    por_proveedor[dato["proveedor"]] += 1
                ultimas.append(dato)
        except Exception:
            continue

    return {
        "ok": True,
        "total": total,
        "clases": dict(por_clase.most_common()),
        "tools": dict(por_tool.most_common(limite)),
        "proveedores": dict(por_proveedor.most_common(limite)),
        "ultimas": ultimas[-limite:],
    }
