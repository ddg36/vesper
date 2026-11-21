from __future__ import annotations

import asyncio

from litestar import Controller, get, post
from litestar.connection import Request
from litestar.exceptions import HTTPException

from db.auth import auth_guard

from .aurora_provider import AuroraDataProvider
from .local_provider import LocalFilesProvider
from .provider import ProviderRegistry, ResourceContext
from .storage import cleanup, storage_summary
from .database_admin import export_backup, prepare_restore, private_backup, validate_candidate


registry = ProviderRegistry([AuroraDataProvider(), LocalFilesProvider()])
_cleanup_lock = asyncio.Lock()


class ResourceController(Controller):
    path = "/resources"
    guards = [auth_guard]

    @get("/mounts")
    async def mounts(self) -> dict:
        return {
            "mounts": registry.mounts() + [{"id": "system", "label": "Almacenamiento"}],
        }

    @get("/categories")
    async def categories(self, request: Request, provider: str = "aurora") -> dict:
        context = ResourceContext(request.state.usuario_id)
        try:
            selected = registry.get(provider)
        except ValueError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        return {"provider": provider, "categories": await selected.categories(context)}

    @get("/items")
    async def items(
        self,
        request: Request,
        provider: str = "aurora",
        kind: str | None = None,
        path: str = ".",
        search: str = "",
        limit: int = 100,
        offset: int = 0,
    ) -> dict:
        context = ResourceContext(request.state.usuario_id)
        try:
            selected = registry.get(provider)
            return await selected.list(
                context,
                kind=kind,
                path=path,
                query=search,
                limit=max(1, min(limit, 500)),
                offset=max(0, offset),
            )
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @get("/storage")
    async def storage(self) -> dict:
        return {"areas": await asyncio.to_thread(storage_summary)}

    @get("/item")
    async def item(
        self,
        request: Request,
        provider: str,
        kind: str,
        resource_id: str,
        source: str = "",
    ) -> dict:
        context = ResourceContext(request.state.usuario_id)
        try:
            selected = registry.get(provider)
            return await selected.get(
                context,
                kind=kind,
                resource_id=resource_id,
                source=source,
            )
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @post("/maintenance/cleanup")
    async def maintenance_cleanup(self, data: dict) -> dict:
        area = str(data.get("area") or "")
        execute = data.get("execute") is True
        try:
            max_age_days = max(1, min(3650, int(data.get("maxAgeDays", 30))))
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="maxAgeDays inválido")
        async with _cleanup_lock:
            try:
                return await asyncio.to_thread(
                    cleanup,
                    area,
                    max_age_days=max_age_days,
                    execute=execute,
                )
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc

    @post("/action")
    async def resource_action(self, request: Request, data: dict) -> dict:
        context = ResourceContext(request.state.usuario_id)
        provider = str(data.get("provider") or "")
        try:
            selected = registry.get(provider)
            return await selected.action(
                context,
                action=str(data.get("action") or ""),
                resource_id=str(data.get("resourceId") or "."),
                value=str(data.get("value") or ""),
            )
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @post("/database/backup")
    async def database_backup(self, data: dict) -> dict:
        target = str(data.get("target") or "private")
        if target not in {"private", "export"}:
            raise HTTPException(status_code=400, detail="Destino de backup inválido")
        operation = export_backup if target == "export" else private_backup
        return await asyncio.to_thread(operation)

    @post("/database/validate")
    async def database_validate(self, request: Request, data: dict) -> dict:
        try:
            return await validate_candidate(str(data.get("path") or ""), request.state.usuario_id)
        except (PermissionError, ValueError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @post("/database/stage-restore")
    async def database_stage_restore(self, request: Request, data: dict) -> dict:
        if data.get("confirmation") != "RESTORE":
            raise HTTPException(status_code=400, detail="Confirmación RESTORE requerida")
        try:
            return await prepare_restore(str(data.get("path") or ""), request.state.usuario_id)
        except (PermissionError, ValueError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc


RESOURCE_ROUTES = [ResourceController]
