from __future__ import annotations

import os
import platform
import shutil
import time
from pathlib import Path

from user_paths import USER_LAUNCHERS_DIR, configured_workspace


CAPABILITY_SCHEMA = "aurora.home-capabilities/v1"


def _home_action(action_id: str, label: str, action_type: str, *, risk: str = "read", primary: bool = False, payload: dict | None = None) -> dict:
    return {
        "id": action_id,
        "label": label,
        "type": action_type,
        "risk": risk,
        "primary": primary,
        "payload": payload or {},
    }


def _which(*names: str) -> tuple[str | None, str | None]:
    for name in names:
        path = shutil.which(name)
        if path:
            return name, path
    return None, None


def _runtime_capability(capability_id: str, title: str, names: tuple[str, ...], *, detail: str = "") -> dict:
    command, path = _which(*names)
    available = path is not None
    return {
        "id": capability_id,
        "title": title,
        "kind": "runtime",
        "status": "available" if available else "unavailable",
        "origin": "local",
        "risk": "read",
        "detail": detail or (f"{command} disponible" if command else "No detectado en PATH"),
        "metadata": {"command": command, "path": path} if available else {},
        "actions": [_home_action("inspect", "Ver en Launchpad", "module.open", primary=True, payload={"moduleId": "launchpad"})] if available else [],
    }


def discover_home_capabilities() -> dict:
    system = platform.system() or "Unknown"
    workspace = configured_workspace()
    workspace_exists = workspace.exists()
    shell_names: tuple[str, ...]
    if os.name == "nt":
        shell_names = ("pwsh", "powershell", "cmd")
    else:
        shell_names = ("bash", "zsh", "fish", "sh")
    shell, shell_path = _which(*shell_names)

    capabilities = [
        {
            "id": "local.server",
            "title": "Aurora Server",
            "kind": "service",
            "status": "available",
            "origin": "local",
            "risk": "read",
            "detail": f"Servidor local · {system}",
            "metadata": {"platform": system, "machine": platform.machine() or ""},
            "actions": [_home_action("refresh", "Actualizar capacidades", "home.refresh-capabilities", primary=True)],
        },
        {
            "id": "local.workspace",
            "title": "Workspace local",
            "kind": "workspace",
            "status": "available" if workspace_exists else "degraded",
            "origin": "local",
            "risk": "read",
            "detail": "Workspace configurado" if workspace_exists else "Workspace configurado, todavía no existe",
            "metadata": {"path": str(workspace), "exists": workspace_exists},
            "actions": [_home_action("inspect", "Ver workspace en Launchpad", "module.open", primary=True, payload={"moduleId": "launchpad"})],
        },
        {
            "id": "local.launchers",
            "title": "Launchers locales",
            "kind": "service",
            "status": "available",
            "origin": "local",
            "risk": "write",
            "detail": "Scripts registrados bajo control explícito de Launchpad",
            "metadata": {"path": str(USER_LAUNCHERS_DIR)},
            "actions": [_home_action("open", "Abrir Launchpad", "module.open", primary=True, payload={"moduleId": "launchpad"})],
        },
        {
            "id": "local.shell",
            "title": shell or "Shell del sistema",
            "kind": "runtime",
            "status": "available" if shell_path else "unavailable",
            "origin": "local",
            "risk": "write",
            "detail": "Shell disponible para herramientas locales" if shell_path else "No se detectó una shell soportada",
            "metadata": {"command": shell, "path": shell_path} if shell_path else {},
            "actions": [_home_action("inspect", "Ver shell en Launchpad", "module.open", primary=True, payload={"moduleId": "launchpad"})] if shell_path else [],
        },
        _runtime_capability("local.git", "Git", ("git",), detail="Control de versiones local"),
        _runtime_capability("local.python", "Python", ("python3", "python"), detail="Runtime Python local"),
        _runtime_capability("local.node", "Node.js", ("node",), detail="Runtime Node.js local"),
    ]

    if os.name == "nt":
        capabilities.append(_runtime_capability("local.powershell", "PowerShell", ("pwsh", "powershell"), detail="Automatización PowerShell"))
    else:
        capabilities.append(_runtime_capability("local.bash", "Bash", ("bash",), detail="Shell Bash local"))

    return {
        "schema": CAPABILITY_SCHEMA,
        "generated_at": int(time.time()),
        "capabilities": capabilities,
    }
