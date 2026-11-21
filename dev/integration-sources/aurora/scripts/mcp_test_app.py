"""Servidor MCP aislado para pruebas de integracion; no reemplaza Aurora."""
import pathlib
import sys
ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'src'))
from litestar import Litestar
from db.auth import auth_guard_global
from db.connection import init_db
from mcp.router import mcp_streamable, mcp_terminate, mcp_status
app = Litestar(route_handlers=[mcp_streamable, mcp_terminate, mcp_status],
               guards=[auth_guard_global], on_startup=[init_db])
