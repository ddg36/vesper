from __future__ import annotations

import asyncio

from litestar import Controller, get, post, put, delete
from litestar.exceptions import HTTPException

from db.auth import auth_guard

from .service import UMLError, uml_service


class UMLProjectController(Controller):
    path = "/uml/projects"
    guards = [auth_guard]

    @get("")
    async def list_projects(self) -> list:
        return await asyncio.to_thread(uml_service.list_projects)

    @post("")
    async def create_project(self, data: dict) -> dict:
        name = str(data.get("name") or "Untitled Project")
        return await asyncio.to_thread(uml_service.create_project, name)

    @get("/{project_id:str}")
    async def get_project(self, project_id: str) -> dict:
        return await asyncio.to_thread(uml_service.get_project, project_id)

    @delete("/{project_id:str}", status_code=200)
    async def delete_project(self, project_id: str) -> dict:
        result = await asyncio.to_thread(uml_service.delete_project, project_id)
        return {"ok": result}


class UMLElementController(Controller):
    path = "/uml/projects/{project_id:str}/elements"
    guards = [auth_guard]

    @post("")
    async def create_element(self, project_id: str, data: dict) -> dict:
        try:
            return await asyncio.to_thread(
                uml_service.create_element,
                project_id,
                str(data.get("metatype") or "Class"),
                str(data.get("name") or "Untitled"),
                data.get("owner_id"),
                **{k: v for k, v in data.items() if k not in ("metatype", "name", "owner_id")}
            )
        except UMLError as e:
            raise HTTPException(status_code=400, detail=str(e)) from e

    @put("/{element_id:str}")
    async def update_element(self, project_id: str, element_id: str, data: dict) -> dict:
        result = await asyncio.to_thread(
            uml_service.update_element,
            project_id,
            element_id,
            **data
        )
        return {"ok": result}

    @delete("/{element_id:str}", status_code=200)
    async def delete_element(self, project_id: str, element_id: str) -> dict:
        result = await asyncio.to_thread(
            uml_service.delete_element,
            project_id,
            element_id
        )
        return {"ok": result}

    @get("")
    async def query_elements(
        self,
        project_id: str,
        metatype: str | None = None,
        name: str | None = None,
        owner: str | None = None,
        stereotype: str | None = None
    ) -> list:
        filters = {}
        if metatype:
            filters["metatype"] = metatype
        if name:
            filters["name"] = name
        if owner:
            filters["owner"] = owner
        if stereotype:
            filters["stereotype"] = stereotype
        return await asyncio.to_thread(uml_service.query_elements, project_id, **filters)


class UMLRelationshipController(Controller):
    path = "/uml/projects/{project_id:str}/relationships"
    guards = [auth_guard]

    @post("")
    async def create_relationship(self, project_id: str, data: dict) -> dict:
        try:
            return await asyncio.to_thread(
                uml_service.create_relationship,
                project_id,
                str(data.get("metatype") or "Association"),
                str(data.get("source_id") or ""),
                str(data.get("target_id") or ""),
                str(data.get("name") or ""),
                **{k: v for k, v in data.items() if k not in ("metatype", "source_id", "target_id", "name")}
            )
        except UMLError as e:
            raise HTTPException(status_code=400, detail=str(e)) from e

    @delete("/{rel_id:str}", status_code=200)
    async def delete_relationship(self, project_id: str, rel_id: str) -> dict:
        result = await asyncio.to_thread(
            uml_service.delete_relationship,
            project_id,
            rel_id
        )
        return {"ok": result}


class UMLDiagramController(Controller):
    path = "/uml/projects/{project_id:str}/diagrams"
    guards = [auth_guard]

    @post("")
    async def create_diagram(self, project_id: str, data: dict) -> dict:
        try:
            return await asyncio.to_thread(
                uml_service.create_diagram,
                project_id,
                str(data.get("type") or "ClassDiagram"),
                str(data.get("name") or "Untitled Diagram"),
                data.get("owner_id")
            )
        except UMLError as e:
            raise HTTPException(status_code=400, detail=str(e)) from e

    @post("/{diagram_id:str}/nodes")
    async def add_node(self, project_id: str, diagram_id: str, data: dict) -> dict:
        result = await asyncio.to_thread(
            uml_service.add_to_diagram,
            project_id,
            diagram_id,
            str(data.get("element_id") or ""),
            float(data.get("x", 0)),
            float(data.get("y", 0)),
            float(data.get("w", 100)),
            float(data.get("h", 60))
        )
        return {"ok": result}

    @put("/{diagram_id:str}/nodes/{element_id:str}")
    async def update_node(self, project_id: str, diagram_id: str, element_id: str, data: dict) -> dict:
        result = await asyncio.to_thread(
            uml_service.update_diagram_node,
            project_id,
            diagram_id,
            element_id,
            **data
        )
        return {"ok": result}

    @delete("/{diagram_id:str}/nodes/{element_id:str}", status_code=200)
    async def remove_node(self, project_id: str, diagram_id: str, element_id: str) -> dict:
        result = await asyncio.to_thread(
            uml_service.remove_from_diagram,
            project_id,
            diagram_id,
            element_id
        )
        return {"ok": result}


class UMLValidationController(Controller):
    path = "/uml/projects/{project_id:str}/validate"
    guards = [auth_guard]

    @post("")
    async def validate(self, project_id: str) -> list:
        return await asyncio.to_thread(uml_service.validate_model, project_id)


UML_ROUTES = [
    UMLProjectController,
    UMLElementController,
    UMLRelationshipController,
    UMLDiagramController,
    UMLValidationController
]
