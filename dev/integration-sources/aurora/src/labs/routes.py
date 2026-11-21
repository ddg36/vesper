from __future__ import annotations

import asyncio

from litestar import Controller, get, post
from litestar.exceptions import HTTPException

from db.auth import auth_guard

from .service import LabError, lab_service


class LabsController(Controller):
    path = "/labs"
    guards = [auth_guard]

    @get("")
    async def list_labs(self) -> dict:
        return await asyncio.to_thread(lab_service.list)

    @post("")
    async def create_or_reuse(self, data: dict) -> dict:
        try:
            return await asyncio.to_thread(lab_service.create_or_reuse, str(data.get("name") or ""))
        except LabError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @post("/{name:str}/activate")
    async def activate(self, name: str) -> dict:
        try:
            return await asyncio.to_thread(lab_service.activate, name)
        except LabError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @post("/{name:str}/rename")
    async def rename(self, name: str, data: dict) -> dict:
        try:
            return await asyncio.to_thread(lab_service.rename, name, str(data.get("name") or ""))
        except LabError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc


LABS_ROUTES = [LabsController]
