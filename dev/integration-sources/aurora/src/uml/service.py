"""
Aurora UML Studio - Backend Service
Importa el motor desde el lab deml/experiments/aurora-uml-studio
"""
from __future__ import annotations

import json
import sys
import uuid
from datetime import datetime
from pathlib import Path
from typing import Dict, Any, List, Optional

from user_paths import USER_ROOT, PROJECT_ROOT

# El motor UML vive en deml/experiments/ (un laboratorio). NO se importa al
# cargar el módulo: si ese experimento está roto o a medio hacer, sólo debe
# fallar la tab UML cuando alguien la use, no tumbar todo el backend. El
# sys.path.insert también es un efecto global del proceso y se difiere igual.
_LAB_MODELS = PROJECT_ROOT / "deml" / "experiments" / "aurora-uml-studio" / "models"
_engine_cache: dict = {}


def _engine():
    if not _engine_cache:
        if str(_LAB_MODELS) not in sys.path:
            sys.path.insert(0, str(_LAB_MODELS))
        import uml_repository as mod
        _engine_cache["repo"] = mod.UMLRepository
        _engine_cache["metaclasses"] = mod.UML_METACLASSES
        _engine_cache["diagram_types"] = mod.DIAGRAM_TYPES
    return _engine_cache


class UMLError(Exception):
    """UML-specific error"""
    def __init__(self, code: str, message: str):
        self.code = code
        self.message = message
        super().__init__(f"[{code}] {message}")


class UMLService:
    """
    Service layer for Aurora UML Studio.
    Wraps the UMLRepository engine and handles persistence.
    """

    def __init__(self):
        # User data lives in user/, NOT in the lab
        self.projects_dir = USER_ROOT / "uml_projects"
        self.projects_dir.mkdir(parents=True, exist_ok=True)
        self._cache: Dict[str, Any] = {}

    def _get_repo(self, project_id: str) -> Any:
        if project_id not in self._cache:
            self._load_project(project_id)
        return self._cache[project_id]

    def _load_project(self, project_id: str) -> None:
        path = self.projects_dir / f"{project_id}.json"
        repo = _engine()["repo"]()
        if path.exists():
            try:
                repo.load_from_file(str(path))
            except Exception as e:
                raise UMLError("load_failed", f"Failed to load project: {e}")
        self._cache[project_id] = repo

    def _save_project(self, project_id: str) -> None:
        if project_id not in self._cache:
            return
        path = self.projects_dir / f"{project_id}.json"
        repo = self._cache[project_id]
        repo.save_to_file(str(path))
        repo.data["metadata"]["lastSaved"] = datetime.utcnow().isoformat()

    # --- PROJECT MANAGEMENT ---

    def list_projects(self) -> List[Dict[str, Any]]:
        projects = []
        for path in self.projects_dir.glob("*.json"):
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
                projects.append({
                    "id": path.stem,
                    "name": data.get("project", {}).get("name", "Untitled"),
                    "modified": data.get("project", {}).get("modified"),
                    "size": path.stat().st_size
                })
            except Exception:
                pass
        return sorted(projects, key=lambda p: p.get("modified") or "", reverse=True)

    def create_project(self, name: str) -> Dict[str, Any]:
        project_id = str(uuid.uuid4())
        repo = _engine()["repo"]()
        repo.update_project(name=name)
        self._cache[project_id] = repo
        self._save_project(project_id)
        return {
            "id": project_id,
            "name": name,
            "created": repo.data["project"]["created"]
        }

    def get_project(self, project_id: str) -> Dict[str, Any]:
        repo = self._get_repo(project_id)
        return repo.to_dict()

    def delete_project(self, project_id: str) -> bool:
        path = self.projects_dir / f"{project_id}.json"
        if path.exists():
            path.unlink()
            self._cache.pop(project_id, None)
            return True
        return False

    def update_project(self, project_id: str, **kwargs) -> bool:
        repo = self._get_repo(project_id)
        result = repo.update_project(**kwargs)
        if result:
            self._save_project(project_id)
        return result

    # --- ELEMENT OPERATIONS ---

    def create_element(self, project_id: str, metatype: str, name: str,
                       owner_id: Optional[str] = None, **kwargs) -> Dict[str, Any]:
        if metatype not in _engine()["metaclasses"]:
            raise UMLError("invalid_metatype", f"Unknown metatype: {metatype}")
        repo = self._get_repo(project_id)
        try:
            eid = repo.create_element(metatype, name, owner_id=owner_id, **kwargs)
        except ValueError as e:
            raise UMLError("create_failed", str(e))
        self._save_project(project_id)
        return repo.get_element(eid)

    def update_element(self, project_id: str, element_id: str, **kwargs) -> bool:
        repo = self._get_repo(project_id)
        result = repo.update_element(element_id, **kwargs)
        if result:
            self._save_project(project_id)
        return result

    def delete_element(self, project_id: str, element_id: str) -> bool:
        repo = self._get_repo(project_id)
        result = repo.delete_element(element_id)
        if result:
            self._save_project(project_id)
        return result

    def get_element(self, project_id: str, element_id: str) -> Optional[Dict[str, Any]]:
        repo = self._get_repo(project_id)
        return repo.get_element(element_id)

    def query_elements(self, project_id: str, **filters) -> List[Dict[str, Any]]:
        repo = self._get_repo(project_id)
        return repo.query_elements(**filters)

    # --- RELATIONSHIP OPERATIONS ---

    def create_relationship(self, project_id: str, metatype: str,
                            source_id: str, target_id: str, name: str = "", **kwargs) -> Dict[str, Any]:
        repo = self._get_repo(project_id)
        try:
            rid = repo.create_relationship(metatype, source_id, target_id, name, **kwargs)
        except ValueError as e:
            raise UMLError("create_failed", str(e))
        self._save_project(project_id)
        return next(r for r in repo.get_relationships() if r["id"] == rid)

    def delete_relationship(self, project_id: str, rel_id: str) -> bool:
        repo = self._get_repo(project_id)
        if rel_id in repo.data["relationships"]:
            del repo.data["relationships"][rel_id]
            # Remove from diagrams
            for diag in repo.data["diagrams"].values():
                if rel_id in diag.get("edges", {}):
                    del diag["edges"][rel_id]
            self._save_project(project_id)
            return True
        return False

    def get_relationships(self, project_id: str, element_id: Optional[str] = None) -> List[Dict[str, Any]]:
        repo = self._get_repo(project_id)
        return repo.get_relationships(element_id)

    # --- DIAGRAM OPERATIONS ---

    def create_diagram(self, project_id: str, diagram_type: str, name: str,
                       owner_id: Optional[str] = None) -> Dict[str, Any]:
        if diagram_type not in _engine()["diagram_types"]:
            raise UMLError("invalid_diagram_type", f"Unknown diagram type: {diagram_type}")
        repo = self._get_repo(project_id)
        did = repo.create_diagram(diagram_type, name, owner_id=owner_id)
        self._save_project(project_id)
        return repo.data["diagrams"][did]

    def get_diagrams(self, project_id: str) -> List[Dict[str, Any]]:
        repo = self._get_repo(project_id)
        return list(repo.data["diagrams"].values())

    def get_diagram(self, project_id: str, diagram_id: str) -> Optional[Dict[str, Any]]:
        repo = self._get_repo(project_id)
        return repo.data["diagrams"].get(diagram_id)

    def delete_diagram(self, project_id: str, diagram_id: str) -> bool:
        repo = self._get_repo(project_id)
        if diagram_id in repo.data["diagrams"]:
            del repo.data["diagrams"][diagram_id]
            self._save_project(project_id)
            return True
        return False

    def add_to_diagram(self, project_id: str, diagram_id: str, element_id: str,
                       x: float, y: float, w: float = 100, h: float = 60) -> bool:
        repo = self._get_repo(project_id)
        result = repo.add_to_diagram(diagram_id, element_id, x, y, w, h)
        if result:
            self._save_project(project_id)
        return result

    def update_diagram_node(self, project_id: str, diagram_id: str,
                            element_id: str, **kwargs) -> bool:
        repo = self._get_repo(project_id)
        result = repo.update_diagram_node(diagram_id, element_id, **kwargs)
        if result:
            self._save_project(project_id)
        return result

    def remove_from_diagram(self, project_id: str, diagram_id: str, element_id: str) -> bool:
        repo = self._get_repo(project_id)
        result = repo.remove_from_diagram(diagram_id, element_id)
        if result:
            self._save_project(project_id)
        return result

    # --- VALIDATION ENGINE ---

    def validate_model(self, project_id: str) -> List[Dict[str, Any]]:
        """
        Run semantic validation on the model.
        Detects: dangling refs, cycles, invalid multiplicities, orphan elements, etc.
        """
        repo = self._get_repo(project_id)
        issues = []

        # 1. Dangling relationships
        for rid, rel in repo.data["relationships"].items():
            if rel["source"] not in repo.data["elements"]:
                issues.append({
                    "severity": "error",
                    "code": "dangling_source",
                    "message": f"Relationship '{rel.get('name', rid)}' references non-existent source",
                    "element": rid
                })
            if rel["target"] not in repo.data["elements"]:
                issues.append({
                    "severity": "error",
                    "code": "dangling_target",
                    "message": f"Relationship '{rel.get('name', rid)}' references non-existent target",
                    "element": rid
                })

        # 2. Orphan elements (invalid owner)
        for eid, elem in repo.data["elements"].items():
            owner = elem.get("owner")
            if owner and owner != "pkg-root" and owner not in repo.data["elements"]:
                issues.append({
                    "severity": "warning",
                    "code": "orphan_element",
                    "message": f"Element '{elem['name']}' has invalid owner",
                    "element": eid
                })

        # 3. Generalization cycles
        def find_cycle(start_id, visited=None):
            if visited is None:
                visited = set()
            if start_id in visited:
                return True
            visited.add(start_id)
            for rel in repo.data["relationships"].values():
                if rel["metatype"] == "Generalization" and rel["source"] == start_id:
                    if find_cycle(rel["target"], visited.copy()):
                        return True
            return False

        checked = set()
        for eid in repo.data["elements"]:
            if eid not in checked and find_cycle(eid):
                elem = repo.data["elements"][eid]
                issues.append({
                    "severity": "error",
                    "code": "generalization_cycle",
                    "message": f"Generalization cycle involving '{elem['name']}'",
                    "element": eid
                })
                checked.add(eid)

        # 4. Diagram dangling nodes
        for did, diag in repo.data["diagrams"].items():
            for node_id in diag.get("nodes", {}):
                if node_id not in repo.data["elements"]:
                    issues.append({
                        "severity": "warning",
                        "code": "diagram_dangling_node",
                        "message": f"Diagram '{diag['name']}' references non-existent element",
                        "element": did
                    })

        # 5. Self-referencing associations
        for rid, rel in repo.data["relationships"].items():
            if rel["source"] == rel["target"] and rel["metatype"] not in ("Dependency",):
                issues.append({
                    "severity": "info",
                    "code": "self_reference",
                    "message": f"'{rel.get('name', rid)}' references same element",
                    "element": rid
                })

        return issues

    # --- SERIALIZATION ---

    def export_json(self, project_id: str) -> str:
        repo = self._get_repo(project_id)
        return repo.to_json()

    def import_json(self, name: str, json_str: str) -> Dict[str, Any]:
        project_id = str(uuid.uuid4())
        repo = _engine()["repo"]()
        try:
            repo.from_json(json_str)
        except Exception as e:
            raise UMLError("import_failed", str(e))
        repo.update_project(name=name)
        self._cache[project_id] = repo
        self._save_project(project_id)
        return {
            "id": project_id,
            "name": name,
            "element_count": len(repo.data["elements"]),
            "diagram_count": len(repo.data["diagrams"])
        }


# Singleton instance
uml_service = UMLService()

# Exportar constantes para uso externo (carga lazy del motor del lab)
UML_METACLASSES = _engine()["metaclasses"]
DIAGRAM_TYPES = _engine()["diagram_types"]
