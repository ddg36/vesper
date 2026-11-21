from __future__ import annotations

import json
import os
import re
from copy import deepcopy
from pathlib import Path

from user_paths import PROJECT_ROOT, USER_CONFIG_DIR


LAB_SCHEMA_VERSION = 1
LAB_TYPE = "aurora.lab"
LAB_COMPONENT_TYPE = "aurora.component"
_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
_RESERVED_NAMES = {
    "user", "ui", "src", "config", "extensions", "scripts",
    ".git", ".aurora-state", ".claude",
}
_SCAN_SKIP = {".git", "node_modules", ".venv", "__pycache__", ".pytest_cache"}


class LabError(ValueError):
    pass


class LabService:
    """Administra Aurora Labs sin persistir rutas absolutas.

    Los nombres del registry son la fuente de verdad. Todas las rutas se derivan
    en tiempo de ejecución desde el root de Aurora, así que mover el checkout no
    rompe un laboratorio configurado.
    """

    def __init__(self, root: Path = PROJECT_ROOT, config_dir: Path = USER_CONFIG_DIR):
        self.root = Path(root).resolve(strict=False)
        self.config_dir = Path(config_dir).resolve(strict=False)
        self.registry_path = self.config_dir / "labs.json"
        self.components_root = self.root / "ui" / "lab-components"

    @staticmethod
    def validate_name(raw: str) -> str:
        name = str(raw or "").strip()
        if not _NAME_RE.fullmatch(name):
            raise LabError("Nombre de Lab inválido. Usa letras, números, punto, guion o guion bajo (máx. 64).")
        if name.lower() in _RESERVED_NAMES:
            raise LabError(f'"{name}" está reservado por Aurora y no puede usarse como Lab.')
        return name

    @staticmethod
    def _assert_local_path(path: Path, parent: Path, *, label: str) -> Path:
        parent_real = parent.resolve(strict=False)
        if path.exists():
            if path.is_symlink():
                raise LabError(f'{label} no puede ser un enlace simbólico.')
            resolved = path.resolve(strict=False)
            if resolved.parent != parent_real:
                raise LabError(f'{label} debe permanecer dentro de Aurora.')
        return path

    def _lab_dir(self, name: str) -> Path:
        path = self.root / self.validate_name(name)
        return self._assert_local_path(path, self.root, label=f'Lab "{name}"')

    def _component_dir(self, name: str) -> Path:
        path = self.components_root / self.validate_name(name)
        return self._assert_local_path(path, self.components_root, label=f'Componentes del Lab "{name}"')

    def _load_registry(self) -> dict:
        if not self.registry_path.is_file():
            return {"schemaVersion": 1, "active": None, "labs": []}
        try:
            data = json.loads(self.registry_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return {"schemaVersion": 1, "active": None, "labs": []}
        labs = []
        for value in data.get("labs") or []:
            try:
                name = self.validate_name(value)
            except LabError:
                continue
            if name not in labs:
                labs.append(name)
        active = data.get("active")
        if active not in labs:
            active = labs[0] if labs else None
        return {"schemaVersion": 1, "active": active, "labs": labs}

    def _save_registry(self, registry: dict) -> None:
        self.config_dir.mkdir(parents=True, exist_ok=True)
        payload = {
            "schemaVersion": 1,
            "active": registry.get("active"),
            "labs": list(registry.get("labs") or []),
        }
        self.registry_path.write_text(
            json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )

    @staticmethod
    def _agents_text(name: str) -> str:
        return f"""# Aurora Laboratory: {name}

Este directorio es un laboratorio de Aurora: un espacio para experimentar sin convertir cada prototipo en parte del core estable.

## Relación con Aurora

- Aurora está en `../` respecto de este Lab.
- Los datos persistentes del usuario pertenecen a `../user/`, no a este laboratorio.
- El Lab NO ejecuta su aplicación dentro del runtime principal de Aurora.
- Los experimentos usan el runtime dedicado de Aurora Labs, aislado del runtime estable de Aurora.
- El runtime de Labs puede reutilizar la capa visual oficial de Aurora (Preact/HTM/Twind, CSS, tokens y componentes), pero mantiene su propio contexto de ejecución.
- La comunicación entre Aurora y un Lab cruza únicamente contratos serializables (mensajes, comandos, eventos y datos); no se comparten VNodes, hooks, contextos ni estado vivo de Preact entre runtimes.
- Servicios auxiliares, motores, pruebas y prototipos propios sí pueden vivir dentro del Lab.

## Runtime de Labs

El frontend estable del runtime vive en `../ui/labs/runtime/`. Los Labs deben consumir ese runtime en lugar de copiarlo dentro de cada experimento.

El patrón de referencia actual es Música: el Lab corre en un iframe propio, arranca mediante el launcher estable de Labs y expone capacidades al host mediante el bridge de Labs. Si el código del experimento falla al importar o ejecutar, el fallo debe quedar contenido dentro del Lab y Aurora debe poder continuar funcionando.

Este aislamiento protege frente a errores accidentales del experimento. No equivale todavía a aislamiento de proceso para motores/backend: cualquier código Python experimental que requiera esa garantía debe ejecutarse en un runtime/proceso separado cuando esa capa esté disponible.

## Componentes visuales

Los componentes destinados a integrarse visualmente con Aurora NO viven dentro del directorio del laboratorio.

Deben crearse en:

`../ui/lab-components/{name}/<component>/`

Todos utilizan el mismo contrato `aurora.component` que los componentes oficiales de `../ui/components/`. La diferencia es su procedencia, no su API.

Cuando un componente se estabiliza puede promoverse de `ui/lab-components/{name}/<component>/` a `ui/components/<component>/` sin cambiar su contrato. Evita depender de la ruta física del componente para que la promoción requiera el mínimo de cambios.

## Flujo de trabajo

1. Experimentar dentro de este Lab.
2. Ejecutar la UI experimental sobre el runtime dedicado de Aurora Labs, no dentro del runtime principal de Aurora.
3. Reutilizar los contratos visuales oficiales de Aurora mediante `ui/labs/runtime/` y `ui/components/`.
4. Crear componentes promovibles en `ui/lab-components/{name}/`.
5. Comunicar Lab ↔ Aurora mediante bridges serializables y capacidades explícitas.
6. Probar fallos de arranque/import/runtime y comprobar que quedan contenidos en el Lab.
7. Promover al core sólo cuando el experimento esté estable.

## Seguridad

- No guardar secretos ni credenciales en el Lab.
- No modificar el runtime principal/core de Aurora para hacer funcionar un experimento salvo que la tarea lo requiera explícitamente.
- No hacer que un Lab dependa de imports internos del runtime principal cuando exista un contrato público de Labs o visual equivalente.
- No mover ni sobrescribir contenido existente al conectar un Lab.
- `aurora-lab.json` describe el contrato del laboratorio usando únicamente rutas relativas.
"""

    def _manifest_defaults(self, name: str) -> dict:
        return {
            "schemaVersion": LAB_SCHEMA_VERSION,
            "type": LAB_TYPE,
            "name": name,
            "runtime": "aurora-labs",
            "paths": {
                "aurora": "..",
                "lab": ".",
                "components": f"../ui/lab-components/{name}",
            },
            "components": {
                "type": LAB_COMPONENT_TYPE,
                "root": f"../ui/lab-components/{name}",
            },
        }

    def _ensure_manifest(self, name: str, lab_dir: Path) -> bool:
        path = lab_dir / "aurora-lab.json"
        defaults = self._manifest_defaults(name)
        created = not path.exists()
        current: dict = {}
        if path.is_file():
            try:
                loaded = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    current = loaded
            except (OSError, json.JSONDecodeError):
                # Nunca destruir un manifest existente que no podamos interpretar.
                return False
        merged = deepcopy(current)
        for key, value in defaults.items():
            if key not in merged:
                merged[key] = deepcopy(value)
        # Nombre/rutas son identidad derivada del nombre actual del Lab.
        merged["schemaVersion"] = LAB_SCHEMA_VERSION
        merged["type"] = LAB_TYPE
        merged["name"] = name
        # aurora-labs es el dominio de ejecución oficial de experimentos.
        # Migramos manifests viejos que todavía declaraban el runtime principal.
        current_runtime = str(merged.get("runtime") or "").strip()
        merged["runtime"] = "aurora-labs" if current_runtime in ("", "aurora") else current_runtime
        merged["paths"] = {**defaults["paths"], **(merged.get("paths") if isinstance(merged.get("paths"), dict) else {})}
        merged["paths"]["aurora"] = ".."
        merged["paths"]["lab"] = "."
        merged["paths"]["components"] = defaults["paths"]["components"]
        merged["components"] = {**defaults["components"], **(merged.get("components") if isinstance(merged.get("components"), dict) else {})}
        merged["components"]["type"] = LAB_COMPONENT_TYPE
        merged["components"]["root"] = defaults["components"]["root"]
        path.write_text(json.dumps(merged, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        return created

    def _ensure_agents(self, name: str, lab_dir: Path) -> bool:
        path = lab_dir / "AGENTS.md"
        if path.exists():
            return False
        path.write_text(self._agents_text(name), encoding="utf-8")
        return True

    @staticmethod
    def _scan(path: Path) -> dict:
        files = 0
        directories = 0
        truncated = False
        top_level: list[str] = []
        try:
            top_level = sorted(item.name for item in path.iterdir())[:80]
        except OSError:
            pass
        budget = 10_000
        for current, dirs, names in os.walk(path):
            dirs[:] = [name for name in dirs if name not in _SCAN_SKIP]
            directories += len(dirs)
            files += len(names)
            if files + directories >= budget:
                truncated = True
                break
        return {
            "files": files,
            "directories": directories,
            "truncated": truncated,
            "topLevel": top_level,
        }

    def describe(self, name: str) -> dict:
        name = self.validate_name(name)
        lab_dir = self._lab_dir(name)
        components_dir = self._component_dir(name)
        exists = lab_dir.is_dir()
        scan = self._scan(lab_dir) if exists else {"files": 0, "directories": 0, "truncated": False, "topLevel": []}
        return {
            "name": name,
            "exists": exists,
            "path": name,
            "componentPath": f"ui/lab-components/{name}",
            "hasAgents": (lab_dir / "AGENTS.md").is_file(),
            "hasManifest": (lab_dir / "aurora-lab.json").is_file(),
            "componentsReady": components_dir.is_dir(),
            "scan": scan,
        }

    def list(self) -> dict:
        registry = self._load_registry()
        labs = []
        missing = []
        for name in registry["labs"]:
            item = self.describe(name)
            if item["exists"]:
                labs.append(item)
            else:
                missing.append(name)
        return {
            "active": registry["active"] if registry["active"] not in missing else None,
            "labs": labs,
            "missing": missing,
        }

    def create_or_reuse(self, raw_name: str) -> dict:
        name = self.validate_name(raw_name)
        lab_dir = self._lab_dir(name)
        if lab_dir.exists() and not lab_dir.is_dir():
            raise LabError(f'Ya existe "{name}", pero no es una carpeta.')
        reused = lab_dir.is_dir()
        lab_dir.mkdir(parents=False, exist_ok=True)
        component_dir = self._component_dir(name)
        component_dir.mkdir(parents=True, exist_ok=True)
        manifest_created = self._ensure_manifest(name, lab_dir)
        agents_created = self._ensure_agents(name, lab_dir)

        registry = self._load_registry()
        if name not in registry["labs"]:
            registry["labs"].append(name)
        registry["active"] = name
        self._save_registry(registry)

        return {
            "ok": True,
            "reused": reused,
            "created": not reused,
            "agentsCreated": agents_created,
            "manifestCreated": manifest_created,
            "lab": self.describe(name),
            "active": name,
        }

    def activate(self, raw_name: str) -> dict:
        name = self.validate_name(raw_name)
        if not self._lab_dir(name).is_dir():
            raise LabError(f'El Lab "{name}" no existe.')
        registry = self._load_registry()
        if name not in registry["labs"]:
            registry["labs"].append(name)
        registry["active"] = name
        self._save_registry(registry)
        return {"ok": True, "active": name, "lab": self.describe(name)}

    def rename(self, raw_name: str, raw_new_name: str) -> dict:
        name = self.validate_name(raw_name)
        new_name = self.validate_name(raw_new_name)
        if name == new_name:
            return {"ok": True, "renamed": False, "lab": self.describe(name), "active": self._load_registry().get("active")}

        source = self._lab_dir(name)
        target = self._lab_dir(new_name)
        if not source.is_dir():
            raise LabError(f'El Lab "{name}" no existe.')
        if target.exists():
            raise LabError(f'No se puede renombrar a "{new_name}": esa ruta ya existe.')

        source_components = self._component_dir(name)
        target_components = self._component_dir(new_name)
        if target_components.exists():
            raise LabError(f'No se puede renombrar: ya existe ui/lab-components/{new_name}.')

        source.rename(target)
        components_moved = False
        try:
            if source_components.exists():
                target_components.parent.mkdir(parents=True, exist_ok=True)
                source_components.rename(target_components)
                components_moved = True
            else:
                target_components.mkdir(parents=True, exist_ok=True)
            self._ensure_manifest(new_name, target)
            agents_path = target / "AGENTS.md"
            try:
                if agents_path.is_file() and agents_path.read_text(encoding="utf-8") == self._agents_text(name):
                    agents_path.write_text(self._agents_text(new_name), encoding="utf-8")
            except OSError:
                pass

            registry = self._load_registry()
            registry["labs"] = [new_name if item == name else item for item in registry["labs"]]
            if new_name not in registry["labs"]:
                registry["labs"].append(new_name)
            if registry.get("active") == name:
                registry["active"] = new_name
            self._save_registry(registry)
        except Exception:
            if components_moved and target_components.exists() and not source_components.exists():
                target_components.rename(source_components)
            if target.exists() and not source.exists():
                target.rename(source)
            raise

        return {
            "ok": True,
            "renamed": True,
            "from": name,
            "to": new_name,
            "active": self._load_registry().get("active"),
            "lab": self.describe(new_name),
        }


lab_service = LabService()
