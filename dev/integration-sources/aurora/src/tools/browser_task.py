
import asyncio
import base64
import json
import logging
import time
import uuid

from litestar import get, post
from litestar.connection import Request
from litestar.response import Response

from browser.cdp_gateway import gateway
from db.connection import get_db
from eventos_ws import emitir

from .contract import ToolContract, schema
from .registry import register

_ACTIVOS: dict[int, object] = {}
_CAPTURAS: dict[int, str] = {}
_CONTADOR: dict[int, int] = {}
_TASKS: dict[str, dict] = {}
_TASK_TTL = 30 * 60
log = logging.getLogger("aurora.browser_task")


def _prune_tasks() -> None:
    cutoff = time.monotonic() - _TASK_TTL
    for task_id in [key for key, value in _TASKS.items() if value["updated"] < cutoff]:
        _TASKS.pop(task_id, None)


def _task_for(task_id: str, caller: dict, *, allow_inactive: bool = False) -> dict:
    _prune_tasks()
    task = _TASKS.get(str(task_id or ""))
    if not task or task["uid"] != caller.get("usuario_id"):
        raise ValueError("browser task inexistente, vencido o perteneciente a otro usuario")
    if task["status"] != "active" and not allow_inactive:
        raise ValueError(f"browser task no está activo: {task['status']}")
    task["updated"] = time.monotonic()
    return task


def _task_snapshot(task: dict) -> dict:
    return {
        key: task.get(key) for key in (
            "id", "objective", "max_steps", "steps", "status", "target_id",
            "target_title", "target_url", "events", "started_at",
            "nav_session_id",
        )
    }


async def _task_event(task: dict, tipo: str, **data) -> None:
    event = {"tipo": tipo, "task_id": task["id"], "ts": int(time.time() * 1000), **data}
    task.setdefault("events", []).append(event)
    task["events"] = task["events"][-50:]
    task["updated"] = time.monotonic()
    if task.get("uid") is not None:
        await emitir(task["uid"], "browser", event)
    nav_session_id = task.get("nav_session_id")
    if task.get("uid") is None or nav_session_id is None:
        return
    try:
        db = await get_db()
        message = str(data.get("mensaje") or data.get("objetivo") or tipo)
        url = data.get("target_url") or data.get("url") or task.get("target_url") or None
        await db.execute(
            "INSERT INTO nav_log (usuario_id, nav_sesion_id, tipo, mensaje, url) VALUES (?,?,?,?,?)",
            (task["uid"], nav_session_id, str(data.get("action") or tipo), message, url),
        )
        terminal = tipo == "done" or data.get("status") in {"aborted", "exhausted"}
        if terminal:
            await db.execute(
                "UPDATE nav_sesiones SET resultado=?, fin=unixepoch() WHERE id=? AND usuario_id=?",
                (str(data.get("status") or tipo), nav_session_id, task["uid"]),
            )
        await db.commit()
    except Exception as exc:  # La telemetría nunca debe romper la navegación.
        log.warning("no se pudo persistir evento de browser task: %s", exc)


async def _capture_task(task: dict, target_id: str) -> str:
    shot = await gateway.call(
        "Page.captureScreenshot", {"format": "png", "fromSurface": True},
        target_id=target_id,
    )
    encoded = str(shot.get("data") or "")
    if not encoded:
        raise RuntimeError("screenshot vacío")
    uid = task.get("uid")
    if uid is None:
        return encoded
    _CAPTURAS[uid] = encoded
    _CONTADOR[uid] = _CONTADOR.get(uid, 0) + 1
    await _task_event(
        task, "captura", n=_CONTADOR[uid], action="screenshot",
        status="ok", step=task["steps"], mensaje="Captura actualizada",
    )
    if task.get("nav_session_id") is not None:
        try:
            db = await get_db()
            await db.execute(
                """INSERT INTO nav_capturas
                   (usuario_id, nav_sesion_id, titulo, url, rect_json, imagen)
                   VALUES (?,?,?,?,?,?)""",
                (
                    uid, task["nav_session_id"], task.get("target_title") or "Captura CDP",
                    task.get("target_url") or "", json.dumps({"target_id": target_id}),
                    base64.b64decode(encoded),
                ),
            )
            await db.commit()
        except Exception as exc:
            log.warning("no se pudo persistir evidencia de browser task: %s", exc)
    return encoded


def _public_target(item: dict) -> dict:
    return {key: item.get(key) for key in ("targetId", "type", "title", "url", "attached")}


async def browser_task(args: dict, caller: dict) -> dict:
    objetivo = str(args.get("objective") or "").strip()
    if not objetivo:
        return {"ok": False, "error": "Falta 'objective': qué debe hacer el agente en el browser."}
    max_steps = min(int(args.get("max_steps") or 30), 100)
    uid = caller.get("usuario_id")
    try:
        targets = [_public_target(item) for item in await gateway.targets()
                   if item.get("type") in {"page", "webview"}]
    except Exception as exc:
        return {"ok": False, "error": f"CDP gateway no disponible: {exc}"}
    task_id = "bt_" + uuid.uuid4().hex
    nav_session_id = None
    if uid is not None:
        try:
            db = await get_db()
            cur = await db.execute(
                "INSERT INTO nav_sesiones (usuario_id, objetivo) VALUES (?,?)",
                (uid, objetivo),
            )
            await db.commit()
            nav_session_id = cur.lastrowid
        except Exception as exc:
            log.warning("no se pudo crear historial de browser task: %s", exc)
    task = {
        "id": task_id, "uid": uid, "objective": objetivo, "max_steps": max_steps,
        "steps": 0, "status": "active", "updated": time.monotonic(),
        "started_at": int(time.time() * 1000), "events": [],
        "target_id": None, "target_title": "", "target_url": "",
        "nav_session_id": nav_session_id,
    }
    _TASKS[task_id] = task
    if uid is not None:
        _ACTIVOS[uid] = task
    await _task_event(task, "task", objetivo=objetivo, status="active", max_steps=max_steps)
    resultado = (
        f"Browser task CDP iniciado: {task_id}\nObjetivo: {objetivo}\n"
        f"Targets disponibles: {json.dumps(targets, ensure_ascii=False)}\n\n"
        "Continúa AHORA usando aurora_call con tool=browser_task_step. "
        "Primero action=read sobre el target correcto; después usa navigate/click/type/key/read "
        "hasta verificar el objetivo y termina con action=finish. No vuelvas a llamar browser_task."
    )
    return {"ok": True, "resultado": resultado, "data": {
        "task_id": task_id, "nav_session_id": nav_session_id, "targets": targets,
    }}


async def browser_task_step(args: dict, caller: dict) -> dict:
    action = str(args.get("action") or "read").lower()
    try:
        task = _task_for(
            str(args.get("task_id") or ""), caller,
            allow_inactive=action == "finish",
        )
    except ValueError as exc:
        return {"ok": False, "error": str(exc)}
    if action == "finish":
        if task.get("target_id"):
            try:
                await _capture_task(task, task["target_id"])
            except Exception as exc:
                # La evidencia es importante, pero una página que se cerró al
                # final no debe impedir terminar limpiamente la tarea.
                log.warning("captura final de browser task falló: %s", exc)
        task["status"] = "finished"
        uid = task.get("uid")
        await _task_event(task, "done", status="finished", mensaje="Objetivo finalizado por el agente")
        if uid is not None:
            _ACTIVOS.pop(uid, None)
        return {"ok": True, "data": {"task_id": task["id"], "status": "finished"}, "text": "Browser task finalizado."}
    if action == "targets":
        targets = [_public_target(item) for item in await gateway.targets()
                   if item.get("type") in {"page", "webview"}]
        await _task_event(task, "step", action=action, status="ok", mensaje=f"{len(targets)} pestañas disponibles")
        return {"ok": True, "data": {"targets": targets}, "text": json.dumps(targets, ensure_ascii=False)}
    if task["steps"] >= task["max_steps"]:
        task["status"] = "exhausted"
        await _task_event(task, "error", action=action, status="exhausted", mensaje="La tarea agotó max_steps")
        return {"ok": False, "error": "browser task agotó max_steps",
                "data": {"task_id": task["id"], "steps": task["steps"]}}
    target_id = str(args.get("target_id") or "")
    if not target_id:
        return {"ok": False, "error": f"target_id es obligatorio para action={action}"}
    task["steps"] += 1
    task["target_id"] = target_id
    await _task_event(
        task, "step", action=action, status="running", target_id=target_id,
        step=task["steps"], mensaje=f"{action} en pestaña {target_id[:8]}",
    )
    try:
        if action == "navigate":
            url = str(args.get("url") or "")
            if not url.startswith(("http://", "https://")):
                raise ValueError("url debe ser http(s)")
            result = await gateway.call("Page.navigate", {"url": url}, target_id=target_id)
            deadline = time.monotonic() + 15
            while time.monotonic() < deadline:
                state = await gateway.call("Runtime.evaluate", {
                    "expression": "document.readyState", "returnByValue": True,
                }, target_id=target_id)
                if (state.get("result") or {}).get("value") in {"interactive", "complete"}:
                    break
                await asyncio.sleep(0.15)
            await asyncio.sleep(0.25)
            data = {"navigation": result, "url": url}
            task["target_url"] = url
        elif action == "read":
            expression = r"""(() => {
              const visible = el => { const r=el.getBoundingClientRect(),s=getComputedStyle(el); return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'; };
              let n=0; const items=[];
              for (const el of document.querySelectorAll('a[href],button,input,textarea,select,[role="button"],[contenteditable="true"]')) {
                if (!visible(el) || items.length>=300) continue;
                let ref=el.getAttribute('data-aurora-cdp-ref');
                if (!ref) { ref='a'+(++n)+'-'+Math.random().toString(36).slice(2,7); el.setAttribute('data-aurora-cdp-ref',ref); }
                const r=el.getBoundingClientRect();
                items.push({ref,tag:el.tagName.toLowerCase(),text:(el.innerText||el.value||'').trim().slice(0,240),aria:el.getAttribute('aria-label')||'',placeholder:el.getAttribute('placeholder')||'',href:el.href||'',disabled:Boolean(el.disabled),rect:{x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}});
              }
              return {title:document.title,url:location.href,text:(document.querySelector('main,article,[role="main"]')?.innerText||document.body?.innerText||'').slice(0,30000),interactive:items,viewport:{width:innerWidth,height:innerHeight,scrollX,scrollY}};
            })()"""
            result = await gateway.call("Runtime.evaluate", {"expression": expression, "returnByValue": True}, target_id=target_id)
            data = (result.get("result") or {}).get("value") or {}
            task["target_title"] = str(data.get("title") or "")
            task["target_url"] = str(data.get("url") or "")
        elif action in {"click", "type"}:
            ref = json.dumps(str(args.get("ref") or ""))
            expression = f"""(() => {{ const el=document.querySelector('[data-aurora-cdp-ref="'+CSS.escape({ref})+'"]'); if(!el)return null; el.scrollIntoView({{block:'center',inline:'center'}}); const r=el.getBoundingClientRect(); el.focus(); return {{x:r.left+r.width/2,y:r.top+r.height/2}}; }})()"""
            located = await gateway.call("Runtime.evaluate", {"expression": expression, "returnByValue": True}, target_id=target_id)
            point = (located.get("result") or {}).get("value")
            if not point:
                raise ValueError("ref no existe; ejecuta read otra vez")
            await gateway.call("Runtime.evaluate", {"expression": f"""(() => {{
              const el=document.querySelector('[data-aurora-cdp-ref="'+CSS.escape({ref})+'"]');
              if(!el)return false;
              const oldOutline=el.style.getPropertyValue('outline');
              const oldOutlinePriority=el.style.getPropertyPriority('outline');
              const oldOffset=el.style.getPropertyValue('outline-offset');
              el.setAttribute('data-aurora-agent-highlight','true');
              el.style.setProperty('outline','3px solid #8b5cf6','important');
              el.style.setProperty('outline-offset','3px','important');
              setTimeout(()=>{{
                el.removeAttribute('data-aurora-agent-highlight');
                if(oldOutline)el.style.setProperty('outline',oldOutline,oldOutlinePriority); else el.style.removeProperty('outline');
                if(oldOffset)el.style.setProperty('outline-offset',oldOffset); else el.style.removeProperty('outline-offset');
              }},3000);
              return true;
            }})()""", "returnByValue": True}, target_id=target_id)
            if action == "click":
                for kind in ("mousePressed", "mouseReleased"):
                    await gateway.call("Input.dispatchMouseEvent", {"type": kind, "x": point["x"], "y": point["y"], "button": "left", "clickCount": 1}, target_id=target_id)
                # Da tiempo a que los handlers de la UI apliquen su primer
                # render. La verificación sigue siendo un `read` explícito.
                await asyncio.sleep(0.2)
                data = {"clicked": args.get("ref"), "point": point}
            else:
                if args.get("clear", True):
                    # Usar el setter nativo mantiene sincronizados los inputs
                    # controlados de React/Preact; asignar `el.value` a secas
                    # puede ser ignorado por su value tracker.
                    await gateway.call("Runtime.evaluate", {"expression": f"""(() => {{
                      const el=document.querySelector('[data-aurora-cdp-ref="'+CSS.escape({ref})+'"]');
                      if(!el)return false;
                      const proto=el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
                      const setter=Object.getOwnPropertyDescriptor(proto,'value')?.set;
                      if(setter)setter.call(el,''); else el.value='';
                      el.dispatchEvent(new InputEvent('input',{{bubbles:true,inputType:'deleteContentBackward',data:null}}));
                      el.dispatchEvent(new Event('change',{{bubbles:true}}));
                      return true;
                    }})()"""}, target_id=target_id)
                await gateway.call("Input.insertText", {"text": str(args.get("text") or "")}, target_id=target_id)
                data = {"typed": True, "ref": args.get("ref")}
        elif action == "key":
            key = str(args.get("key") or "")
            if not key:
                raise ValueError("key vacío")
            key_data = {
                "Enter": {"code": "Enter", "windowsVirtualKeyCode": 13},
                "Tab": {"code": "Tab", "windowsVirtualKeyCode": 9},
                "Escape": {"code": "Escape", "windowsVirtualKeyCode": 27},
                "Backspace": {"code": "Backspace", "windowsVirtualKeyCode": 8},
                "ArrowUp": {"code": "ArrowUp", "windowsVirtualKeyCode": 38},
                "ArrowDown": {"code": "ArrowDown", "windowsVirtualKeyCode": 40},
                "ArrowLeft": {"code": "ArrowLeft", "windowsVirtualKeyCode": 37},
                "ArrowRight": {"code": "ArrowRight", "windowsVirtualKeyCode": 39},
            }.get(key, {"code": args.get("code") or key})
            payload = {"key": key, **key_data}
            await gateway.call("Input.dispatchKeyEvent", {"type": "keyDown", **payload}, target_id=target_id)
            await gateway.call("Input.dispatchKeyEvent", {"type": "keyUp", **payload}, target_id=target_id)
            data = {"key": key}
        elif action == "screenshot":
            encoded = await _capture_task(task, target_id)
            return {"ok": True, "is_image": True, "image": f"data:image/png;base64,{encoded}",
                    "data": {"task_id": task["id"], "steps": task["steps"]}}
        else:
            raise ValueError("action debe ser targets|read|navigate|click|type|key|screenshot|finish")
    except Exception as exc:
        await _task_event(
            task, "error", action=action, status="error", target_id=target_id,
            step=task["steps"], mensaje=str(exc),
        )
        return {"ok": False, "error": str(exc), "data": {"task_id": task["id"], "steps": task["steps"]}}
    summary = {
        "read": f"Leída {task.get('target_title') or task.get('target_url') or 'la pestaña'}",
        "navigate": f"Navegación solicitada: {task.get('target_url')}",
        "click": f"Clic en {args.get('ref')}",
        "type": f"Texto escrito en {args.get('ref')}",
        "key": f"Tecla {args.get('key')}",
    }.get(action, action)
    await _task_event(
        task, "step", action=action, status="ok", target_id=target_id,
        target_title=task.get("target_title"), target_url=task.get("target_url"),
        step=task["steps"], mensaje=summary,
    )
    return {"ok": True, "data": {"task_id": task["id"], "steps": task["steps"], **data},
            "text": json.dumps(data, ensure_ascii=False)}


def controlar(uid: int, accion: str) -> dict:
    agent = _ACTIVOS.get(uid)
    if agent is None:
        return {"ok": False, "error": "No hay agente de browser corriendo."}
    if isinstance(agent, dict):
        if accion == "pause": agent["status"] = "paused"
        elif accion == "resume": agent["status"] = "active"
        elif accion == "abort":
            agent["status"] = "aborted"
            _ACTIVOS.pop(uid, None)
        else: return {"ok": False, "error": f"Acción inválida: {accion} (pause|resume|abort)"}
    elif accion == "pause":
        agent.pause()
    elif accion == "resume":
        agent.resume()
    elif accion == "abort":
        agent.stop()
    else:
        return {"ok": False, "error": f"Acción inválida: {accion} (pause|resume|abort)"}
    return {"ok": True, "accion": accion, "task_id": agent.get("id") if isinstance(agent, dict) else None,
            "status": agent.get("status") if isinstance(agent, dict) else accion}


@post("/tools/browser_task/control")
async def browser_task_control(request: Request, data: dict) -> dict:
    uid = request.state.usuario_id
    resultado = controlar(uid, str(data.get("accion") or ""))
    if resultado["ok"]:
        task = _TASKS.get(resultado.get("task_id"))
        if task:
            await _task_event(
                task, "control", accion=resultado["accion"], status=resultado.get("status"),
                mensaje=f"Tarea {resultado['accion']}",
            )
    return resultado


@get("/tools/browser_task/status")
async def browser_task_status(request: Request) -> dict:
    _prune_tasks()
    uid = request.state.usuario_id
    owned = [task for task in _TASKS.values() if task.get("uid") == uid]
    task = max(owned, key=lambda item: item.get("updated", 0), default=None)
    return {"ok": True, "task": _task_snapshot(task) if task else None}


@get("/tools/browser_task/captura")
async def browser_task_captura(request: Request) -> Response:
    b64 = _CAPTURAS.get(request.state.usuario_id)
    if not b64:
        return Response(content=b"", status_code=404, media_type="image/png")
    if ";base64," in b64:
        b64 = b64.split(";base64,", 1)[1]
    return Response(
        content=base64.b64decode(b64),
        media_type="image/png",
        headers={"Cache-Control": "no-store"},
    )


BROWSER_TASK_ROUTES = [browser_task_control, browser_task_status, browser_task_captura]


def register_browser_tools() -> None:
    register(ToolContract(
        name="browser_task",
        description=(
            "Starts one approved browser task on Aurora's persistent CDP gateway and returns a task_id. "
            "The calling agent must continue with browser_task_step until it verifies the objective, "
            "then call finish. It never opens a second Chromium and doesn't require browser-use."
        ),
        input_schema=schema(
            {
                "objective": {"type": "string", "description": "Objetivo en lenguaje natural, específico y verificable."},
                "max_steps": {"type": "integer", "default": 30, "description": "Tope de pasos del agente (máx 100)."},
            },
            ["objective"],
        ),
        handler=browser_task,
        risk="high",
        requires_approval=True,
        tags=["browser", "agent"],
        timeout=600,
    ))
    register(ToolContract(
        name="browser_task_step",
        description=(
            "Continues an already-approved browser_task through Aurora's persistent CDP gateway. "
            "Use read to obtain refs, then navigate/click/type/key/read until verified; finish closes the task."
        ),
        input_schema=schema({
            "task_id": {"type": "string"},
            "action": {"type": "string", "enum": ["targets", "read", "navigate", "click", "type", "key", "screenshot", "finish"]},
            "target_id": {"type": "string"}, "url": {"type": "string"}, "ref": {"type": "string"},
            "text": {"type": "string"}, "clear": {"type": "boolean"}, "key": {"type": "string"},
        }, ["task_id", "action"]),
        handler=browser_task_step, risk="medium", tags=["browser", "agent", "cdp"], timeout=60,
    ))


register_browser_tools()
