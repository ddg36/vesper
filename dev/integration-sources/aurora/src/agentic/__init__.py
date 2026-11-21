"""Ciclo agéntico de tools para los LLM de la nube.

El parser sale del respaldo de la cirugía (`deml/vigilia/old/`), verbatim: es
independiente de proveedores y del DOM. Lo que NO volvió — y no debe volver,
según `EXTRAIDO.md` — es el resto: las rutas del servidor escritas a mano, los
sondeos fijos de 750/350 ms y la heurística de detección incrustada.

En su lugar: la ejecución va por **Pi** (`src/pi_tools`), que ya expone
`execute(..., on_update=...)` con streaming real, y el progreso viaja por SSE
en vez de sondearse. El RPC de tools queda reservado para Lyria (el LLM local);
MCP es para exponer Aurora hacia afuera, no para este ciclo.
"""

from .parser import parse_final
from .service import cancelar, procesar

__all__ = ["parse_final", "procesar", "cancelar"]
