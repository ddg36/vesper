from __future__ import annotations

import shutil
from urllib.parse import quote

from aurora_files.access import rel, safe
from aurora_files.config import is_protected

from .provider import ResourceContext


class LocalFilesProvider:
    id = "local"
    label = "Este equipo"

    async def categories(self, context: ResourceContext) -> list[dict]:
        return []

    async def list(
        self,
        context: ResourceContext,
        *,
        kind: str | None = None,
        path: str = ".",
        query: str = "",
        limit: int = 200,
        offset: int = 0,
    ) -> dict:
        target = await safe(path, context.usuario_id)
        if not target.is_dir():
            raise ValueError(f"No es directorio: {path}")
        needle = query.strip().lower()
        entries = []
        for item in sorted(target.iterdir(), key=lambda value: (not value.is_dir(), value.name.lower())):
            if is_protected(item):
                continue
            if needle and needle not in item.name.lower():
                continue
            stat = item.stat()
            item_path = rel(item)
            is_dir = item.is_dir()
            entries.append({
                "id": item_path,
                "uri": f"local://{quote(item_path)}",
                "provider": self.id,
                "kind": "folder" if is_dir else "file",
                "name": item.name,
                "description": item_path,
                "updatedAt": int(stat.st_mtime),
                "size": 0 if is_dir else stat.st_size,
                "sourceModule": "filesystem",
                "dataClass": "local",
                "retention": "user-controlled",
                "capabilities": ["read", "rename", "delete"] + (["import"] if not is_dir else []),
            })
        sliced = entries[offset:offset + limit]
        return {"provider": self.id, "kind": kind, "path": rel(target), "items": sliced, "total": len(entries)}

    async def get(self, context: ResourceContext, *, kind: str, resource_id: str, source: str = "") -> dict:
        target = await safe(resource_id, context.usuario_id)
        if not target.exists():
            raise ValueError("Recurso no encontrado")
        return {
            "id": rel(target),
            "uri": f"local://{quote(rel(target))}",
            "provider": self.id,
            "kind": "folder" if target.is_dir() else "file",
            "name": target.name,
            "sourceModule": "filesystem",
            "dataClass": "local",
            "retention": "user-controlled",
        }

    @staticmethod
    def _valid_name(value: str) -> str:
        name = str(value or "").strip()
        if not name or name in {".", ".."} or "/" in name or "\\" in name:
            raise ValueError("Nombre de archivo inválido")
        return name

    async def action(self, context: ResourceContext, *, action: str, resource_id: str, value: str = "") -> dict:
        target = await safe(resource_id or ".", context.usuario_id)
        if action in {"create-file", "create-folder"}:
            if not target.is_dir():
                raise ValueError("La ubicación no es una carpeta")
            name = self._valid_name(value)
            destination = await safe(f"{rel(target)}/{name}", context.usuario_id)
            if destination.exists():
                raise ValueError(f"Ya existe: {name}")
            if action == "create-folder":
                destination.mkdir(parents=False)
            else:
                destination.touch(exist_ok=False)
            return {"ok": True, "action": action, "path": rel(destination)}
        if rel(target) in {"", "."}:
            raise ValueError("La raíz user/ está protegida")
        if not target.exists():
            raise ValueError("Recurso no encontrado")
        if action == "rename":
            name = self._valid_name(value)
            destination = await safe(f"{rel(target.parent)}/{name}", context.usuario_id)
            if destination.exists():
                raise ValueError(f"Ya existe: {name}")
            target.rename(destination)
            return {"ok": True, "action": action, "path": rel(destination)}
        if action == "move":
            dest_dir = await safe(str(value or "."), context.usuario_id)
            if not dest_dir.is_dir():
                raise ValueError("La carpeta destino no existe")
            destination = await safe(f"{rel(dest_dir)}/{target.name}", context.usuario_id)
            if destination.exists():
                raise ValueError(f"Ya existe en destino: {target.name}")
            target.rename(destination)
            return {"ok": True, "action": action, "path": rel(destination)}
        if action == "delete":
            if target.is_dir():
                shutil.rmtree(target)
            else:
                target.unlink()
            return {"ok": True, "action": action, "path": rel(target)}
        raise ValueError(f"Acción local desconocida: {action}")
