"""Preferencias persistidas para el formato textual de tool-calling."""

from db.connection import get_db

TOOL_FORMATS = frozenset({"default", "json", "xml"})
TOOL_FORMAT_KEYS = {
    "local": "localToolFormat",
    "cloud": "cloudToolFormat",
}


def normalize_tool_format(value: object) -> str:
    value = str(value or "").strip().lower()
    return value if value in TOOL_FORMATS else "default"


async def get_tool_format(usuario_id: int | None, channel: str) -> str:
    key = TOOL_FORMAT_KEYS.get(channel)
    if not key or usuario_id is None:
        return "default"
    db = await get_db()
    async with db.execute(
        "SELECT valor FROM ajustes WHERE usuario_id=? AND clave=?",
        (int(usuario_id), key),
    ) as cur:
        row = await cur.fetchone()
    return normalize_tool_format(row["valor"] if row else None)
