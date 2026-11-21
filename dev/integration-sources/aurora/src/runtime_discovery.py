from __future__ import annotations

import os
import pathlib
import shutil
import subprocess


def find_binary_all(name: str, *aliases: str) -> list[str]:
    names = (name, *aliases)
    found_all: list[str] = []
    seen: set[str] = set()

    for n in names:
        for found in _which_all(n):
            if found and found not in seen:
                seen.add(found)
                found_all.append(found)

    if found_all:
        return found_all

    if os.name == "nt":
        found = _registry_which(*names)
        return [found] if found else []
    found = _shell_which(*names)
    return [found] if found else []


def _which_all(name: str) -> list[str]:
    # Recorre TODO el PATH (no solo la primera coincidencia) para poder elegir
    # la versión más nueva. `command -v -a` lista todas las coincidencias en
    # bash/zsh; si no hay shell disponible, escaneamos PATH manualmente.
    if os.name != "nt":
        out = _shell_which_all(name)
        if out:
            return out
    result = _scan_path(name)
    if result:
        return result
    sh = shutil.which(name)
    return [sh] if sh else []


def find_binary(name: str, *aliases: str) -> str | None:
    found_all = find_binary_all(name, *aliases)
    return found_all[0] if found_all else None


def _registry_which(*names: str) -> str | None:
    exts = (".exe", ".cmd", ".bat", "")
    candidates = [n + e for n in names for e in exts]
    ps_candidates = " ".join(f"'{c}'" for c in candidates)
    ps_script = (
        "$m=[Environment]::GetEnvironmentVariable('PATH','Machine');"
        "$u=[Environment]::GetEnvironmentVariable('PATH','User');"
        "$dirs=($m+';'+$u).Split(';')|Where-Object{$_};"
        f"$names=@({ps_candidates});"
        "$found=$null;"
        "foreach($d in $dirs){"
        "  foreach($n in $names){"
        "    $f=Join-Path $d $n;"
        "    if(Test-Path $f){$found=$f;break}"
        "  }"
        "  if($found){break}"
        "};"
        "if($found){$found}"
    )
    try:
        out = subprocess.check_output(
            ["powershell", "-NoProfile", "-Command", ps_script],
            timeout=10, text=True,
            stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        ).strip()
        return out or None
    except Exception:
        return None


def _shell_which_all(name: str) -> list[str]:
    for shell in ("bash", "zsh", "sh"):
        sh = shutil.which(shell)
        if not sh:
            continue
        try:
            out = subprocess.check_output(
                [sh, "-ic", f"command -v -a {name}"],
                timeout=5, text=True,
                stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            ).strip()
            result = [p for p in out.splitlines() if p and pathlib.Path(p).exists()]
            if result:
                return result
        except Exception:
            continue
    return []


def _scan_path(name: str) -> list[str]:
    # En Windows, npm instala SIEMPRE tres shims globales por binario: el
    # nombre pelado (script POSIX para bash/Git Bash), .cmd y .ps1. Buscar
    # solo el nombre pelado encuentra ese script POSIX primero — y si algo
    # después lo ejecuta con `node <archivo>` (ver pi/proceso.py), Node
    # intenta parsear sintaxis de shell como JavaScript y falla con
    # SyntaxError. Confirmado en vivo: exactamente lo que le pasaba a `pi`.
    # .cmd/.exe/.bat tienen que tener prioridad sobre el nombre pelado acá.
    exts = (".cmd", ".exe", ".bat", "") if os.name == "nt" else ("",)
    out: list[str] = []
    for d in os.environ.get("PATH", "").split(os.pathsep):
        if not d:
            continue
        base = pathlib.Path(d)
        for ext in exts:
            candidate = base / f"{name}{ext}"
            if candidate.is_file():
                out.append(str(candidate))
                break
    return out


def _shell_which(*names: str) -> str | None:
    for shell in ("bash", "zsh", "sh"):
        sh = shutil.which(shell)
        if not sh:
            continue
        for flags in ("-ic", "-lc"):
            for name in names:
                try:
                    out = subprocess.check_output(
                        [sh, flags, f"command -v {name}"],
                        timeout=5, text=True,
                        stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                    ).strip()
                    if out and pathlib.Path(out).exists():
                        return out
                except Exception:
                    continue
    return None


def _node_version(path: str) -> tuple[int, ...]:
    try:
        out = subprocess.check_output(
            [path, "--version"], timeout=10, text=True,
            stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        ).strip().lstrip("v")
        return tuple(int(p) for p in out.split(".") if p.isdigit())
    except Exception:
        return (0,)


# El host de Pi usa `import ... with { type: "json" }` (JSON import attributes),
# que exige Node >= 20.10 (20) / 22. Node 18 falla con SyntaxError. Cualquier
# runtime por debajo se descarta para no romper el arranque silenciosamente.
_MIN_NODE = (20, 10)


def _is_compatible_node(path: str) -> bool:
    ver = _node_version(path)
    return len(ver) >= 2 and ver >= _MIN_NODE


def _node_locations() -> list[str]:
    # Version managers y prefijos conocidos, aunque NO estén en PATH. El launcher
    # activa nvm/fnm/volta, pero find_node corre dentro de Python y no siempre ve
    # ese PATH; buscamos directamente en disco para no depender de él.
    home = os.environ.get("HOME") or os.environ.get("USERPROFILE") or ""
    locations: list[str] = []
    if home:
        locations.append(os.path.join(home, ".nvm", "versions", "node"))
        locations.append(os.path.join(home, ".fnm", "node-versions"))
        locations.append(os.path.join(home, ".volta", "tools", "image", "node"))
        locations.append(os.path.join(home, ".nodebrew", "node"))
        locations.append(os.path.join(home, ".bun", "bin"))
    locations.append("/usr/local/n/versions/node")
    locations.append("/opt/node")
    found: list[str] = []
    for base in locations:
        base_p = pathlib.Path(base)
        if not base_p.is_dir():
            continue
        for entry in sorted(base_p.iterdir(), reverse=True):
            node = entry / "bin" / "node" if entry.is_dir() else base_p / "node"
            if node.is_file():
                found.append(str(node))
    return found


def find_node() -> str | None:
    candidates: list[str] = []
    candidates.extend(find_binary_all("node", "nodejs", "bun"))
    candidates.extend(_node_locations())
    candidates = list(dict.fromkeys(c for c in candidates if c))  # dedupe

    compatible = [c for c in candidates if _is_compatible_node(c)]
    pool = compatible if compatible else candidates
    if not pool:
        return None
    # Entre los candidatos válidos, elegir el de mayor versión.
    return max(pool, key=_node_version)


def find_pi() -> str | None:
    return find_binary("pi")
