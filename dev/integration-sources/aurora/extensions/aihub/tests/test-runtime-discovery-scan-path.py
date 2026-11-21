import asyncio
import os
import pathlib
import tempfile

import runtime_discovery as rd


async def main() -> None:
    # Reproduce el caso real: npm en Windows deja "pi" (shim POSIX) y
    # "pi.cmd" en el mismo directorio. _scan_path debe preferir .cmd en
    # Windows — el shim pelado no es ejecutable vía `node <archivo>`
    # (confirmado en vivo: rompía el arranque de pi --mode rpc).
    with tempfile.TemporaryDirectory() as tmp:
        base = pathlib.Path(tmp)
        (base / "miherramienta").write_text("#!/bin/sh\necho posix shim\n")
        (base / "miherramienta.cmd").write_text("@echo off\r\necho windows shim\r\n")

        original_path = os.environ.get("PATH", "")
        original_name = os.name
        try:
            os.environ["PATH"] = str(base)
            found = rd._scan_path("miherramienta")
            assert found, "debe encontrar al menos una coincidencia"
            if original_name == "nt":
                assert found[0].endswith(".cmd"), f".cmd debe tener prioridad en Windows, encontrado: {found}"
            else:
                assert found[0] == str(base / "miherramienta")
        finally:
            os.environ["PATH"] = original_path

    # Caso sin .cmd disponible: debe seguir encontrando el nombre pelado.
    with tempfile.TemporaryDirectory() as tmp2:
        base2 = pathlib.Path(tmp2)
        (base2 / "soloposix").write_text("#!/bin/sh\necho only posix\n")
        original_path = os.environ.get("PATH", "")
        try:
            os.environ["PATH"] = str(base2)
            found2 = rd._scan_path("soloposix")
            assert found2 == [str(base2 / "soloposix")], found2
        finally:
            os.environ["PATH"] = original_path

    print("RUNTIME_DISCOVERY_SCAN_PATH_OK")


if __name__ == "__main__":
    asyncio.run(main())
