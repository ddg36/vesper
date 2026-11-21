import uuid
import platform
from dataclasses import dataclass
from litestar import Controller, delete, get, post
from litestar.connection import Request

from ..connection import get_db, tablas_con_usuario
from ..auth import auth_guard
from .backup import TABLAS_HIJAS


_AJUSTES_DEFAULT: dict[str, str] = {}
_USUARIO_ACTIVO_KEY = "usuario_activo_id"


async def _marcar_usuario_activo(db, usuario_id: int) -> None:
    await db.execute(
        "INSERT INTO aurora_estado (clave, valor, actualizado) VALUES (?, ?, unixepoch()) "
        "ON CONFLICT(clave) DO UPDATE SET valor=excluded.valor, actualizado=excluded.actualizado",
        (_USUARIO_ACTIVO_KEY, str(usuario_id)),
    )


async def _insertar_ajustes_default(db, usuario_id: int) -> None:
    for clave, valor in _AJUSTES_DEFAULT.items():
        await db.execute(
            "INSERT OR IGNORE INTO ajustes (usuario_id, clave, valor) VALUES (?,?,?)",
            (usuario_id, clave, valor),
        )
    await db.commit()


@dataclass
class InitBody:
    nombre: str = "default"
    token: str | None = None
    workspace_root: str | None = None


@dataclass
class LoginBody:
    nombre: str


@dataclass
class CrearBody:
    nombre: str
    workspace_root: str | None = None


class UsuariosController(Controller):
    path = "/db/usuarios"

    @get("/list")
    async def list_usuarios(self) -> list:
        db = await get_db()
        async with db.execute(
            "SELECT id, nombre, os, creado_en FROM usuarios WHERE es_sistema = 0 ORDER BY id"
        ) as cur:
            rows = await cur.fetchall()
        return [dict(r) for r in rows]

    @get("/activo")
    async def usuario_activo(self) -> dict:
        db = await get_db()
        async with db.execute(
            "SELECT u.id, u.nombre, u.token FROM aurora_estado e "
            "JOIN usuarios u ON u.id = CAST(e.valor AS INTEGER) "
            "WHERE e.clave = ? AND u.es_sistema = 0 LIMIT 1",
            (_USUARIO_ACTIVO_KEY,),
        ) as cur:
            row = await cur.fetchone()
        if not row:
            return {"ok": False, "error": "sin usuario activo"}
        return {"ok": True, "usuario_id": row["id"], "nombre": row["nombre"], "token": row["token"]}

    @post("/login")
    async def login(self, data: LoginBody) -> dict:
        db = await get_db()
        async with db.execute(
            "SELECT id, token FROM usuarios WHERE nombre = ? ORDER BY id LIMIT 1",
            (data.nombre,),
        ) as cur:
            row = await cur.fetchone()
        if not row:
            return {"ok": False, "error": "usuario no encontrado"}
        await _marcar_usuario_activo(db, row["id"])
        await db.commit()
        return {"ok": True, "usuario_id": row["id"], "token": row["token"]}

    @post("/crear")
    async def crear(self, data: CrearBody) -> dict:
        db = await get_db()
        async with db.execute(
            "SELECT id FROM usuarios WHERE nombre = ?", (data.nombre,)
        ) as cur:
            if await cur.fetchone():
                return {"ok": False, "error": "nombre ya existe"}
        token = str(uuid.uuid4())
        os_name = "windows" if platform.system() == "Windows" else "linux"
        await db.execute(
            "INSERT INTO usuarios (nombre, token, os, workspace_root) VALUES (?,?,?,?)",
            (data.nombre, token, os_name, data.workspace_root),
        )
        await db.commit()
        async with db.execute("SELECT id FROM usuarios WHERE token = ?", (token,)) as cur:
            row = await cur.fetchone()
        await _insertar_ajustes_default(db, row["id"])
        await _marcar_usuario_activo(db, row["id"])
        await db.commit()
        return {"ok": True, "usuario_id": row["id"], "token": token}

    @post("/init")
    async def init_usuario(self, data: InitBody) -> dict:
        db = await get_db()
        os_name = "windows" if platform.system() == "Windows" else "linux"
        if data.token:
            async with db.execute(
                "SELECT id, token FROM usuarios WHERE token = ?", (data.token,)
            ) as cur:
                existing = await cur.fetchone()
            if existing:
                await _marcar_usuario_activo(db, existing["id"])
                await db.commit()
                return {"usuario_id": existing["id"], "token": existing["token"], "nuevo": False}
        async with db.execute(
            "SELECT id, token FROM usuarios WHERE nombre = ? ORDER BY id LIMIT 1", (data.nombre,)
        ) as cur:
            by_name = await cur.fetchone()
        if by_name:
            await _marcar_usuario_activo(db, by_name["id"])
            await db.commit()
            return {"usuario_id": by_name["id"], "token": by_name["token"], "nuevo": False}
        token = data.token or str(uuid.uuid4())
        await db.execute(
            "INSERT INTO usuarios (nombre, token, os, workspace_root) VALUES (?,?,?,?)",
            (data.nombre, token, os_name, data.workspace_root),
        )
        await db.commit()
        async with db.execute("SELECT id FROM usuarios WHERE token = ?", (token,)) as cur:
            row = await cur.fetchone()
        uid = row["id"]
        await _insertar_ajustes_default(db, uid)
        await _marcar_usuario_activo(db, uid)
        await db.commit()
        return {"usuario_id": uid, "token": token, "nuevo": True}

    @get("/me", guards=[auth_guard])
    async def me(self, request: Request) -> dict:
        uid = request.state.usuario_id
        db = await get_db()
        async with db.execute(
            "SELECT id, nombre, os, workspace_root, creado_en FROM usuarios WHERE id = ?", (uid,)
        ) as cur:
            row = await cur.fetchone()
        return dict(row)

    @delete("/{usuario_id:int}", guards=[auth_guard], status_code=200)
    async def borrar(self, request: Request, usuario_id: int) -> dict:
        if usuario_id == request.state.usuario_id:
            return {"ok": False, "error": "No podés borrar el usuario activo — cambiá de usuario primero"}
        db = await get_db()
        async with db.execute("SELECT id FROM usuarios WHERE id = ?", (usuario_id,)) as cur:
            if not await cur.fetchone():
                return {"ok": False, "error": "usuario no encontrado"}

        borrados: dict[str, int] = {}
        try:
            await db.execute("PRAGMA defer_foreign_keys=ON")
            for t, (_, delete_sql) in TABLAS_HIJAS.items():
                cur = await db.execute(delete_sql, (usuario_id,))
                if cur.rowcount:
                    borrados[t] = cur.rowcount
            for t in await tablas_con_usuario(db):
                cur = await db.execute(f"DELETE FROM {t} WHERE usuario_id=?", (usuario_id,))
                if cur.rowcount:
                    borrados[t] = cur.rowcount
            await db.execute("DELETE FROM usuarios WHERE id=?", (usuario_id,))
            await db.commit()
        except Exception as e:
            await db.rollback()
            return {"ok": False, "error": str(e), "borrados": borrados}
        return {"ok": True, "usuario_id": usuario_id, "borrados": borrados}
