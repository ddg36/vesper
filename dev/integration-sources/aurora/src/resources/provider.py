from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True)
class ResourceContext:
    usuario_id: int


class ResourceProvider(Protocol):
    """Puerto comun consumido por Biblioteca.

    Los proveedores traducen su almacenamiento nativo a recursos; la UI no
    conoce tablas SQLite ni rutas fisicas.
    """

    id: str
    label: str

    async def categories(self, context: ResourceContext) -> list[dict]: ...

    async def list(
        self,
        context: ResourceContext,
        *,
        kind: str | None = None,
        path: str = ".",
        query: str = "",
        limit: int = 100,
        offset: int = 0,
    ) -> dict: ...

    async def get(
        self,
        context: ResourceContext,
        *,
        kind: str,
        resource_id: str,
        source: str = "",
    ) -> dict: ...

    async def action(
        self,
        context: ResourceContext,
        *,
        action: str,
        resource_id: str,
        value: str = "",
    ) -> dict: ...


class ProviderRegistry:
    def __init__(self, providers: list[ResourceProvider]):
        self._providers = {provider.id: provider for provider in providers}

    def mounts(self) -> list[dict]:
        return [
            {"id": provider.id, "label": provider.label}
            for provider in self._providers.values()
        ]

    def get(self, provider_id: str) -> ResourceProvider:
        try:
            return self._providers[provider_id]
        except KeyError as exc:
            raise ValueError(f"Proveedor de recursos desconocido: {provider_id}") from exc
